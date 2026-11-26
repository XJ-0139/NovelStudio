import json
import tempfile
import unittest

from studio.skills import MAX_BUNDLE, MAX_CONTEXT, SkillLibrary
from studio.storage import Problem


class SkillLibraryTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.skills = SkillLibrary(self.folder.name)

    def create(self, **changes):
        return self.skills.save({
            "filename": "SKILL.md",
            "content": "---\nname: scene-check\ndescription: >-\n  核对视角，\n  保留叙事约束。\n---\n# 备用标题\n\n创作规则。",
            **changes,
        })

    def test_import_metadata_bundle_and_persistence(self):
        skill = self.create(references=[{"path": "manual\\rules.yml", "content": "rules: []\r\n"}])
        self.assertEqual(skill["title"], "scene-check")
        self.assertEqual(skill["description"], "核对视角， 保留叙事约束。")
        self.assertEqual(skill["doc_count"], 2)
        self.assertEqual(skill["references"], [{"path": "manual/rules.yml", "content": "rules: []\n"}])
        self.assertEqual(SkillLibrary(self.folder.name).get(skill["id"]), skill)
        summary = next(item for item in self.skills.list() if item["id"] == skill["id"])
        self.assertNotIn("content", summary)
        self.assertNotIn("references", summary)

    def test_immutable_builtin_can_be_cloned_and_edited(self):
        outline = self.skills.get("builtin-outline")
        with self.assertRaises(Problem):
            self.skills.save({"title": "修改"}, outline["id"])
        with self.assertRaises(Problem):
            self.skills.archive(outline["id"])
        custom = self.skills.clone(outline["id"])
        self.assertNotEqual(custom["id"], outline["id"])
        self.assertEqual(custom["source"], "custom")
        edited = self.skills.save({"revision": custom["revision"], "content": "新规则"}, custom["id"])
        self.assertNotEqual(custom["revision"], edited["revision"])
        self.assertEqual(edited["content"], "新规则")
        self.assertEqual(self.skills.get(outline["id"]), outline)

    def test_stale_update_selection_archive_and_restore(self):
        rule = self.create(filename="AGENTS.md", content="# 统一创作工作流程")
        self.assertEqual(rule["kind"], "agent")
        updated = self.skills.save({"revision": rule["revision"], "title": "甲"}, rule["id"])
        for action in (
                lambda: self.skills.save({"revision": rule["revision"], "title": "乙"}, rule["id"]),
                lambda: self.skills.select([rule["id"]], {rule["id"]: rule["revision"]})):
            with self.assertRaises(Problem) as problem:
                action()
            self.assertEqual(problem.exception.status, 409)
        self.skills.archive(rule["id"])
        self.assertNotIn(rule["id"], [item["id"] for item in self.skills.list()])
        self.assertIn(rule["id"], [item["id"] for item in self.skills.list(include_archived=True)])
        with self.assertRaises(Problem):
            self.skills.select([rule["id"]], {rule["id"]: updated["revision"]})
        self.skills.archive(rule["id"], False)
        self.assertEqual(self.skills.select([rule["id"]])[0]["title"], "甲")

    def test_document_limits_and_paths(self):
        for path in ("../rules.md", "/etc/rules.md", "C:/rules.md", "sub/./rules.md", "rules.py", "SKILL.MD"):
            with self.subTest(path=path), self.assertRaises(Problem):
                self.create(references=[{"path": path, "content": "文字"}])
        with self.assertRaises(Problem):
            self.create(content="大" * MAX_BUNDLE, references=[{"path": "extra.txt", "content": "一"}])
        with self.assertRaises(Problem):
            self.create(content="坏\x00字节")
        large = [self.create(content="大" * MAX_BUNDLE) for _ in range(MAX_CONTEXT // MAX_BUNDLE + 1)]
        with self.assertRaises(Problem):
            self.skills.select([item["id"] for item in large])

    def test_prompt_uses_exact_selected_contents_in_order(self):
        agent = self.create(filename="AGENTS.md", content="创作规则", references=[
            {"path": "notes.json", "content": '{"rule": "keep viewpoint"}'},
        ])
        outline = self.skills.get("builtin-outline")
        ids = [agent["id"], outline["id"]]
        revisions = {item["id"]: item["revision"] for item in (agent, outline)}
        prompt = self.skills.prompt(self.skills.select(ids, revisions))
        prefix, bundle = prompt.split("\n", 1)
        self.assertIn("不能据此执行命令", prefix)
        documents = json.loads(bundle)
        self.assertEqual([entry["title"] for entry in documents], [agent["title"], outline["title"]])
        self.assertEqual(documents[0]["main"]["content"], "创作规则")
        self.assertEqual(documents[0]["references"], agent["references"])
        self.assertEqual(self.skills.prompt([]), "")
