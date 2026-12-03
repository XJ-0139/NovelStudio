import argparse
import hmac
import io
import json
import mimetypes
import sys
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from . import __version__

from .importing import preview
from .jobs import Jobs, compare
from .providers import Models
from .sample import example, seed
from .skills import SkillLibrary
from .storage import Library, Problem, field, manuscript
from .workspace_lock import workspace_lock


BASE = Path(__file__).resolve().parent.parent
WEB = BASE / "web"
ASSETS = {
    "/": "index.html", "/style.css": "style.css", "/app.js": "app.js", "/ui.js": "ui.js",
    "/analysis.js": "analysis.js", "/analysis.css": "analysis.css", "/relationships.js": "relationships.js",
    "/skills.js": "skills.js", "/skills.css": "skills.css",
}


class Workspace:
    def __init__(self, root, sample=True):
        self.library = Library(root)
        if sample:
            seed(self.library)
        self.models = Models(self.library.root)
        self.skills = SkillLibrary(self.library.root)
        self.jobs = Jobs(self.library, self.models, skills=self.skills)

    def chapter_payload(self, project_id, chapter):
        return dict(chapter, example=self.library.details(project_id)["demo"] and example(chapter) is not None)

    def route(self, method, parts, data):
        library, jobs = self.library, self.jobs
        if parts == ["settings"]:
            with library.lock:
                return self.models.save(data) if method == "POST" else self.models.settings()
        if parts == ["settings", "check"] and method == "POST":
            return {"message": self.models.check(data.get("provider"))}
        if parts == ["settings", "models"] and method == "POST":
            return {"models": self.models.catalog(data.get("provider"), data.get("url"))}
        if parts == ["skills"]:
            return self.skills.save(data) if method == "POST" else self.skills.list(include_archived=True)
        if parts and parts[0] == "skills" and len(parts) >= 2:
            skill_id = parts[1]
            if len(parts) == 2:
                return self.skills.save(data, skill_id) if method == "POST" else self.skills.get(skill_id)
            if parts[2:] == ["archive"] and method == "POST":
                if not isinstance(data.get("archived"), bool):
                    raise Problem("归档状态无效。")
                return self.skills.archive(skill_id, data["archived"])
            if parts[2:] == ["clone"] and method == "POST":
                return self.skills.clone(skill_id, data.get("title"))
        if parts == ["diff"] and method == "POST":
            return compare(manuscript(data.get("before", "")), manuscript(data.get("after", "")))
        if parts == ["projects"]:
            return library.create(data.get("title", ""), data.get("description", "")) if method == "POST" else library.list()
        if len(parts) < 2 or parts[0] != "projects":
            raise Problem("找不到此接口。", 404)
        pid = parts[1]
        rest = parts[2:]
        if not rest:
            return library.details(pid) if method == "GET" else library.update_project(
                pid, data.get("title", ""), data.get("description", ""))
        if rest == ["volumes"] and method == "POST":
            return library.add_volume(pid, data.get("title", ""))
        if len(rest) == 2 and rest[0] == "volumes" and method == "POST":
            return library.update_volume(pid, rest[1], data.get("title", ""), data.get("position"))
        if rest == ["search"] and method == "POST":
            return library.search(pid, data.get("query", ""), data.get("scope", "all"))
        if rest == ["import", "preview"] and method == "POST":
            library.path(pid)
            return preview(data.get("documents"), data.get("split") is not False)
        if rest == ["chapters"] and method == "POST":
            return library.add_chapters(pid, data.get("chapters"))
        if rest == ["knowledge"]:
            return library.save_knowledge(pid, data) if method == "POST" else library.knowledge(pid)
        if rest == ["relations"] and method == "GET":
            from .relations import build_view
            return build_view(library, pid)
        if rest == ["jobs"]:
            return jobs.start(pid, data) if method == "POST" else jobs.list(pid)
        if rest == ["jobs", "plan"] and method == "POST":
            return jobs.plan(pid, data)
        if rest and rest[0] == "jobs" and len(rest) >= 2:
            job_id = rest[1]
            if len(rest) == 2 and method == "GET":
                return jobs.get(pid, job_id)
            if rest[2:] == ["cancel"] and method == "POST":
                return jobs.cancel(pid, job_id)
            if rest[2:] == ["retry"] and method == "POST":
                return jobs.retry(pid, job_id, data)
            if rest[2:] == ["review"] and method == "POST":
                result = jobs.review(pid, job_id, data)
                return self.chapter_payload(pid, result) if result and "revision" in result else result
        if rest and rest[0] == "chapters" and len(rest) >= 2:
            chapter_id = rest[1]
            if rest[2:] == ["organize"] and method == "POST":
                return self.chapter_payload(pid, library.organize_chapter(pid, chapter_id, data))
            if len(rest) == 2:
                if method == "GET":
                    return self.chapter_payload(pid, library.chapter(pid, chapter_id))
                saved = library.save_chapter(pid, chapter_id, data.get("text", ""), data.get("revision"),
                                             title=data.get("title"), status=data.get("status"))
                return self.chapter_payload(pid, saved)
            if rest[2:] == ["versions"] and method == "GET":
                return library.versions(pid, chapter_id)
            if len(rest) == 4 and rest[2] == "versions":
                text = library.version(pid, chapter_id, rest[3])
                if method == "GET":
                    return {"text": text}
                restored = library.save_chapter(pid, chapter_id, text, data.get("revision"), source="restore")
                return self.chapter_payload(pid, restored)
        raise Problem("找不到此接口。", 404)

    def export(self, project_id):
        with self.library.lock:
            path = self.library.path(project_id)
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.write(path / "project.json", "project.json")
                for folder in ("manuscript", "knowledge", "anchors", "versions"):
                    for file in (path / folder).rglob("*"):
                        if file.is_file() and not file.is_symlink() and file.suffix in {".json", ".md"}:
                            if path in file.resolve().parents:
                                archive.write(file, file.relative_to(path).as_posix())
            return stream.getvalue()

    def close(self):
        with self.library.lock:
            for task in self.jobs.running.values():
                task.set()
        self.jobs.executor.shutdown(wait=True)
        self.jobs.db.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "NovelStudio"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.handle_request("GET")

    def do_POST(self):
        self.handle_request("POST")

    def handle_request(self, method):
        try:
            port = self.server.server_port
            host = self.headers.get("Host")
            if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
                raise Problem("请使用本机地址访问。", 403)
            desktop_token = getattr(self.server, "desktop_token", None)
            if desktop_token and not hmac.compare_digest(
                self.headers.get("X-Novel-Studio-Desktop", "").encode("latin-1"), desktop_token.encode("ascii")
            ):
                raise Problem("请从桌面窗口访问工作台。", 403)
            origin = self.headers.get("Origin")
            if origin and origin != f"http://{host}":
                raise Problem("禁止跨站访问。", 403)
            path = urlsplit(self.path).path
            if method == "GET" and path in ASSETS:
                file = WEB / ASSETS[path]
                content_type = "text/javascript" if file.suffix == ".js" else mimetypes.guess_type(str(file))[0]
                self.send(file.read_bytes(), content_type + "; charset=utf-8")
                return
            if not path.startswith("/api/"):
                raise Problem("页面不存在。", 404)
            if self.headers.get("X-Novel-Studio") != "1":
                raise Problem("请求缺少工作台标识。", 403)
            parts = path.strip("/").split("/")[1:]
            data = self.read_json() if method == "POST" else {}
            app = self.server.app
            if method == "GET" and len(parts) == 3 and parts[0] == "projects" and parts[2] == "export":
                self.send(app.export(parts[1]), "application/zip", disposition='attachment; filename="novel-studio.zip"')
            else:
                self.json(app.route(method, parts, data))
        except Problem as error:
            self.json({"error": str(error)}, error.status)
        except (ConnectionError, TimeoutError):
            return
        except Exception as error:
            print(f"本地请求失败 ({type(error).__name__})", file=sys.stderr)
            self.json({"error": "本地服务处理请求时发生错误。"}, 500)

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise Problem("请求需要使用 JSON。", 415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16_000_000:
                raise Problem("请求超过 16 MB 或内容为空。", 413)
            data = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError()
            return data
        except (UnicodeError, ValueError):
            raise Problem("请求不是有效的 JSON。")

    def json(self, value, status=200):
        self.send(json.dumps(value, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    def send(self, body, content_type, status=200, disposition=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        if disposition:
            self.send_header("Content-Disposition", disposition)
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(20)
        return connection, address


def main():
    parser = argparse.ArgumentParser(description="Novel Studio 本地写作工作台")
    parser.add_argument("--version", action="version", version=f"Novel Studio {__version__}")
    parser.add_argument("--port", type=int, help="默认尝试 8765，端口不可用时自动选择空闲端口")
    parser.add_argument("--data", type=Path, default=BASE / ".novel-studio")
    parser.add_argument("--no-sample", action="store_true")
    args = parser.parse_args()
    try:
        with workspace_lock(args.data):
            try:
                server = Server(("127.0.0.1", 8765 if args.port is None else args.port), Handler)
            except OSError:
                if args.port is not None:
                    parser.error(f"端口 {args.port} 不可用，请通过 --port 指定其他端口。")
                server = Server(("127.0.0.1", 0), Handler)
            with server:
                server.app = Workspace(args.data, sample=not args.no_sample)
                print(f"Novel Studio  http://127.0.0.1:{server.server_port}", flush=True)
                try:
                    server.serve_forever()
                except KeyboardInterrupt:
                    pass
                finally:
                    server.app.close()
    except Problem as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
