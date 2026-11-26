"""Split locally supplied novels without changing their source files."""

import argparse
import re
from pathlib import Path

from .storage import Library, Problem, count_words, field, manuscript


NUMBER = "零〇一二三四五六七八九十百千万两兩壹贰叁肆伍陆柒捌玖拾0-9０-９"
SEPARATOR = r"[ \t　.、:：\-—]+"
CHAPTER = re.compile(rf"^(?:第[ \t]*[{NUMBER}]+[ \t]*[章回节篇]|Chapter[ \t]+\d+)(?:{SEPARATOR}[^\n]*)?$", re.I)
VOLUME = re.compile(rf"^(?:第[ \t]*[{NUMBER}]+[ \t]*[卷部]|Volume[ \t]+\d+)(?:{SEPARATOR}[^\n]*)?$", re.I)
MARKDOWN = re.compile(r"^#{1,6}[ \t]+(.+)")
FENCE = re.compile(r"^(?:`{3,}|~{3,})")
FILE_LIMIT = 6_000_000


def headings(text):
    fenced = None
    offset = 0
    for line in text.splitlines(keepends=True):
        stripped = line.strip()
        fence = FENCE.match(stripped)
        if fence:
            marker = fence.group()
            if fenced is None:
                fenced = marker
            elif marker[0] == fenced[0] and len(marker) >= len(fenced) and stripped == marker:
                fenced = None
        elif fenced is None:
            md = MARKDOWN.fullmatch(stripped)
            title = (md[1] if md else stripped).strip()
            if CHAPTER.fullmatch(title):
                yield offset, "chapter", title[:120]
            elif VOLUME.fullmatch(title):
                yield offset, "volume", title[:120]
        offset += len(line)


def parse_document(name, text, default_volume="", split=True):
    text = field(text, "文稿", FILE_LIMIT, trim=False).lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    if not text.strip() or "\0" in text:
        raise Problem(f"「{name}」没有可导入的正文。")
    base = Path(name).stem[:120]
    first_line = text.lstrip().split("\n", 1)[0]
    heading = MARKDOWN.fullmatch(first_line)
    title = (heading[1].strip()[:120] if heading else base) or "未命名章节"
    if not split:
        return [{"title": title, "text": text, "volume_title": default_volume, "words": count_words(text)}]
    markers = list(headings(text))
    if sum(kind == "chapter" for _, kind, _ in markers) < 2:
        return [{"title": title, "text": text, "volume_title": default_volume, "words": count_words(text)}]
    records = []
    volume = default_volume
    start, label = 0, (title + " · 卷首")[:120]
    has_chapter = False
    for offset, kind, value in markers:
        if kind == "volume":
            if text[start:offset].strip():
                records.append((start, offset, label, volume))
            start, label, volume, has_chapter = offset, (value + " · 卷首")[:120], value, False
            continue
        fragment = text[start:offset]
        if not has_chapter and VOLUME.fullmatch(re.sub(r"^#{1,6}[ \t]+", "", fragment.strip())):
            label, has_chapter = value, True
            continue
        if fragment.strip():
            records.append((start, offset, label, volume))
        start, label, has_chapter = offset, value, True
    records.append((start, len(text), label, volume))
    return [{"title": label, "text": text[start:end], "volume_title": volume, "words": count_words(text[start:end])}
            for start, end, label, volume in records]


def preview(documents, split=True):
    if not isinstance(documents, list) or not 1 <= len(documents) <= 150:
        raise Problem("请选择 1–150 个 TXT 或 Markdown 文件。")
    records = []
    for document in documents:
        if not isinstance(document, dict):
            raise Problem("文稿格式不正确。")
        name = field(document.get("name", ""), "文件名", 240, required=True)
        volume = field(document.get("volume", ""), "卷名")
        if Path(name).suffix.lower() not in {".txt", ".md", ".markdown"}:
            raise Problem(f"「{name}」的格式不受支持。")
        parsed = parse_document(name, document.get("text", ""), volume, split=split)
        for item in parsed:
            try:
                manuscript(item["text"])
            except Problem as error:
                raise Problem(f"「{item['title']}」无法导入。{error}")
        records.extend(parsed)
        if len(records) > 150:
            raise Problem("拆分后超过 150 章，请分批导入。")
    return records


def read_text(file):
    data = file.read_bytes()
    if len(data) > FILE_LIMIT:
        raise Problem("单个文件超过 6 MB，请拆分后导入。")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeError:
        return data.decode("gb18030")


def main():
    parser = argparse.ArgumentParser(description="把本机 TXT 或 Markdown 文稿导入一个新项目")
    parser.add_argument("source", type=Path)
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parent.parent / ".novel-studio")
    parser.add_argument("--title", help="新项目名称")
    parser.add_argument("--whole-file", action="store_true", help="将文件作为一个章节")
    arguments = parser.parse_args()
    try:
        records = preview([{"name": arguments.source.name, "text": read_text(arguments.source)}], not arguments.whole_file)
        library = Library(arguments.data)
        project = library.create(arguments.title or arguments.source.stem)
        library.add_chapters(project["id"], records)
    except (OSError, UnicodeError, Problem) as error:
        parser.error(str(error))
    print(f"导入完成 · {len(records)} 章 · {sum(item['words'] for item in records):,} 字符")


if __name__ == "__main__":
    main()
