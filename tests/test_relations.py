import tempfile
import unittest

from studio.relations import build_view, finding_schema, remap_details, validate_details
from studio.storage import Library, Problem


def proof(chapter, paragraph=0):
    anchor = chapter["paragraphs"][paragraph]
    return {"chapter_id": chapter["id"], "paragraph_id": anchor["id"],
            "quote": anchor["text"], "phase": "setup"}


def reading(index, **details):
    return dict(reason="原文观察。", certainty="explicit", evidence_indexes=[index], **details)


class RelationsTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.library = Library(self.folder.name)
        self.project = self.library.create("夜班列车")["id"]
        entries = self.library.add_chapters(self.project, [
            {"title": "相遇", "text": "甲将一张车票交给乙。\n\n乙不知道车票通往何处。"},
            {"title": "揭晓", "text": "乙知道车票通往了旧城。\n\n乙决定帮助甲。", "volume_title": "下卷"},
        ])
        self.early, self.late = [self.library.chapter(self.project, entry["id"]) for entry in entries]
        self.first = self.entry("character", "甲", {"aliases": ["司机", "ＡＢＣ", "abc"]})
        self.second = self.entry("character", "乙", {"aliases": ["乘客"]})

    def entry(self, kind, name, details, evidence=None):
        record = {"kind": kind, "title": name, "details": details, "evidence": evidence or []}
        return self.library.save_knowledge(self.project, record)

    def view(self):
        return build_view(self.library, self.project)

    def test_directional_aliases_and_narrative_order(self):
        self.assertEqual(self.first["details"]["aliases"], ["司机", "ＡＢＣ"])
        self.entry("relationship", "决定帮助", {"source": "司机", "target": "乙", "changes": [
            reading(0, before="初次见面", after="相互协作")],
        }, [proof(self.late, 1)])
        self.entry("relationship", "初次见面", {"source": "ＡＢＣ", "target": "乘客", "changes": [
            reading(0, before="", after="初次见面")],
        }, [proof(self.early)])
        self.entry("relationship", "另一个方向", {"source": "乙", "target": "甲", "changes": [
            reading(0, before="", after="决定帮助")],
        }, [proof(self.late, 1)])
        forward, reverse = self.view()["relationships"]
        self.assertEqual(forward["source"]["id"], reverse["target"]["id"])
        self.assertEqual(forward["target"]["id"], reverse["source"]["id"])
        self.assertEqual([row["after"] for row in forward["timeline"]], ["初次见面", "相互协作"])
        self.assertEqual([row["evidence"][0]["chapter_order"] for row in forward["timeline"]], [1, 2])

    def test_ambiguous_names_are_not_joined_across_records(self):
        third = self.entry("character", "丙", {"aliases": ["司机"]})
        for index in range(2):
            self.entry("relationship", "身份待查", {"source": "司机", "target": "乙", "changes": [
                reading(index, before="", after="交流")],
            }, [proof(self.early), proof(self.late)])
        view = self.view()
        self.assertEqual({actor["id"] for actor in view["ambiguities"][0]["candidates"]},
                         {self.first["id"], third["id"]})
        self.assertEqual(len(view["relationships"]), 2)
        self.assertIsNone(view["relationships"][0]["source"]["id"])

    def test_knowledge_matrix_tracks_conflict_and_stale_evidence(self):
        for name, state, ref in [
            ("乘客", "unaware", proof(self.early, 1)),
            ("乙", "knows", proof(self.late)),
            ("乘客", "suspects", proof(self.late)),
        ]:
            self.entry("knowledge_gap", "目的地", {"secret": "车票通往旧城", "observations": [
                reading(0, person=name, state=state)]}, [ref])
        clue = self.view()["secrets"][0]
        self.assertEqual([row["state"] for row in clue["observations"]], ["unaware", "knows", "suspects"])
        self.assertEqual(clue["latest"][0]["state"], "conflict")
        self.assertEqual(set(clue["latest"][0]["states"]), {"knows", "suspects"})
        self.library.save_chapter(self.project, self.late["id"], "乙将车票扔掉。", self.late["revision"])
        clue = self.view()["secrets"][0]
        self.assertEqual(clue["latest"][0]["state"], "unaware")
        self.assertTrue(clue["observations"][1]["stale"])
        self.assertTrue(clue["observations"][2]["evidence"][0]["stale"])

    def test_invalid_inferences_indexes_and_schema_isolation(self):
        citation = proof(self.early)
        malformed = {"secret": "目的地", "observations": [
            {"person": "乙", "state": "unaware", "certainty": "inferred",
             "reason": "没有看到她提到。", "evidence_indexes": [0]},
        ]}
        with self.assertRaises(Problem):
            validate_details("knowledge_gap", malformed, [citation])
        malformed["observations"][0].update(certainty="explicit", evidence_indexes=[True])
        with self.assertRaises(Problem):
            validate_details("knowledge_gap", malformed, [citation])
        malformed["observations"][0]["evidence_indexes"] = [1]
        with self.assertRaises(Problem):
            validate_details("knowledge_gap", malformed, [citation])
        for kind in ("relationship", "knowledge_gap"):
            self.assertIn("details", finding_schema(kind)["properties"]["findings"]["items"]["required"])
        self.assertNotIn("details", finding_schema("event")["properties"]["findings"]["items"]["properties"])

    def test_remap_preserves_reference_after_reorder_and_rejects_removal(self):
        first, second = proof(self.early), proof(self.late)
        details = {"source": "甲", "target": "乙", "changes": [
            reading(0, before="", after="见面"),
        ]}
        remapped = remap_details("relationship", details, [first, second], [second, first])
        self.assertEqual(remapped["changes"][0]["evidence_indexes"], [1])
        self.assertEqual(details["changes"][0]["evidence_indexes"], [0])
        with self.assertRaises(Problem) as error:
            remap_details("relationship", details, [first, second], [second])
        self.assertEqual(error.exception.status, 409)
