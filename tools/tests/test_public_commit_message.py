"""Exercise the actual message generator embedded in the publication workflow."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
REVISION = "a" * 40


def workflow_generator():
    lines = (ROOT / ".gitea/workflows/public-source-sync.yml").read_text(encoding="utf-8").splitlines()
    start = next(i for i, line in enumerate(lines) if "<<'PUBLIC_MESSAGE_PY'" in line) + 1
    end = next(i for i in range(start, len(lines)) if lines[i].strip() == "PUBLIC_MESSAGE_PY")
    namespace = {"__name__": "public_message_fixture"}
    exec(compile("\n".join(line[10:] for line in lines[start:end]), "public-message-workflow", "exec"), namespace)
    return namespace


class PublicCommitMessageTests(unittest.TestCase):
    def setUp(self):
        self.namespace = workflow_generator()

    def generate_diff(self, payload):
        with patch.dict(self.namespace, {"git": lambda *args: payload}):
            return self.namespace["generate"]("fixture", "ITWorx-Pulse", REVISION)

    def test_added_updated_removed_and_provenance(self):
        message = self.generate_diff(b"A\0package.json\0M\0README.md\0D\0old.md\0M\0PUBLIC_SOURCE_MANIFEST.json\0")
        self.assertIn("3 files changed.", message)
        self.assertIn('- Added: "package.json"', message)
        self.assertIn('- Updated: "README.md"', message)
        self.assertIn('- Removed: "old.md"', message)
        self.assertTrue(message.endswith(f"Publish curated ITWorx-Pulse source from {REVISION}\n"))

    def test_metadata_only_is_not_an_application_change(self):
        message = self.generate_diff(b"M\0PUBLIC_SOURCE_EXPORT.md\0")
        self.assertIn("refresh source provenance (no application changes)", message)
        self.assertIn("0 files changed.", message)

    def test_area_and_file_lists_are_bounded(self):
        payload = b"".join(f"A\0area{i:03}/source/file.txt\0".encode() for i in range(105))
        message = self.generate_diff(payload)
        areas = message.split("Affected areas:\n")[1].split("\n\nChanged files:")[0]
        self.assertEqual(10, areas.count(": 1 file"))
        self.assertIn("95 additional areas", areas)
        self.assertEqual(100, message.count("- Added:"))
        self.assertIn("5 additional files", message)
        self.assertIn("105 files changed.", message)

    def test_filenames_cannot_inject_lines(self):
        message = self.generate_diff(b"A\0unsafe\nname\x01-\xff.txt\0")
        self.assertIn('"unsafe\\nname\\u0001-\\udcff.txt"', message)
        self.assertNotIn("unsafe\nname", message)

    def test_invalid_identity_and_revision_are_rejected(self):
        for name, revision in (("bad\nname", REVISION), ("ITWorx-Pulse", "invalid")):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.namespace["generate"]("fixture", name, revision)

    def test_malformed_and_unsupported_diff_are_rejected(self):
        for payload in (b"A\0", b"R100\0old\0new\0", b"X\0file.txt\0"):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                self.generate_diff(payload)

    def test_real_staged_diff_does_not_copy_private_history(self):
        with tempfile.TemporaryDirectory(prefix="pulse-public-message-") as directory:
            root = Path(directory)

            def git(*args):
                subprocess.run(["git", "-C", directory, *args], check=True, capture_output=True)

            git("init")
            (root / "README.md").write_text("previous public content", encoding="utf-8")
            git("add", ".")
            git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "PRIVATE_SUBJECT_MUST_NOT_LEAK")
            (root / "README.md").write_text("updated public content", encoding="utf-8")
            git("add", ".")
            message = self.namespace["generate"](directory, "ITWorx-Pulse", REVISION)
            self.assertIn('- Updated: "README.md"', message)
            self.assertNotIn("PRIVATE_SUBJECT", message)


if __name__ == "__main__":
    unittest.main()
