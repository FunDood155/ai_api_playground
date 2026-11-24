"""Offline PDF export smoke tests. Requires only dependencies in requirements.txt.

Run: python -m unittest discover -s tests -v
"""
import unittest

from backend.pdf_export import create_conversation_pdf


class ModelBadgePDFTests(unittest.TestCase):
    def test_pdf_renders_model_badge_and_backup_label(self):
        messages = [
            {
                "role": "user",
                "content": "Describe Python decorators.",
                "created_at": "2026-10-19T18:00:00Z",
                "status": "completed",
            },
            {
                "role": "ai",
                "content": "Decorators wrap functions.\n\n```python\n@decorator\ndef hello():\n    pass\n```",
                "created_at": "2026-10-19T18:00:01Z",
                "ai_model_id": "gemini-3.5-flash-lite",
                "ai_preferred_model_id": "gemini-3.8-flash",
            },
        ]
        pdf = create_conversation_pdf(
            "Model fallback test",
            messages,
            model_labels={"gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite"},
        )
        self.assertTrue(pdf.getvalue().startswith(b"%PDF"))
        self.assertGreater(len(pdf.getvalue()), 1000)

    def test_pdf_handles_legacy_unattributed_messages(self):
        messages = [
            {
                "role": "user",
                "content": "Hello!",
                "created_at": "2026-10-01T10:00:00Z",
            },
            {
                "role": "ai",
                "content": "Hello!",
                "created_at": "2026-10-01T10:00:01Z",
                "ai_model_id": None,
            },
        ]
        pdf = create_conversation_pdf("Legacy messages", messages)
        self.assertTrue(pdf.getvalue().startswith(b"%PDF"))
        self.assertGreater(len(pdf.getvalue()), 1000)


if __name__ == "__main__":
    unittest.main()
