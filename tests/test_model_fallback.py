"""Run with: python -m unittest discover -s tests -v

These tests never contact Gemini or Supabase and never use API keys.
"""
import unittest
from types import SimpleNamespace

from backend.model_fallback import (
    DEFAULT_GEMINI_MODEL, AUTO_BACKUP_ORDER, model_provider,
    MAX_MODEL_ATTEMPTS,
    ModelAttemptsFailed,
    normalize_backup_models,
    resolve_model_attempts,
    run_model_fallback,
    safe_usage_metadata,
    friendly_model_error,
)


class FakeApiError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__("Synthetic error for test")


class ModelFallbackTests(unittest.TestCase):
    def test_automatic_order_contains_no_duplicates(self):
        for primary in (
            "gemini-3.6-flash",
            "gemini-3.8-flash",
            "gemini-3.5-flash-lite",
        ):
            attempts = resolve_model_attempts(primary)
            self.assertEqual(attempts, [primary, *AUTO_BACKUP_ORDER[:2]])
            self.assertTrue(all(model_provider(mid) != 'gemini' for mid in attempts[1:]))
            self.assertEqual(len(attempts), MAX_MODEL_ATTEMPTS)
            self.assertEqual(len(set(attempts)), len(attempts))

    def test_custom_order_is_respected(self):
        order = resolve_model_attempts(
            "gemini-3.6-flash", "custom",
            ["gemini-3.8-flash", "gemini-3.5-flash-lite"]
        )
        self.assertEqual(order, [
            "gemini-3.6-flash",
            "gemini-3.8-flash",
            "gemini-3.5-flash-lite",
        ])

    def test_promoted_backup_is_used_once(self):
        self.assertEqual(resolve_model_attempts("gemini-3.8-flash", "custom",
            ["gemini-3.8-flash", "gemini-3.5-flash-lite"]),
            ["gemini-3.8-flash", "gemini-3.5-flash-lite"])

    def test_off_means_no_fallback(self):
        self.assertEqual(
            resolve_model_attempts(DEFAULT_GEMINI_MODEL, "off"),
            [DEFAULT_GEMINI_MODEL]
        )

    def test_invalid_preferred_model_rejected(self):
        with self.assertRaises(ValueError):
            resolve_model_attempts("fake-model")

    def test_invalid_mode_rejected(self):
        with self.assertRaises(ValueError):
            resolve_model_attempts(DEFAULT_GEMINI_MODEL, "unspecified")

    def test_validate_custom_backups(self):
        self.assertEqual(
            normalize_backup_models(DEFAULT_GEMINI_MODEL,
                                    ["gemini-3.8-flash"]),
            ["gemini-3.8-flash"]
        )
        for backups in (
            [DEFAULT_GEMINI_MODEL],
            ["unknown"],
            ["gemini-3.8-flash", "gemini-3.8-flash"],
            ["gemini-3.8-flash", "gemini-3.5-flash-lite", "extra"],
        ):
            with self.subTest(backups=backups):
                with self.assertRaises(ValueError):
                    normalize_backup_models(DEFAULT_GEMINI_MODEL, backups)

    def test_503_then_backup_succeeds(self):
        called = []

        def send(model):
            called.append(model)
            if len(called) == 1:
                raise FakeApiError(503)
            return SimpleNamespace(text="Success")

        order = resolve_model_attempts(DEFAULT_GEMINI_MODEL)
        response, used, attempts = run_model_fallback(order, send)
        self.assertEqual(response.text, "Success")
        self.assertEqual(used, order[1])
        self.assertEqual(len(attempts), 2)
        self.assertEqual(attempts[0]["status_code"], 503)
        self.assertEqual(attempts[1]["result"], "success")

    def test_429_triggers_backup(self):
        def send(model):
            if model == DEFAULT_GEMINI_MODEL:
                raise FakeApiError(429)
            return SimpleNamespace(text="OK")

        _, used, attempts = run_model_fallback(
            resolve_model_attempts(DEFAULT_GEMINI_MODEL), send
        )
        self.assertNotEqual(used, DEFAULT_GEMINI_MODEL)
        self.assertEqual(len(attempts), 2)

    def test_three_models_fail_and_limit_is_respected(self):
        attempts_seen = []

        def send(model):
            attempts_seen.append(model)
            raise FakeApiError(503)

        with self.assertRaises(ModelAttemptsFailed) as cm:
            run_model_fallback(resolve_model_attempts(DEFAULT_GEMINI_MODEL), send)
        self.assertEqual(len(attempts_seen), MAX_MODEL_ATTEMPTS)
        self.assertEqual(len(cm.exception.attempts), MAX_MODEL_ATTEMPTS)

    def test_permission_and_invalid_request_stop_immediately(self):
        for code in (400, 401, 403, 422):
            called = []
            def send(model):
                called.append(model)
                raise FakeApiError(code)
            with self.subTest(code=code):
                with self.assertRaises(ModelAttemptsFailed) as cm:
                    run_model_fallback(
                        resolve_model_attempts(DEFAULT_GEMINI_MODEL), send
                    )
                self.assertEqual(len(called), 1)
                self.assertEqual(cm.exception.status_code, code)

    def test_non_api_error_is_not_replayed(self):
        called = []

        def send(model):
            called.append(model)
            raise TimeoutError("Ambiguous timeout may have been processed")

        with self.assertRaises(TimeoutError):
            run_model_fallback(resolve_model_attempts(DEFAULT_GEMINI_MODEL), send)
        self.assertEqual(len(called), 1)

    def test_empty_response_does_not_bypass_safety(self):
        called = []

        def send(model):
            called.append(model)
            return SimpleNamespace(text="")

        with self.assertRaises(ModelAttemptsFailed) as cm:
            run_model_fallback(resolve_model_attempts(DEFAULT_GEMINI_MODEL), send)
        self.assertEqual(cm.exception.reason, "no_text")
        self.assertEqual(len(called), 1)

    def test_usage_metadata_extracts_only_counts(self):
        response = SimpleNamespace(usage_metadata=SimpleNamespace(
            prompt_token_count=11,
            candidates_token_count=7,
            total_token_count=18,
            thoughts_token_count=None,
            text="Never store this!",
        ))
        self.assertEqual(safe_usage_metadata(response), {
            "prompt_token_count": 11,
            "candidates_token_count": 7,
            "total_token_count": 18,
        })

    def test_error_message_is_public_and_sanitized(self):
        error = ModelAttemptsFailed(404, [])
        message, status = friendly_model_error(error)
        self.assertEqual(status, 503)
        self.assertNotIn("Synthetic", message)


if __name__ == "__main__":
    unittest.main()
