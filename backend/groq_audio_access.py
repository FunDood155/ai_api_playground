"""Only documented definitive model permission denials permit audio substitution."""
import json
from contextlib import nullcontext


class AudioAccessDenied(Exception):
    pass


def permission_denied(error):
    if error.code != 403:
        return False
    try:
        body = error.read(4097)
        if len(body) > 4096:
            return False
        value = json.loads(body)
        return (isinstance(value, dict) and isinstance(value.get('error'), dict)
                and value['error'].get('code') in {
                    'model_permission_blocked_org', 'model_permission_blocked_project'})
    except Exception:
        return False


class AudioFallbackAvailable(Exception):
    pass


class AudioAction:
    """One source selection/budget per explicit upload or entire playback plan."""
    def __init__(self, primary, app, personal, revision, admit=None):
        self.primary, self.app, self.personal = primary, app, personal
        self.revision = revision
        self.admit = admit
        self.fallback_used = False
        self.fallback_ready = False

    @property
    def configured(self):
        return self.primary.configured

    def acknowledge_fallback(self):
        if not self.fallback_ready or self.fallback_used or not self.app.configured:
            raise AudioAccessDenied()
        self.fallback_used = True
        self.fallback_ready = False
        self.primary = self.app

    def _call(self, operation, *args):
        admission = (self.admit(operation, args, self.personal and not self.fallback_used)
                     if self.admit else nullcontext())
        try:
            with admission:
                return getattr(self.primary, operation)(*args)
        except AudioAccessDenied:
            if not self.personal or self.fallback_used or not self.app.configured:
                raise
            self.fallback_ready = True
            # Return to the browser first. A canceled/stale action never issues
            # the acknowledgement request, so cancellation cannot start fallback.
            raise AudioFallbackAvailable() from None

    def generate(self, text):
        return self._call('generate', text)

    def transcribe(self, data, mime, mode):
        return self._call('transcribe', data, mime, mode)
