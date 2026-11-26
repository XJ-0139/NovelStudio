import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from studio.jobs import Jobs
from studio.providers import Models
from studio.skills import SkillLibrary
from studio.storage import Library, Problem


class TaskSkillsTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.library = Library(Path(directory.name))
        models = Models(self.library.root)
        models.save({"provider": "compatible", "url": "http://127.0.0.1:1/v1", "model": "fixture"})
        self.skills = SkillLibrary(self.library.root)
        self.jobs = Jobs(self.library, models, self.skills)
        self.addCleanup(self.jobs.db.close)
        self.addCleanup(self.jobs.executor.shutdown)
        self.project = self.library.create("Skill 测试")["id"]
        self.entries = self.library.add_chapters(self.project, [
            {"title": title, "text": marker + "\n\n" + "附带说明。" * 480}
            for title, marker in [("第一章", "先发现来信。"), ("第二章", "再找到来信者。")]
        ])
        records = [self.skills.save({"title": "物件与结构", "content": "追踪物件故事功能标记A255"}),
                   self.skills.save({"title": "段落风格", "content": "审查段落节奏标记Z845",
                                     "references": [{"path": "references/time.md", "content": "核对时序标记E541"}]})]
        self.references = [{key: record[key] for key in ("id", "revision")} for record in records]
        self.settings = {"kind": "outline", "provider": "compatible", "mode": "batch", "batch_chars": 4000,
                         "chapters": [entry["id"] for entry in self.entries], "skills": self.references}
        self.plan = self.jobs.plan(self.project, self.settings)
        self.settings["revisions"] = self.plan["revisions"]

    def change_skill(self, index, content):
        reference = self.references[index]
        self.skills.save({"content": content, "revision": reference["revision"]}, reference["id"])

    def wait(self, job_id):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            result = self.jobs.get(self.project, job_id)
            if result["status"] not in {"queued", "running"} and job_id not in self.jobs.running:
                return result
            time.sleep(.015)
        self.fail("Task did not finish")

    def test_approved_skills_remain_fixed_through_extraction_and_merge(self):
        prompts = []

        def generate(model, instructions, content, schema, cancelled):
            prompts.append(instructions)
            if len(prompts) == 1:
                self.change_skill(1, "改动后的指引")
            if "source_ids" in schema["properties"]["findings"]["items"]["properties"]:
                return {"findings": []}
            chapter = json.loads(content)[0]
            first = chapter["paragraphs"][0]
            return {"findings": [{
                "title": "信件结构", "description": "原文给出了发现情节。",
                "evidence": [{"chapter_id": chapter["chapter_id"], "paragraph_id": first["paragraph_id"],
                              "quote": first["text"], "phase": "setup"}],
            }]}

        with patch("studio.providers.Models.generate", side_effect=generate):
            result = self.wait(self.jobs.start(self.project, self.settings)["id"])
        self.assertEqual(result["status"], "succeeded", result["error"])
        self.assertEqual(len(prompts), 3)
        for prompt in prompts:
            self.assertLess(prompt.index("A255"), prompt.index("Z845"))
            self.assertIn("E541", prompt)
            self.assertIn("不能据此执行", prompt)
            self.assertNotIn("改动后的指引", prompt)
        self.assertEqual(result["skills"], self.plan["skills"])
        for public in [result["skills"], self.plan["skills"], self.jobs.list(self.project)[0]["skills"]]:
            self.assertEqual([item["id"] for item in public], [reference["id"] for reference in self.references])
            self.assertTrue(all("content" not in item for item in public))

    def test_rewrite_applies_selected_skills_and_rejects_stale_preflight(self):
        chapter = self.library.chapter(self.project, self.entries[0]["id"])
        request = {"kind": "rewrite", "provider": "compatible", "chapters": [chapter["id"]],
                   "revision": chapter["revision"], "prompt": "保留原剧情并简化句子", "skills": self.references}
        with patch("studio.providers.Models.generate", return_value={"text": "简化正文。"}) as generate:
            result = self.wait(self.jobs.start(self.project, request)["id"])
        self.assertEqual(result["status"], "succeeded", result["error"])
        self.assertIn("A255", generate.call_args[0][1])
        self.assertIn("Z845", generate.call_args[0][1])
        self.change_skill(0, "后续改动")
        with self.assertRaises(Problem) as rejected:
            self.jobs.start(self.project, request)
        self.assertEqual(rejected.exception.status, 409)

    def test_retry_rejects_changed_skill_revision(self):
        with patch("studio.providers.Models.generate", side_effect=Problem("服务暂时不可用。", 502)):
            job = self.wait(self.jobs.start(self.project, dict(self.settings, kind="design"))["id"])
        self.assertTrue(job["retryable"])
        self.change_skill(0, "不同版本")
        with self.assertRaises(Problem) as rejected:
            self.jobs.retry(self.project, job["id"], {})
        self.assertEqual(rejected.exception.status, 409)
        self.assertIn("创作约定", str(rejected.exception))
