import io
import json
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from studio.jobs import compare
from studio.server import Workspace
from studio.storage import Problem


class Workflows(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.app = Workspace(Path(self.folder.name), sample=False)
        self.store = self.app.library
        self.jobs = self.app.jobs
        self.project = self.store.create("测试小说")["id"]
        first, second = self.store.add_chapters(self.project, [
            {"title": "来信", "text": "\ufeff潮退了。\r\n\r\n🕯️ 她收到一封信。\r\n"},
            {"title": "回声", "text": "来信上的红印是门锁的标记。", "volume_title": "下卷"},
        ])
        self.first = self.store.chapter(self.project, first["id"])
        self.second = self.store.chapter(self.project, second["id"])
        self.app.models.save({"provider": "compatible", "url": "https://example.invalid/v1", "model": "test"})

    def tearDown(self):
        self.app.close()
        self.folder.cleanup()

    def wait(self, job):
        for _ in range(120):
            result = self.jobs.get(self.project, job["id"])
            if result["status"] not in {"queued", "running"}:
                return result
            time.sleep(.025)
        self.fail("Task did not finish")

    def rewrite_data(self):
        return {"kind": "rewrite", "chapters": [self.first["id"]], "provider": "compatible",
                "consent": True, "revision": self.first["revision"], "prompt": "把信改为明信片",
                "start": self.first["text"].index("她"), "end": len(self.first["text"]) - 1}

    def analysis_data(self):
        chapters = [self.first, self.second]
        return {"kind": "foreshadowing", "chapters": [item["id"] for item in chapters],
                "revisions": {item["id"]: item["revision"] for item in chapters},
                "provider": "compatible", "consent": True}

    def result_data(self):
        return {"findings": [{"title": "来信与标记", "description": "来信的标记在下一章获得解释。",
                             "evidence": [
                                 {"chapter_id": self.first["id"], "paragraph_id": self.first["paragraphs"][1]["id"],
                                  "quote": "收到一封信", "phase": "setup"},
                                 {"chapter_id": self.second["id"], "paragraph_id": self.second["paragraphs"][0]["id"],
                                  "quote": "门锁的标记", "phase": "payoff"},
                             ]}]}

    def test_rewrite_selected_text_and_restore(self):
        data = self.rewrite_data()
        with patch("studio.providers.call", return_value={"choices": [{"message": {
            "content": json.dumps({"text": "她收到一张明信片。"})}}]}) as call:
            job = self.wait(self.jobs.start(self.project, data))
        self.assertEqual(job["status"], "succeeded")
        prompt = json.loads(call.call_args[0][2]["messages"][1]["content"])
        self.assertEqual(prompt["正文片段"], "她收到一封信。")
        self.assertEqual(self.store.chapter(self.project, self.first["id"])["text"], self.first["text"])
        applied = self.jobs.review(self.project, job["id"], {"accept": True})
        self.assertEqual(applied["text"], "潮退了。\n\n🕯️ 她收到一张明信片。\n")
        history = self.store.versions(self.project, self.first["id"])
        old = self.store.version(self.project, self.first["id"], history[0]["id"])
        restored = self.store.save_chapter(self.project, self.first["id"], old, applied["revision"], source="restore")
        self.assertEqual(restored["text"], self.first["text"])
        self.assertEqual(restored["paragraphs"][0]["id"], self.first["paragraphs"][0]["id"])
        self.assertEqual(restored["paragraphs"][1]["id"], self.first["paragraphs"][1]["id"])

    def test_stale_rewrite_is_rejected(self):
        with patch("studio.providers.Models.generate", return_value={"text": "建议。"}):
            job = self.wait(self.jobs.start(self.project, self.rewrite_data()))
        edit = self.store.save_chapter(self.project, self.first["id"], "新稿。", self.first["revision"])
        with self.assertRaises(Problem) as raised:
            self.jobs.review(self.project, job["id"], {"accept": True})
        self.assertEqual(raised.exception.status, 409)
        self.assertEqual(self.store.chapter(self.project, self.first["id"])["revision"], edit["revision"])

    def test_paragraph_rewrite_can_refine_and_adopt_hand_edited_draft(self):
        paragraph = self.first["paragraphs"][1]
        request = dict(self.rewrite_data(), paragraph_ids=[paragraph["id"]])
        with patch("studio.providers.Models.generate", side_effect=[{"text": "第一轮。"}, {"text": "第二轮。"}]) as generate:
            initial = self.wait(self.jobs.start(self.project, request))
            self.assertEqual(initial["status"], "succeeded", initial["error"])
            followup = self.wait(self.jobs.start(self.project, dict(
                request, basis_job_id=initial["id"], draft="作者修订的第一轮。", prompt="让结尾更自然。",
            )))
        self.assertEqual(followup["status"], "succeeded", followup["error"])
        first, second = [json.loads(call[0][2])["正文片段"] for call in generate.call_args_list]
        self.assertEqual(first, paragraph["text"])
        self.assertEqual(second, "作者修订的第一轮。")
        self.assertEqual(initial["result"]["scope"], followup["result"]["scope"])
        self.assertEqual(followup["result"]["text"], "潮退了。\n\n第二轮。\n")
        self.assertEqual(self.store.chapter(self.project, self.first["id"])["text"], self.first["text"])

        applied = self.jobs.review(self.project, followup["id"], {"accept": True, "draft": "作者最终修订。"})
        self.assertEqual(applied["text"], "潮退了。\n\n作者最终修订。\n")
        saved_result = self.jobs.get(self.project, followup["id"])["result"]
        self.assertEqual(saved_result["text"], applied["text"])
        self.assertEqual(saved_result["diff"], compare(self.first["text"], applied["text"]))
        with self.assertRaises(Problem):
            self.jobs.start(self.project, dict(request, basis_job_id=initial["id"], draft="旧改稿"))

    def test_reversed_paragraph_ids_are_rejected(self):
        identifiers = [item["id"] for item in reversed(self.first["paragraphs"])]
        with self.assertRaises(Problem) as rejected:
            self.jobs.start(self.project, dict(self.rewrite_data(), paragraph_ids=identifiers))
        self.assertEqual(rejected.exception.status, 409)

    def test_catalog_uses_current_endpoint_without_saving_settings(self):
        def catalog(url, key, timeout):
            if url.endswith("/api/tags"):
                return {"models": [{"model": "gemma4:e2b"}, {"name": "local:latest"}]}
            return {"data": [{"id": "writing-large", "display_name": "Writing Large"},
                             {"id": "writing-large"}, {"object": "model"}]}

        with patch("studio.providers.call", side_effect=catalog) as call:
            found = self.app.route("POST", ["settings", "models"], {
                "provider": "compatible", "url": "http://127.0.0.1:1234/v1/",
            })
            self.assertEqual(call.call_args[0][0], "http://127.0.0.1:1234/v1/models")
            ollama = self.app.route("POST", ["settings", "models"], {"provider": "ollama"})
        self.assertEqual(found["models"], [{"id": "writing-large", "label": "Writing Large"}])
        self.assertEqual([item["id"] for item in ollama["models"]], ["gemma4:e2b", "local:latest"])
        self.assertEqual(self.app.models.select("compatible")["url"], "https://example.invalid/v1")

    def test_foreshadowing_review_and_stale_result(self):
        with patch("studio.providers.Models.generate", return_value=self.result_data()):
            job = self.wait(self.jobs.start(self.project, self.analysis_data()))
        finding = job["result"]["findings"][0]
        self.assertEqual(self.store.knowledge(self.project), [])
        confirmed = self.jobs.review(self.project, job["id"], {
            "accept": True, "finding_id": finding["id"], "title": "作者确认的名称",
        })
        self.assertEqual(confirmed["title"], "作者确认的名称")
        self.assertEqual(confirmed["status"], "open")
        self.assertEqual(len(confirmed["evidence"]), 2)
        self.store.save_chapter(self.project, self.second["id"], "新段落。", self.second["revision"])
        self.assertTrue(self.jobs.get(self.project, job["id"])["stale"])
        with self.assertRaises(Problem) as raised:
            self.jobs.start(self.project, self.analysis_data())
        self.assertEqual(raised.exception.status, 409)

    def test_unverifiable_evidence_fails_analysis(self):
        response = self.result_data()
        response["findings"][0]["evidence"][1]["quote"] = "正文中没有这个词"
        with patch("studio.providers.Models.generate", return_value=response):
            job = self.wait(self.jobs.start(self.project, self.analysis_data()))
        self.assertEqual(job["status"], "failed")
        self.assertEqual(self.store.knowledge(self.project), [])

    def test_portable_export_and_diff(self):
        rows = compare(self.first["text"], self.second["text"])["rows"]
        self.assertEqual("".join(text for kind, text in rows if kind <= 0), self.first["text"])
        self.assertEqual("".join(text for kind, text in rows if kind >= 0), self.second["text"])
        with zipfile.ZipFile(io.BytesIO(self.app.export(self.project))) as archive:
            self.assertIn("project.json", archive.namelist())
            file = f"manuscript/{self.first['volume_id']}/{self.first['id']}.md"
            self.assertEqual(archive.read(file).decode("utf-8"), self.first["text"])

    def test_cloud_model_requires_explicit_consent(self):
        with self.assertRaises(Problem):
            self.jobs.start(self.project, dict(self.rewrite_data(), consent=False))
        self.assertEqual(self.jobs.list(self.project), [])

    def test_model_change_after_confirmation_is_rejected(self):
        request = dict(self.rewrite_data(), provider_selection={"model": "test", "url": "https://old.example.invalid/v1"})
        with self.assertRaises(Problem) as raised:
            self.jobs.start(self.project, request)
        self.assertEqual(raised.exception.status, 409)
        self.assertEqual(self.jobs.list(self.project), [])

    def test_reviewed_information_gap_reaches_character_view(self):
        response = self.result_data()
        response["findings"][0]["details"] = {
            "secret": "信上的红印能辨认门锁",
            "observations": [
                {"person": "甲", "state": "unknown", "reason": "只出现来信，信息尚待核实。",
                 "certainty": "explicit", "evidence_indexes": [0]},
                {"person": "甲", "state": "knows", "reason": "确认了标记的用途。",
                 "certainty": "explicit", "evidence_indexes": [1]},
            ],
        }
        with patch("studio.providers.Models.generate", return_value=response):
            job = self.wait(self.jobs.start(self.project, dict(self.analysis_data(), kind="knowledge_gap")))
        self.assertEqual(job["status"], "succeeded", job["error"])
        entry = job["result"]["findings"][0]
        self.jobs.review(self.project, job["id"], {"accept": True, "finding_id": entry["id"]})
        view = self.app.route("GET", ["projects", self.project, "relations"], {})
        self.assertEqual(view["secrets"][0]["latest"][0]["state"], "knows")
        observations = view["secrets"][0]["observations"]
        self.assertEqual([item["state"] for item in observations], ["unknown", "knows"])
