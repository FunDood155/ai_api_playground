"""Focused checks for Vercel static output preparation."""
import json
from pathlib import Path
import tempfile
import unittest

from scripts.prepare_vercel import sync_static


ROOT = Path(__file__).resolve().parents[1]


class VercelStaticPreparationTests(unittest.TestCase):
    def test_static_copy_preserves_nested_paths_and_replaces_stale_output(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "static"
            destination = root / "public" / "static"
            (source / "css").mkdir(parents=True)
            (source / "css" / "app.css").write_text("body { color: white; }", encoding="utf-8")
            (source / "js").mkdir()
            (source / "js" / "app.js").write_text("window.tarvx = true;", encoding="utf-8")
            destination.mkdir(parents=True)
            (destination / "stale.js").write_text("stale", encoding="utf-8")

            count = sync_static(source, destination)

            self.assertEqual(count, 2)
            self.assertEqual((destination / "css" / "app.css").read_text(encoding="utf-8"),
                             "body { color: white; }")
            self.assertTrue((destination / "js" / "app.js").is_file())
            self.assertFalse((destination / "stale.js").exists())

    def test_missing_source_fails_instead_of_publishing_empty_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaises(FileNotFoundError):
                sync_static(Path(temporary) / "missing", Path(temporary) / "public" / "static")

    def test_vercel_configuration_uses_singapore_and_supported_function_timeout(self):
        config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
        self.assertEqual(config["regions"], ["sin1"])
        self.assertEqual(config["functions"]["app.py"]["maxDuration"], 300)
        self.assertEqual(config["buildCommand"], "python scripts/prepare_vercel.py")
        self.assertEqual(config["outputDirectory"], "public")

    def test_environment_template_contains_names_only_and_safe_feature_defaults(self):
        example = (ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertIn("FLASK_SECRET_KEY=replace-with-a-long-random-secret", example)
        self.assertIn("TARVX_WORKSPACES_ENABLED=0", example)
        self.assertIn("TARVX_PROJECT_DELETE_ENABLED=0", example)
        self.assertIn("TARVX_API_KEYS_ACTIVATED=0", example)
        self.assertNotIn("sb_secret_", example)


if __name__ == "__main__":
    unittest.main()
