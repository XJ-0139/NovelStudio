import re
import unicodedata
from collections import defaultdict
from copy import deepcopy

from .providers import FINDINGS
from .storage import Problem, field


CERTAINTY = ("explicit", "inferred")
STATES = ("knows", "suspects", "misled", "unaware", "unknown")
STRUCTURED_KINDS = ("relationship", "knowledge_gap")
UNPLACED = (float("inf"), float("inf"))


def normalize(value):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value)).strip().casefold()


def schema_object(**properties):
    return {"type": "object", "additionalProperties": False, "properties": properties,
            "required": list(properties)}


def schema_array(items):
    return {"type": "array", "items": items}


TEXT = {"type": "string"}
OBSERVATION_FIELDS = {
    "reason": TEXT,
    "certainty": {"type": "string", "enum": list(CERTAINTY)},
    "evidence_indexes": schema_array({"type": "integer"}),
}
DETAILS_SCHEMA = {
    "relationship": schema_object(
        source=TEXT, target=TEXT,
        changes=schema_array(schema_object(before=TEXT, after=TEXT, **OBSERVATION_FIELDS)),
    ),
    "knowledge_gap": schema_object(
        secret=TEXT,
        observations=schema_array(schema_object(person=TEXT, state={"type": "string", "enum": list(STATES)},
                                               **OBSERVATION_FIELDS)),
    ),
}


def finding_schema(kind):
    if kind not in DETAILS_SCHEMA:
        return FINDINGS
    schema = deepcopy(FINDINGS)
    item = schema["properties"]["findings"]["items"]
    item["properties"]["details"] = DETAILS_SCHEMA[kind]
    item["required"].append("details")
    return schema


def relation_instructions(kind):
    common = (
        "每个变化或认知观察都必须有原文依据，先在该条 findings 的 evidence 填入准确引句，"
        "再用 evidence_indexes 数组指向该条 evidence 的零基下标。合并候选时根据合并后证据数组重建索引。"
        "对同一原文无法消解的相互矛盾观察分别保留。certainty 为 explicit（原文直接交代）"
        "或 inferred（可解释的推论，说明依据）。证据索引按叙事先后排序。"
    )
    if kind == "relationship":
        return (
            "以人物 A 对人物 B 的方向输出关系，反方向有独立变化时另列。"
            "details 包含 source、target、changes；changes 中每项包含 before、after、reason、"
            "certainty、evidence_indexes。首次观察、旧状态无依据时 before 留空。"
            "after 写出该方向在这个位置表现出的关系。reason 解释变化原因；未知时明确说明。"
            "同名或代称可能指向不同人物时保留原称呼或带上下文的称呼，避免无证据合并。"
        ) + common
    if kind == "knowledge_gap":
        return (
            "以同一个秘密、关键事件或信息差为一条候选，用 details.secret 简明写出信息。"
            "details.observations 中每项包含 person、state、reason、certainty、evidence_indexes。"
            "state 取 knows（已知）、suspects（怀疑）、misled（相信了与信息相反或不符的事实）、"
            "unaware（原文明确其当时不知情）或 unknown（原文涉及该人的知情情况但含义不明确）。"
            "角色没出场、没提到某信息、或读者已知，均不足以判定角色不知情。"
            "unaware 必须是 explicit。按人物分别记录并保留知情状态发生变化的位置。"
        ) + common
    return ""


def collection(value, name, maximum=16):
    if not isinstance(value, list) or not 1 <= len(value) <= maximum:
        raise Problem(f"{name}需包含 1–{maximum} 项。")
    return value


def attribute(value, options, name):
    if not isinstance(value, str) or value not in options:
        raise Problem(f"{name}无效。")
    return value


def reading(value, evidence):
    if not isinstance(value, dict):
        raise Problem("人物变化的结构不正确。")
    indexes = collection(value.get("evidence_indexes"), "原文证据索引")
    if any(type(index) is not int or not 0 <= index < len(evidence) for index in indexes):
        raise Problem("人物变化引用了不存在的原文证据。")
    certainty = attribute(value.get("certainty"), CERTAINTY, "原文确定性")
    return {
        "reason": field(value.get("reason", ""), "依据说明", 2500, required=certainty == "inferred"),
        "certainty": certainty,
        "evidence_indexes": list(dict.fromkeys(indexes)),
    }


def validate_details(kind, details, evidence):
    if not isinstance(details, dict):
        raise Problem("知识条目缺少结构化明细。")
    if kind == "character":
        aliases = details.get("aliases", [])
        if not isinstance(aliases, list) or len(aliases) > 30:
            raise Problem("每个人物最多可登记 30 个别名。")
        cleaned = {}
        for value in aliases:
            alias = field(value, "人物别名", 120, required=True)
            cleaned.setdefault(normalize(alias), alias)
        return {"aliases": list(cleaned.values())}
    if kind not in STRUCTURED_KINDS or not isinstance(evidence, list):
        raise Problem("此条目的结构化明细无效。")
    if kind == "relationship":
        source = field(details.get("source", ""), "关系起点人物", required=True)
        target = field(details.get("target", ""), "关系指向人物", required=True)
        if normalize(source) == normalize(target):
            raise Problem("关系两端需填写不同人物。")
        changes = []
        for value in collection(details.get("changes"), "关系变化"):
            entry = reading(value, evidence)
            changes.append(dict(entry, before=field(value.get("before", ""), "此前关系", 300),
                                after=field(value.get("after", ""), "此后关系", 300, required=True)))
        return {"source": source, "target": target, "changes": changes}
    secret = field(details.get("secret", ""), "秘密或关键信息", 300, required=True)
    observations = []
    for value in collection(details.get("observations"), "认知观察"):
        entry = reading(value, evidence)
        state = attribute(value.get("state"), STATES, "知情状态")
        if state == "unaware" and entry["certainty"] != "explicit":
            raise Problem("只有直接原文证据才能标记角色明确不知情。")
        observations.append(dict(entry, person=field(value.get("person", ""), "观察人物", required=True),
                                 state=state))
    return {"secret": secret, "observations": observations}


def remap_details(kind, details, old_evidence, evidence):
    cleaned = validate_details(kind, details, old_evidence)
    if kind not in STRUCTURED_KINDS:
        return cleaned
    movement_key = "changes" if kind == "relationship" else "observations"
    for movement in cleaned[movement_key]:
        indexes = []
        for index in movement["evidence_indexes"]:
            reference = old_evidence[index]
            match = next((position for position, candidate in enumerate(evidence) if candidate == reference), None)
            if match is None:
                raise Problem("原文证据已被此结构化条目引用，请先调整对应的关系变化或知情状态。", 409)
            indexes.append(match)
        movement["evidence_indexes"] = indexes
    return validate_details(kind, cleaned, evidence)


def person_index(entries):
    actors, groups, names = [], defaultdict(dict), {}
    for item in entries:
        if item["kind"] != "character":
            continue
        name = item["title"]
        details = item.get("details") or {}
        aliases = [alias for alias in details.get("aliases", []) if normalize(alias) != normalize(name)]
        person = {"id": item["id"], "name": name}
        actors.append(dict(person, aliases=aliases))
        for label in [name, *aliases]:
            key = normalize(label)
            groups[key][item["id"]] = person
            names.setdefault(key, label)
    ambiguities = [{"name": names[key], "candidates": list(values.values())}
                   for key, values in groups.items() if len(values) > 1]
    return actors, groups, ambiguities


def person_reference(name, groups):
    match = list(groups.get(normalize(name), {}).values())
    if len(match) == 1:
        return dict(match[0], candidates=[])
    return {"id": None, "name": name, "candidates": match}


def person_key(person, entry_id):
    if person["id"]:
        return ("resolved", person["id"])
    if person["candidates"]:
        return ("ambiguous", entry_id, normalize(person["name"]))
    return ("unnamed", normalize(person["name"]))


def referenced_paragraphs(library, project_id, entries, project_chapters):
    ids = {reference["chapter_id"] for item in entries for reference in item["evidence"]}
    locator = {}
    for order, entry in enumerate(project_chapters, 1):
        if entry["id"] not in ids:
            continue
        try:
            chapter = library.chapter(project_id, entry["id"])
        except (Problem, FileNotFoundError):
            chapter = dict(entry, paragraphs=[])
        locator[chapter["id"]] = (order, chapter["title"], {
            paragraph["id"]: (index, paragraph) for index, paragraph in enumerate(chapter["paragraphs"], 1)
        })
    return locator


def cited_evidence(ref, locator):
    chapter_order, title, paragraphs = locator.get(ref["chapter_id"], (None, "", {}))
    paragraph_order, paragraph = paragraphs.get(ref["paragraph_id"], (None, {}))
    stale = not paragraph or ref["quote"] not in paragraph["text"]
    return dict(ref, chapter_title=title, chapter_order=chapter_order,
                paragraph_order=paragraph_order, scene=paragraph.get("scene", ""), stale=stale)


def position(ref):
    return (ref["chapter_order"] if ref["chapter_order"] is not None else UNPLACED[0],
            ref["paragraph_order"] if ref["paragraph_order"] is not None else UNPLACED[1])


def as_of(movement):
    located = [position(ref) for ref in movement["evidence"] if not ref["stale"]]
    missing = [position(ref) for ref in movement["evidence"]]
    return max(located or missing, default=UNPLACED)


def movement_entry(item, movement, evidence, text_fields):
    refs = sorted((evidence[index] for index in movement["evidence_indexes"]), key=position)
    return dict({key: movement[key] for key in text_fields}, entry_id=item["id"], title=item["title"],
                reason=movement["reason"], certainty=movement["certainty"], evidence=refs,
                stale=not refs or any(ref["stale"] for ref in refs))


def latest_readings(observations):
    by_actor = defaultdict(list)
    for observation in observations:
        actor = observation["person"]
        if not observation["stale"]:
            by_actor[person_key(actor, observation["entry_id"])].append(observation)
    result = []
    for values in by_actor.values():
        latest_position = max(as_of(observation) for observation in values)
        latest = [observation for observation in values if as_of(observation) == latest_position]
        states = list(dict.fromkeys(observation["state"] for observation in latest))
        result.append({"person": latest[0]["person"], "state": states[0] if len(states) == 1 else "conflict",
                       "states": states, "observations": latest})
    return result


def build_view(library, project_id):
    with library.lock:
        project = library.details(project_id)
        records = [entry for entry in library.knowledge(project_id) if entry["status"] != "discarded"]
        actors, groups, ambiguities = person_index(records)
        prepared = [
            entry for entry in records if entry["kind"] in STRUCTURED_KINDS and entry.get("details")
        ]
        locator = referenced_paragraphs(library, project_id, prepared, project["chapters"])
        relationships, secrets = {}, {}
        for item in prepared:
            kind = item["kind"]
            details = validate_details(kind, item["details"], item["evidence"])
            evidence = [cited_evidence(ref, locator) for ref in item["evidence"]]
            if kind == "relationship":
                source = person_reference(details["source"], groups)
                target = person_reference(details["target"], groups)
                key = (person_key(source, item["id"]), person_key(target, item["id"]))
                arc = relationships.setdefault(key, {
                    "source": source, "target": target, "timeline": [],
                    "identity_conflict": source["id"] is not None and source["id"] == target["id"],
                })
                arc["timeline"].extend(movement_entry(item, change, evidence, ("before", "after"))
                                       for change in details["changes"])
            else:
                label = details["secret"]
                secret = secrets.setdefault(normalize(label), {"secret": label, "observations": []})
                for observation in details["observations"]:
                    result = movement_entry(item, observation, evidence, ("state",))
                    result["person"] = person_reference(observation["person"], groups)
                    secret["observations"].append(result)
        for arc in relationships.values():
            arc["timeline"].sort(key=as_of)
        for secret in secrets.values():
            secret["observations"].sort(key=as_of)
            secret["latest"] = latest_readings(secret["observations"])
        return {"actors": actors, "ambiguities": ambiguities,
                "relationships": list(relationships.values()), "secrets": list(secrets.values())}
