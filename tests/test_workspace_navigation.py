import tempfile
import unittest
from pathlib import Path

from studio.importing import preview, read_text
from studio.storage import Library


class WorkspaceNavigationTests(unittest.TestCase):
    def test_import_keeps_chapter_order_and_original_text(self):
        text = "# 第一卷 黎明\n\n# 第一章 信\n\n收到了一封信。\n\n" \
               "```\n## 第九章 示例标题\n```\n\n" \
               "# 第二卷 暮色\n\n# 第二章 门\n\n门已经打开。\n"
        records = preview([{"name": "小说.md", "text": text}])
        self.assertEqual([record["title"] for record in records], ["第一章 信", "第二章 门"])
        self.assertEqual([record["volume_title"] for record in records], ["第一卷 黎明", "第二卷 暮色"])
        self.assertEqual("".join(record["text"] for record in records), text)
        self.assertEqual(len(preview([{"name": "小说.md", "text": text}], split=False)), 1)

    def test_gb18030_import_and_fulltext_navigation(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "文稿.txt"
            path.write_bytes("第一章 雨\r\n\r\n甲走进雨中。\r\n\r\n第二章 雾\r\n\r\n雾漫过窗台。".encode("gb18030"))
            records = preview([{"name": path.name, "text": read_text(path)}])
            library = Library(Path(folder) / "store")
            project = library.create("导入测试")
            chapters = library.add_chapters(project["id"], records)
            found = library.search(project["id"], "窗台", "manuscript")["results"][0]
            self.assertEqual(found["id"], chapters[1]["id"])
            paragraph = library.chapter(project["id"], found["id"])["paragraphs"][-1]
            self.assertEqual(found["paragraph_id"], paragraph["id"])
            self.assertEqual(found["quote"], "窗台")

    def test_move_chapter_keeps_anchors_and_narrative_order(self):
        with tempfile.TemporaryDirectory() as folder:
            library = Library(Path(folder))
            project = library.create("卷测试")
            first, second = library.add_chapters(project["id"], [
                {"title": "章一", "text": "证据"}, {"title": "章二", "text": "后文"},
            ])
            before = library.chapter(project["id"], first["id"])
            volume = library.add_volume(project["id"], "后卷")
            library.organize_chapter(project["id"], first["id"], {"volume_id": volume["id"], "position": 1})
            chapter = library.chapter(project["id"], first["id"])
            self.assertEqual(chapter["paragraphs"], before["paragraphs"])
            self.assertEqual(chapter["volume_id"], volume["id"])
            self.assertEqual(library.details(project["id"])["chapters"][0]["id"], second["id"])
            library.update_volume(project["id"], volume["id"], "前卷", 1)
            self.assertEqual(library.details(project["id"])["chapters"][0]["id"], first["id"])
