from .storage import digest


TITLE = "潮汐来信"
CHAPTERS = [
    ("01", "雾港来信", """那封信是在退潮的时候送来的。

沈棠站在码头尽头。雾从水面漫上来，远处灯塔的光一明一灭，像有人在黑暗里慢慢眨眼。她听见缆绳擦过木桩，声音短促，到了耳边又被风吹散。

送信人穿着一件蓝色的旧雨衣，帽檐压得很低。他没有问她的名字，只把一只发黄的信封递过来。信封右下角压着一枚褪色的蓝印，上面刻着一尾逆流而游的鱼。沈棠见过那个图样，在父亲失踪前留下的最后一本航海日志上。

「从哪儿寄来的？」她问。

送信人朝海上看了一眼。

「灯塔。」

沈棠低头攥住信封。下一个浪打在木桩上，溅湿了她的裙摆。等她再抬头时，栈桥上只剩一串渐淡的脚印，朝着与来时相反的方向。

她沿着栈桥往回走，没有拆信。潮湿的纸紧贴着掌心，她能摸到里面有一块小小的硬物。它不是钥匙，钥匙不会有这么圆的边缘。她走到岸上才停下来，把信封翻过来。

背面写着一个日期。那是明天。
"""),
    ("02", "纸上的潮线", """## 航海日志

回到家后，沈棠在厨房灯下拆开了信。里面是一片蓝玻璃，切成鱼鳞的弧度。玻璃背面有一道刻痕，与日志里那尾鱼的尾鳍缺口一模一样。

她翻出父亲的日志，一行小字沿着潮位图的边缘写下：等水退到第七格。
"""),
    ("03", "灯塔未熄", """## 第七格

潮水退到了第七格。沈棠站在灯塔门外，将玻璃按进锁孔。刻着鱼鳍缺口的那一面旋入后，门后响起齿轮缓慢脱扣的声音。

门内摆着一张湿漉漉的椅子。椅子下面，露出一本她从没见过的航海日志。
"""),
]

REVISED = """那封信到的时候，潮刚退。

沈棠站在栈桥尽头。雾贴着水面，灯塔的光亮了一次，又灭了。缆绳在木桩上蹭了一声。

蓝雨衣走到她面前，递出信封。右下角是一枚褪色的蓝印：逆流而游的鱼。她在父亲失踪前留下的最后一本航海日志上见过。

「从哪儿寄来的？」

送信人没有抬头。「灯塔。」

浪溅湿了她的裙摆。她再抬眼时，那件雨衣已经消失了。湿脚印朝栈桥另一头去，最后几枚被水一点点填平。

她走上岸才把信封翻过来。指腹碰到纸下的硬物，圆边，不像钥匙。

信封背面写着一个日期。那是明天。
"""


def seed(library, include_in_existing=False):
    existing = library.list()
    if existing and (not include_in_existing or any(item["demo"] for item in existing)):
        return
    project = library.create(TITLE, "一封来自明天的信，和一座从未熄灭的灯塔。", demo=True)
    pid = project["id"]
    chapters = library.add_chapters(pid, [{"title": title, "text": text} for _, title, text in CHAPTERS])
    chapter = library.chapter(pid, chapters[0]["id"])
    paragraph = next(item for item in chapter["paragraphs"] if "蓝印" in item["text"])
    character = library.save_knowledge(pid, {
        "kind": "character", "title": "沈棠", "description": "灯塔守塔人的女儿，正在追查父亲的失踪。",
        "details": {"aliases": ["守塔人的女儿"]},
    })
    library.save_knowledge(pid, {
        "kind": "foreshadowing", "title": "逆流而游的鱼", "description": "蓝印与父亲的航海日志使用了同一个图样。",
        "links": [character["id"]], "expected": "灯塔线",
        "evidence": [{"chapter_id": chapter["id"], "paragraph_id": paragraph["id"],
                      "phase": "setup", "quote": "一尾逆流而游的鱼"}],
    })
    messenger = library.save_knowledge(pid, {
        "kind": "character", "title": "送信人", "description": "在栈桥交给沈棠信封的人。",
        "details": {"aliases": ["蓝雨衣"]},
    })
    letter = "他没有问她的名字，只把一只发黄的信封递过来。"
    library.save_knowledge(pid, {
        "kind": "relationship", "title": "蓝雨衣主动递信", "description": "送信人认定交付对象，省去确认身份的步骤。",
        "links": [messenger["id"], character["id"]],
        "evidence": [{"chapter_id": chapter["id"], "paragraph_id": paragraph["id"], "phase": "setup", "quote": letter}],
        "details": {"source": "蓝雨衣", "target": "沈棠", "changes": [{
            "before": "", "after": "主动递信", "reason": "交付时没有询问姓名。", "certainty": "explicit", "evidence_indexes": [0],
        }]},
    })
    observations = []
    for item, quote, status, reason in [
        (chapters[1], "玻璃背面有一道刻痕", "unknown", "这处只揭示玻璃的图样。"),
        (chapters[2], "将玻璃按进锁孔", "knows", "沈棠主动用玻璃开门，并听见锁内齿轮松脱。"),
    ]:
        source = library.chapter(pid, item["id"])
        anchor = next(p for p in source["paragraphs"] if quote in p["text"])
        observations.append(({"chapter_id": source["id"], "paragraph_id": anchor["id"], "phase": "setup", "quote": quote},
                             {"person": "沈棠", "state": status, "reason": reason, "certainty": "explicit",
                              "evidence_indexes": [len(observations)]}))
    library.save_knowledge(pid, {
        "kind": "knowledge_gap", "title": "沈棠何时能确认玻璃的用途", "description": "拆信和开门提供了不同阶段的证据。",
        "links": [character["id"]], "evidence": [ref for ref, _ in observations],
        "details": {"secret": "蓝玻璃能打开灯塔的门", "observations": [entry for _, entry in observations]},
    })
    library.save_knowledge(pid, {
        "kind": "event", "title": "退潮时收到来信", "description": "一名穿蓝雨衣的人在栈桥交给沈棠一封信。",
        "time": "第 1 天 · 傍晚", "links": [character["id"]],
        "evidence": [{"chapter_id": chapter["id"], "paragraph_id": chapter["paragraphs"][0]["id"],
                      "phase": "setup", "quote": "那封信是在退潮的时候送来的。"}],
    })


def example(chapter):
    if chapter["revision"] != digest(CHAPTERS[0][2]):
        return None
    return REVISED
