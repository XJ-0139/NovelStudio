import copy
import json
import re
from collections import Counter

from .storage import Problem


SINGLE_LIMIT = 60_000
DEFAULT_BATCH_CHARS = 18_000
MERGE_CHARS = 20_000
QUOTE_OVERLAP = 500


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def encoded_size(value):
    return len(encode(value))


def source(chapter):
    return {
        "chapter_id": chapter["id"], "title": chapter["title"],
        "paragraphs": [{"paragraph_id": paragraph["id"], "text": paragraph["text"]}
                       for paragraph in chapter["paragraphs"]],
    }


def slices(paragraph, budget):
    if encoded_size(paragraph) <= budget:
        yield paragraph
        return
    # Preserve anchors and overlap so evidence spanning a split remains quotable.
    text = paragraph["text"]
    overhead = encoded_size(dict(paragraph, text=""))
    start = 0
    while start < len(text):
        left = 1
        right = min(len(text) - start, budget - overhead)
        while left < right:
            middle = (left + right + 1) // 2
            if encoded_size(text[start:start + middle]) - 2 <= budget - overhead:
                left = middle
            else:
                right = middle - 1
        end = start + left
        if end < len(text):
            natural_break = max(text.rfind(char, start + left // 2, end) for char in "。！？\n")
            if natural_break >= 0:
                end = natural_break + 1
        yield dict(paragraph, text=text[start:end])
        if end == len(text):
            return
        start = end - min(QUOTE_OVERLAP, (end - start) // 4)


def chapter_parts(item, budget):
    if encoded_size(item) + 2 <= budget:
        return [item] if item["paragraphs"] else []
    empty = dict(item, paragraphs=[])
    # Reserve space for list framing and part numbering added after splitting.
    available = budget - encoded_size(empty) - 52
    chunks, current, size = [], [], 0
    for paragraph in item["paragraphs"]:
        for piece in slices(paragraph, available):
            length = encoded_size(piece) + bool(current)
            if current and size + length > available:
                chunks.append(current)
                current = []
                size = 0
                length -= 1
            current.append(piece)
            size += length
    if current:
        chunks.append(current)
    return [dict(empty, paragraphs=chunk, part=index, parts=len(chunks))
            for index, chunk in enumerate(chunks, 1)]


def make_plan(chapters, requested="auto", budget=DEFAULT_BATCH_CHARS):
    if not isinstance(requested, str) or requested not in {"auto", "single", "batch"}:
        raise Problem("分析模式无效。")
    if type(budget) is not int or not 4_000 <= budget <= 40_000:
        raise Problem("每批字符预算须在 4,000 至 40,000 之间。")
    sources = [source(chapter) for chapter in chapters.values()]
    if not any(item["paragraphs"] for item in sources):
        raise Problem("所选章节没有可以分析的正文。")
    characters = sum(len(chapter["text"]) for chapter in chapters.values())
    single_size = 1 + sum(encoded_size(item) + 1 for item in sources)
    mode = "batch" if requested == "batch" or single_size > SINGLE_LIMIT else "single"
    if mode == "single":
        return mode, characters, [sources]
    batches, current, size = [], [], 2
    for item in sources:
        for part in chapter_parts(item, budget):
            length = encoded_size(part) + bool(current)
            if current and size + length > budget:
                batches.append(current)
                current = []
                size = 2
                length -= 1
            current.append(part)
            size += length
    if current:
        batches.append(current)
    return mode, characters, batches


def batch_scope(content):
    return [{"id": item["chapter_id"], "title": item["title"],
             "part": item.get("part", 1), "parts": item.get("parts", 1)}
            for item in content]


def batch_context(content):
    context = {}
    for chapter in content:
        record = context.setdefault(chapter["chapter_id"], {"paragraphs": []})
        record["paragraphs"].extend(
            {"id": entry["paragraph_id"], "text": entry["text"]} for entry in chapter["paragraphs"]
        )
    return context


def normalized_title(title):
    return re.sub(r"\W|_", "", title.casefold())


def topic_order(candidates):
    def words(title):
        key = normalized_title(title)
        return {key[index:index + 2] for index in range(len(key) - 1)}

    counts = Counter(word for candidate in candidates for word in words(candidate["title"]))

    def key(candidate):
        details = candidate.get("details", {})
        if "source" in details:
            return normalized_title(details["source"]), normalized_title(details["target"])
        # Shared uncommon title fragments keep distant chapters in the same merge window.
        title = normalized_title(candidate["title"])
        options = [word for word in words(title) if counts[word] > 1]
        topic = min(options, key=lambda word: (counts[word], title.find(word))) if options else title
        return topic, title

    return sorted(candidates, key=key)


def compact(candidate):
    value = {"id": candidate["id"], "title": candidate["title"],
             "description": candidate["description"][:360],
             "evidence": [dict(ref, quote=ref["quote"][:160]) for ref in candidate["evidence"]]}
    if "details" in candidate:
        value["details"] = candidate["details"]
    # Very long structured details stay with the full local candidate.
    if encoded_size(value) > MERGE_CHARS - 2:
        value.pop("details", None)
    return value


def windows(candidates):
    groups, current, size = [], [], 2
    for candidate in candidates:
        value = compact(candidate)
        length = encoded_size(value) + bool(current)
        if current and size + length > MERGE_CHARS:
            groups.append(current)
            current = []
            size = 2
            length -= 1
        current.append(value)
        size += length
    if current:
        groups.append(current)
    return groups


def merge_schema(schema):
    schema = copy.deepcopy(schema)
    item = schema["properties"]["findings"]["items"]
    item["properties"]["source_ids"] = {"type": "array", "items": {"type": "string"}}
    item["required"].append("source_ids")
    return schema


def citation_key(ref):
    return ref["chapter_id"], ref["paragraph_id"], ref["quote"], ref["phase"]


def from_excerpt(ref, excerpt):
    return (ref["chapter_id"] == excerpt["chapter_id"] and ref["paragraph_id"] == excerpt["paragraph_id"]
            and ref["quote"] in excerpt["quote"])


def preserve_citations(merged, candidates, kind):
    evidence = merged["evidence"]
    indexes = {citation_key(ref): index for index, ref in enumerate(evidence)}
    details = merged.get("details")
    detail_field = {"relationship": "changes", "knowledge_gap": "observations"}.get(kind)
    for candidate in candidates:
        candidate_details = candidate.get("details", {})
        mapped = []
        for ref in candidate["evidence"]:
            key = citation_key(ref)
            if key not in indexes:
                indexes[key] = len(evidence)
                evidence.append(ref)
            mapped.append(indexes[key])
        if detail_field is None:
            continue
        for reading in candidate_details[detail_field]:
            moved = dict(reading, evidence_indexes=[mapped[index] for index in reading["evidence_indexes"]])
            if moved not in details[detail_field]:
                details[detail_field].append(moved)
    return len(evidence) <= 16 and (detail_field is None or len(details[detail_field]) <= 16)
