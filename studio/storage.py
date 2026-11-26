import hashlib
import json
import os
import re
import tempfile
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from threading import RLock


KINDS = {"character", "relationship", "knowledge_gap", "foreshadowing", "event", "item", "setting", "outline", "design"}
PHASES = {"setup", "reinforcement", "payoff"}
MAX_TEXT = 400_000
CHAPTER_STATES = {"draft", "revising", "done"}


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def uid():
    return uuid.uuid4().hex


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load(path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def atomic(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def save_json(path, value):
    atomic(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def field(value, title, limit=120, required=False, trim=True):
    if not isinstance(value, str):
        raise Problem(f"{title}需要是文本。")
    value = value.strip() if trim else value
    if len(value) > limit or (required and not value.strip()):
        raise Problem(f"{title}{'不能为空，且' if required else ''}最多 {limit:,} 个字符。")
    try:
        value.encode("utf-8")
    except UnicodeError:
        raise Problem(f"{title}包含无效字符。")
    return value


def manuscript(value):
    text = field(value, "正文", MAX_TEXT, trim=False)
    return text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{32}", value):
        raise Problem("找不到此记录。", 404)
    return value


def count_words(text):
    return sum(not char.isspace() for char in text)


class Library:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.projects = self.root / "projects"
        self.projects.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()

    def path(self, project_id):
        path = self.projects / identifier(project_id)
        if path.resolve().parent != self.projects or not (path / "project.json").is_file():
            raise Problem("找不到这个项目。", 404)
        return path

    def list(self):
        with self.lock:
            projects = [
                load(folder / "project.json") for folder in self.projects.iterdir()
                if folder.is_dir() and not folder.is_symlink()
                and re.fullmatch(r"[a-f0-9]{32}", folder.name)
            ]
            return [
                {key: project[key] for key in ("id", "title", "description", "demo")}
                for project in sorted(filter(None, projects), key=lambda item: item["created"])
            ]

    def create(self, title, description="", demo=False):
        name = field(title, "项目名称", required=True)
        summary = field(description, "简介", 500)
        project = {
            "id": uid(), "title": name, "description": summary, "demo": demo, "created": now(),
            "volumes": [{"id": uid(), "title": "第一卷"}], "chapters": [],
        }
        with self.lock:
            save_json(self.projects / project["id"] / "project.json", project)
        return project

    def details(self, project_id):
        with self.lock:
            path = self.path(project_id)
            project = load(path / "project.json")
            order = {volume["id"]: index for index, volume in enumerate(project["volumes"])}
            project["chapters"].sort(key=lambda chapter: order[chapter["volume_id"]])
            return project

    def update_project(self, project_id, title, description):
        with self.lock:
            project = self.details(project_id)
            project["title"] = field(title, "项目名称", required=True)
            project["description"] = field(description, "简介", 500)
            save_json(self.path(project_id) / "project.json", project)
            return project

    def add_volume(self, project_id, title):
        with self.lock:
            project = self.details(project_id)
            item = {"id": uid(), "title": field(title, "卷名", required=True)}
            project["volumes"].append(item)
            save_json(self.path(project_id) / "project.json", project)
            return item

    def update_volume(self, project_id, volume_id, title, position):
        with self.lock:
            project = self.details(project_id)
            volumes = project["volumes"]
            volume = next((item for item in volumes if item["id"] == volume_id), None)
            if volume is None:
                raise Problem("找不到此卷。", 404)
            if type(position) is not int or not 1 <= position <= len(volumes):
                raise Problem("卷序号超出范围。")
            volume["title"] = field(title, "卷名", required=True)
            volumes.remove(volume)
            volumes.insert(position - 1, volume)
            save_json(self.path(project_id) / "project.json", project)
            return project

    def add_chapters(self, project_id, entries):
        with self.lock:
            path = self.path(project_id)
            project = self.details(project_id)
            if not isinstance(entries, list) or not 1 <= len(entries) <= 150:
                raise Problem("每次可以导入 1–150 章正文。")
            volumes = {volume["id"]: volume for volume in project["volumes"]}
            prepared = []
            for entry in entries:
                if not isinstance(entry, dict):
                    raise Problem("章节格式不正确。")
                text = manuscript(entry.get("text", ""))
                volume_id = entry.get("volume_id") or project["volumes"][0]["id"]
                identifier(volume_id)
                if volume_id not in volumes:
                    raise Problem("找不到此卷。", 404)
                volume_title = field(entry.get("volume_title", ""), "卷名")
                if volume_title:
                    volume = next((item for item in project["volumes"] if item["title"] == volume_title), None)
                    if volume is None:
                        volume = {"id": uid(), "title": volume_title}
                        project["volumes"].append(volume)
                        volumes[volume["id"]] = volume
                    volume_id = volume["id"]
                state = entry.get("status", "draft")
                if state not in CHAPTER_STATES:
                    raise Problem("写作状态无效。")
                chapter = {
                    "id": uid(), "volume_id": volume_id,
                    "title": field(entry.get("title", ""), "章节名", required=True),
                    "status": state,
                }
                prepared.append((chapter, text))
            for chapter, text in prepared:
                atomic(self.chapter_path(path, chapter), text)
                project["chapters"].append(chapter)
            save_json(path / "project.json", project)
            return [chapter for chapter, _ in prepared]

    @staticmethod
    def chapter_path(path, chapter):
        folder = identifier(chapter.get("storage_volume_id", chapter["volume_id"]))
        return path / "manuscript" / folder / (identifier(chapter["id"]) + ".md")

    def organize_chapter(self, project_id, chapter_id, data):
        with self.lock:
            chapter = self.chapter(project_id, chapter_id)
            project = self.details(project_id)
            records = project["chapters"]
            item = next(entry for entry in records if entry["id"] == chapter_id)
            volume = identifier(data.get("volume_id", item["volume_id"]))
            if volume not in {entry["id"] for entry in project["volumes"]}:
                raise Problem("找不到目标卷。", 404)
            title = field(data.get("title", item["title"]), "章节名", required=True)
            status = data.get("status", item["status"])
            if not isinstance(status, str) or status not in CHAPTER_STATES:
                raise Problem("写作状态无效。")
            order = [entry for entry in records if entry["id"] != chapter_id and entry["volume_id"] == volume]
            position = data.get("position", len(order) + 1)
            if type(position) is not int or not 1 <= position <= len(order) + 1:
                raise Problem("章序号超出所选卷的范围。")
            records.remove(item)
            index = records.index(order[position - 1]) if position <= len(order) else (
                records.index(order[-1]) + 1 if order else len(records)
            )
            if item["volume_id"] != volume:
                item["storage_volume_id"] = item.get("storage_volume_id", item["volume_id"])
            item.update(title=title, status=status, volume_id=volume)
            records.insert(index, item)
            save_json(self.path(project_id) / "project.json", project)
            return dict(chapter, **item)

    def search(self, project_id, query, scope="all"):
        query = field(query, "搜索词", 120, required=True)
        if scope not in {"all", "titles", "manuscript", "knowledge"}:
            raise Problem("搜索范围无效。")
        expression = re.compile(re.escape(query), re.IGNORECASE)
        with self.lock:
            project = self.details(project_id)
            chapters = []
            excerpts = []
            knowledge = []
            if scope in {"all", "knowledge"}:
                for item in self.knowledge(project_id):
                    if expression.search(item["title"] + "\n" + item["description"]):
                        knowledge.append({"type": "knowledge", "id": item["id"], "title": item["title"],
                                          "snippet": item["description"][:110], "kind": item["kind"]})
            if scope in {"all", "titles"}:
                chapters = [{"type": "chapter", "id": item["id"], "title": item["title"]}
                            for item in project["chapters"] if expression.search(item["title"])]
            truncated = False
            if scope in {"all", "manuscript"}:
                for item in project["chapters"]:
                    chapter = self.chapter(project_id, item["id"])
                    matches = 0
                    for paragraph in chapter["paragraphs"]:
                        text = paragraph["text"]
                        match = expression.search(text)
                        if match:
                            if len(excerpts) >= 40 or matches >= 4:
                                truncated = True
                                break
                            start, end = match.span()
                            snippet = text[max(0, start - 34):end + 52].replace("\n", " ")
                            excerpts.append({"type": "excerpt", "id": item["id"], "title": item["title"],
                                             "paragraph_id": paragraph["id"], "snippet": snippet,
                                             "quote": match.group(), "scene": paragraph["scene"]})
                            matches += 1
                    if len(excerpts) >= 40:
                        break
            combined = chapters + knowledge + excerpts
            return {"results": combined[:75], "truncated": truncated or len(combined) > 75}

    def chapter(self, project_id, chapter_id):
        with self.lock:
            identifier(chapter_id)
            path = self.path(project_id)
            project = self.details(project_id)
            chapter = next((item for item in project["chapters"] if item["id"] == chapter_id), None)
            if chapter is None:
                raise Problem("找不到此章节。", 404)
            file = self.chapter_path(path, chapter)
            with file.open(encoding="utf-8") as stream:
                text = stream.read()
            return dict(chapter, text=text, revision=digest(text), words=count_words(text),
                        paragraphs=self.paragraphs(path, chapter_id, text))

    @staticmethod
    def paragraphs(path, chapter_id, text):
        anchor_file = path / "anchors" / (chapter_id + ".json")
        stored = load(anchor_file, [])
        old = stored if isinstance(stored, list) else stored["current"]
        archived = [] if isinstance(stored, list) else stored["archived"]
        ids = defaultdict(deque)
        for anchor in old + archived:
            ids[anchor["hash"]].append(anchor["id"])
        result = []
        scene = ""
        for block in re.finditer(r"[^\n]+(?:\n[^\n]+)*", text):
            offset = block.start()
            for chunk in re.split(r"(?m)(?=^#{2,6}[ \t]+)", block.group()):
                if not chunk.strip():
                    offset += len(chunk)
                    continue
                title = re.match(r"^#{2,6}[ \t]+([^\n]+)", chunk)
                if title:
                    scene = title[1].strip()
                value = chunk.strip()
                fingerprint = digest(value)
                anchor = ids[fingerprint].popleft() if ids[fingerprint] else uid()
                result.append({
                    "id": anchor, "hash": fingerprint, "text": value, "scene": scene,
                    "start": offset + len(chunk) - len(chunk.lstrip()),
                })
                offset += len(chunk)
        anchors = [{"id": item["id"], "hash": item["hash"]} for item in result]
        if anchors != old or isinstance(stored, list):
            active = {item["id"] for item in anchors}
            retired = [item for item in old + archived if item["id"] not in active]
            save_json(anchor_file, {"current": anchors, "archived": retired})
        return result

    def save_chapter(self, project_id, chapter_id, text, revision, source="edit", title=None, status=None):
        with self.lock:
            text = manuscript(text)
            current = self.chapter(project_id, chapter_id)
            if revision != current["revision"]:
                raise Problem("此章正文已变化，请重新打开章节或重新生成改写。", 409)
            if title is not None:
                title = field(title, "章节名", required=True)
            if status is not None and status not in CHAPTER_STATES:
                raise Problem("写作状态无效。")
            path = self.path(project_id)
            if text != current["text"]:
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f")
                version = f"{stamp}_{source}_{uid()}"
                atomic(path / "versions" / chapter_id / (version + ".md"), current["text"])
                atomic(self.chapter_path(path, current), text)
            if title is not None or status is not None:
                project = self.details(project_id)
                chapter = next(item for item in project["chapters"] if item["id"] == chapter_id)
                if title is not None:
                    chapter["title"] = title
                if status is not None:
                    chapter["status"] = status
                save_json(path / "project.json", project)
            return self.chapter(project_id, chapter_id)

    def versions(self, project_id, chapter_id):
        with self.lock:
            self.chapter(project_id, chapter_id)
            folder = self.path(project_id) / "versions" / chapter_id
            result = []
            for path in sorted(folder.glob("*.md"), reverse=True):
                stamp, source, _ = path.stem.split("_")
                time = datetime.strptime(stamp, "%Y%m%dT%H%M%S%f").replace(tzinfo=timezone.utc)
                result.append({"id": path.stem, "time": time.isoformat(), "source": source})
            return result

    def version(self, project_id, chapter_id, version_id):
        with self.lock:
            identifier(chapter_id)
            if not re.fullmatch(r"\d{8}T\d{12}_(edit|ai|restore)_[a-f0-9]{32}", version_id):
                raise Problem("找不到此版本。", 404)
            file = self.path(project_id) / "versions" / chapter_id / (version_id + ".md")
            if not file.is_file():
                raise Problem("找不到此版本。", 404)
            return file.read_text(encoding="utf-8")

    def knowledge(self, project_id):
        with self.lock:
            path = self.path(project_id) / "knowledge"
            return sorted((load(item) for item in path.glob("*.json")), key=lambda item: item["created"])

    def save_knowledge(self, project_id, data):
        with self.lock:
            entities = {item["id"]: item for item in self.knowledge(project_id)}
            item_id = data.get("id") or uid()
            identifier(item_id)
            kind = data.get("kind")
            if kind not in KINDS:
                raise Problem("知识类型无效。")
            links = data.get("links", [])
            if not isinstance(links, list) or any(identifier(link) not in entities or link == item_id for link in links):
                raise Problem("关联条目不存在。")
            status = data.get("status", "open")
            if status not in {"open", "resolved", "discarded"}:
                raise Problem("记录状态无效。")
            evidence = data.get("evidence", [])
            former = entities.get(item_id, {})
            if evidence != former.get("evidence", []):
                evidence = self.validate_evidence(project_id, evidence)
            item = {
                "id": item_id, "kind": kind, "links": list(dict.fromkeys(links)), "evidence": evidence,
                "title": field(data.get("title", ""), "名称", required=True),
                "description": field(data.get("description", ""), "描述", 12_000),
                "time": field(data.get("time", ""), "故事时间"),
                "expected": field(data.get("expected", ""), "预计回收位置"),
                "status": status, "created": former.get("created", now()),
            }
            details = data.get("details", former.get("details") if kind == former.get("kind") else None)
            if details is not None:
                from .relations import remap_details, validate_details
                previous_evidence = former.get("evidence", [])
                item["details"] = remap_details(kind, details, previous_evidence, evidence) if (
                    "details" not in data and evidence != previous_evidence
                ) else validate_details(kind, details, evidence)
            save_json(self.path(project_id) / "knowledge" / (item_id + ".json"), item)
            return item

    def validate_evidence(self, project_id, evidence, context=None):
        if not isinstance(evidence, list) or len(evidence) > 16:
            raise Problem("证据格式无效。")
        cleaned = []
        sources = {} if context is None else context
        for ref in evidence:
            if not isinstance(ref, dict) or ref.get("phase") not in PHASES:
                raise Problem("证据类型无效。")
            cid = identifier(ref.get("chapter_id"))
            pid = identifier(ref.get("paragraph_id"))
            if context is None and cid not in sources:
                sources[cid] = self.chapter(project_id, cid)
            chapter = sources.get(cid)
            quote = field(ref.get("quote", ""), "原文引句", 500, required=True)
            if chapter is None or not any(p["id"] == pid and quote in p["text"] for p in chapter["paragraphs"]):
                raise Problem("证据无法定位到对应章节的原文。")
            cleaned.append({"chapter_id": cid, "paragraph_id": pid, "quote": quote, "phase": ref["phase"]})
        return cleaned
