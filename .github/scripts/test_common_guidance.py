"""The copied ai-native guidance and every link to it name one reviewed commit."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENTS = ["AGENTS.md", "README.md", *sorted(str(path.relative_to(ROOT)) for path in (ROOT / "docs").glob("*.md"))]


class CommonGuidance(unittest.TestCase):
    def test_links_use_the_commit_of_the_copied_block(self):
        agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
        markers = re.findall(r"<!-- ai-native:begin ([0-9a-f]{40}) -->", agents)
        self.assertEqual(len(markers), 1)
        self.assertEqual(agents.count("<!-- ai-native:end -->"), 1)
        linked = set()
        for name in DOCUMENTS:
            text = (ROOT / name).read_text(encoding="utf-8")
            linked.update(re.findall(r"github\.com/han41858/ai-native/blob/([^/)\s]+)/", text))
        self.assertEqual(linked, {markers[0]})
        # The record of the reviewed guidance names the same commit.
        record = (ROOT / "docs/development.md").read_text(encoding="utf-8")
        self.assertIn(f"| 검토한 ai-native 커밋 | `{markers[0]}`", re.sub(r" +", " ", record))


if __name__ == "__main__":
    unittest.main()
