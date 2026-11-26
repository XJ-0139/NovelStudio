import json
import tempfile
import time
import unittest
from pathlib import Path
from threading import Event
from unittest.mock import patch

from studio.batch import batch_scope, encoded_size, make_plan
from studio.server import Workspace
from studio.storage import Problem


class BatchAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.app = Workspace(self.root, sample=False)
        self.addCleanup(self.directory.cleanup)
        self.addCleanup(lambda: self.app.close())
        self.project = self.app.library.create("跨章分析")["id"]
        self.chapters = self.app.library.add_chapters(self.project, [
            {"title": title, "text": marker + "\n\n" + "原稿铺垫。" * 485}
            for title, marker in [("第一章", "掌心里的铜铃"), ("第二章", "铜铃打开暗门"), ("第三章", "行李箱失踪")]
        ])
        self.app.models.save({"provider": "compatible", "url": "http://127.0.0.1:1/v1", "model": "fixture"})
        self.settings = {
            "kind": "foreshadowing", "provider": "compatible", "mode": "batch", "batch_chars": 4000,
            "chapters": [item["id"] for item in reversed(self.chapters)],
        }
        plan = self.app.jobs.plan(self.project, self.settings)
        self.settings["revisions"] = plan["revisions"]
        self.assertEqual([batch["scope"][0]["id"] for batch in plan["batches"]],
                         [item["id"] for item in self.chapters])

    def wait(self, job_id, statuses, drained=False):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            job = self.app.jobs.get(self.project, job_id)
            if job["status"] in statuses and (not drained or job_id not in self.app.jobs.running):
                return job
            time.sleep(.015)
        self.fail(f"Task did not reach {statuses}")

    @staticmethod
    def finding(content, chapter_ids):
        chapter = content[0]
        index = chapter_ids.index(chapter["chapter_id"])
        paragraph = chapter["paragraphs"][0]
        return {
            "title": "铜铃的用途" if index < 2 else "失踪的行李箱",
            "description": "局部候选",
            "evidence": [{"chapter_id": chapter["chapter_id"], "paragraph_id": paragraph["paragraph_id"],
                          "quote": paragraph["text"], "phase": "payoff" if index == 1 else "setup"}],
        }

    def test_bounded_auto_plan_preserves_escaped_chapter_anchors(self):
        huge = '\\"线索。' * 15_000
        entry = self.app.library.add_chapters(self.project, [{"title": "长章", "text": huge}])[0]
        chapter = self.app.library.chapter(self.project, entry["id"])
        mode, length, batches = make_plan({entry["id"]: chapter}, "auto", 4000)
        self.assertEqual(mode, "batch")
        self.assertEqual(length, len(huge))
        self.assertGreater(len(batches), 10)
        self.assertTrue(all(encoded_size(batch) <= 4000 for batch in batches))
        scopes = [batch_scope(batch)[0] for batch in batches]
        self.assertEqual([scope["part"] for scope in scopes], list(range(1, len(scopes) + 1)))
        self.assertTrue(all(scope["parts"] == len(scopes) for scope in scopes))
        fragments = [entry for batch in batches for chapter_part in batch for entry in chapter_part["paragraphs"]]
        self.assertEqual({fragment["paragraph_id"] for fragment in fragments}, {chapter["paragraphs"][0]["id"]})
        self.assertTrue(all(fragment["text"] in huge for fragment in fragments))

    def test_cross_batch_merge_cites_both_sources_and_keeps_unmerged(self):
        chapter_ids = [entry["id"] for entry in self.chapters]
        scopes = []

        def answer(model, instructions, content, schema, cancelled):
            items = json.loads(content)
            if "source_ids" not in schema["properties"]["findings"]["items"]["properties"]:
                return {"findings": [self.finding(items, chapter_ids)]}
            scopes.extend(items)
            self.assertNotIn("原稿铺垫", content)
            matched = [item for item in items if item["title"] == "铜铃的用途"]
            return {"findings": [{"source_ids": [item["id"] for item in matched], "title": "铜铃与暗门",
                                  "description": "铜铃的实际用途直到第二章揭示。",
                                  "evidence": [item["evidence"][0] for item in matched]}]}

        with patch("studio.providers.Models.generate", side_effect=answer):
            job_id = self.app.jobs.start(self.project, self.settings)["id"]
            job = self.wait(job_id, {"succeeded", "failed"})
        self.assertEqual(job["status"], "succeeded", job["error"])
        self.assertEqual(len(scopes), 3)
        self.assertEqual(job["progress"], {"phase": "complete", "completed": 3, "failed": 0, "total": 3})
        findings = job["result"]["findings"]
        self.assertEqual({entry["title"] for entry in findings}, {"铜铃与暗门", "失踪的行李箱"})
        merged = next(entry for entry in findings if entry["title"] == "铜铃与暗门")
        self.assertEqual({ref["chapter_id"] for ref in merged["evidence"]}, set(chapter_ids[:2]))
        self.app.jobs.review(self.project, job_id, {"finding_id": merged["id"], "accept": True})
        self.assertEqual(self.app.jobs.list(self.project)[0]["pending_count"], 1)

    def test_retry_reuses_durable_batch_results_and_stays_stale_after_edit(self):
        chapter_ids = [entry["id"] for entry in self.chapters]
        sent = []

        def answer(model, instructions, content, schema, cancelled):
            items = json.loads(content)
            if "source_ids" in schema["properties"]["findings"]["items"]["properties"]:
                return {"findings": []}
            sent.append(items[0]["chapter_id"])
            if sent == chapter_ids[:2]:
                raise Problem("测试服务超时。", 502)
            return {"findings": [self.finding(items, chapter_ids)]}

        with patch("studio.providers.Models.generate", side_effect=answer):
            job_id = self.app.jobs.start(self.project, self.settings)["id"]
            failed = self.wait(job_id, {"failed"}, drained=True)
            self.assertEqual(failed["progress"]["completed"], 1)
            self.assertEqual(failed["progress"]["failed"], 1)
            self.assertTrue(failed["retryable"])
            self.app.close()
            self.app = Workspace(self.root, sample=False)
            self.app.jobs.retry(self.project, job_id, {})
            complete = self.wait(job_id, {"succeeded", "failed"})
        self.assertEqual(complete["status"], "succeeded", complete["error"])
        self.assertEqual(sent, [chapter_ids[0], chapter_ids[1], chapter_ids[1], chapter_ids[2]])
        chapter = self.app.library.chapter(self.project, chapter_ids[2])
        self.app.library.save_chapter(self.project, chapter_ids[2], "修改过的正文", chapter["revision"])
        self.assertTrue(self.app.jobs.get(self.project, job_id)["stale"])
        with self.assertRaises(Problem):
            self.app.jobs.review(self.project, job_id, {
                "finding_id": complete["result"]["findings"][0]["id"], "accept": True,
            })

    def test_relationship_reduction_preserves_directions_and_observation_citations(self):
        chapter_ids = [entry["id"] for entry in self.chapters]

        def answer(model, instructions, content, schema, cancelled):
            items = json.loads(content)
            if "source_ids" not in schema["properties"]["findings"]["items"]["properties"]:
                index = chapter_ids.index(items[0]["chapter_id"])
                candidate = self.finding(items, chapter_ids)
                candidate["details"] = {
                    "source": "阿澜" if index < 2 else "小沈",
                    "target": "小沈" if index < 2 else "阿澜",
                    "changes": [{"before": "", "after": ["提防对方", "主动托付", "开始信任"][index],
                                 "reason": "两人的行动提供了直接依据。",
                                 "certainty": "explicit", "evidence_indexes": [0]}],
                }
                return {"findings": [candidate]}
            direct = [item for item in items if item["details"]["source"] == "阿澜"]
            merged = {
                "title": "从提防到托付", "description": "顺序变化。",
                "evidence": [item["evidence"][0] for item in direct],
                "details": {"source": "阿澜", "target": "小沈", "changes": [
                    {"before": "提防对方", "after": "主动托付", "certainty": "explicit",
                     "reason": "两处对照显示了变化。", "evidence_indexes": [0, 1]},
                ]},
            }
            invalid = dict(merged, source_ids=[item["id"] for item in items],
                           evidence=[item["evidence"][0] for item in items])
            return {"findings": [invalid, dict(merged, source_ids=[item["id"] for item in direct])]}

        with patch("studio.providers.Models.generate", side_effect=answer):
            job_id = self.app.jobs.start(self.project, dict(self.settings, kind="relationship"))["id"]
            job = self.wait(job_id, {"succeeded", "failed"})
        self.assertEqual(job["status"], "succeeded", job["error"])
        candidates = job["result"]["findings"]
        self.assertEqual({entry["details"]["source"] for entry in candidates}, {"阿澜", "小沈"})
        direct = next(entry for entry in candidates if entry["details"]["source"] == "阿澜")
        self.assertEqual(len(direct["details"]["changes"]), 3)
        for movement in direct["details"]["changes"]:
            self.assertTrue(all(index < len(direct["evidence"]) for index in movement["evidence_indexes"]))
        accepted = self.app.jobs.review(self.project, job_id, {"finding_id": direct["id"], "accept": True})
        self.assertEqual(accepted["details"], direct["details"])

    def test_cancel_preserves_completed_batches_and_waits_for_active_request(self):
        chapter_ids = [entry["id"] for entry in self.chapters]
        request_active, release_request = Event(), Event()

        def answer(model, instructions, content, schema, cancelled):
            items = json.loads(content)
            if items[0]["chapter_id"] == chapter_ids[1]:
                request_active.set()
                release_request.wait(timeout=5)
            return {"findings": [self.finding(items, chapter_ids)]}

        with patch("studio.providers.Models.generate", side_effect=answer):
            job_id = self.app.jobs.start(self.project, self.settings)["id"]
            try:
                self.assertTrue(request_active.wait(5))
                cancelled = self.app.jobs.cancel(self.project, job_id)
                self.assertEqual(cancelled["status"], "cancelled")
                self.assertEqual(cancelled["progress"]["completed"], 1)
                self.assertFalse(cancelled["retryable"])
                self.assertEqual([batch["status"] for batch in cancelled["batches"]],
                                 ["succeeded", "cancelled", "queued"])
                with self.assertRaises(Problem):
                    self.app.jobs.retry(self.project, job_id, {})
            finally:
                release_request.set()
            job = self.wait(job_id, {"cancelled"}, drained=True)
            self.assertTrue(job["retryable"])
