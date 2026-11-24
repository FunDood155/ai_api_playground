"""Synthetic OpenRouter chat for browser checks. No keys or network."""
from copy import deepcopy
from threading import Event
from types import SimpleNamespace
from backend.openrouter_provider import OpenRouterHTTPError, OpenRouterUnknownOutcome, OpenRouterProvider
from backend.openrouter_provider import DEFAULT_MODEL


class FakeOpenRouter:
    def __init__(self):
        self.configured=True
        self.calls=[]
        self.failure=None
        self.release=Event();self.release.set()
        self.started=Event()

    def generate(self, history, prompt, instruction=None, model_id=DEFAULT_MODEL, max_tokens=None, timeout=None):
        # Auxiliary requests are separate from the chat transport counters.
        return SimpleNamespace(text='Synthetic clearer prompt' if instruction else 'Synthetic Browser Chat Title',
            model_version=model_id,usage_metadata=None)

    def chat(self, history, instruction=None, model_id=DEFAULT_MODEL):
        api_model=OpenRouterProvider.api_model(model_id)
        def send(prompt):
            self.calls.append({'history':deepcopy(history),'prompt':prompt,'instruction':instruction,'model_id':model_id})
            self.started.set()
            if not self.release.wait(30):raise OpenRouterUnknownOutcome('Synthetic interruption')
            failure=self.failure;self.failure=None
            if failure=='unknown':raise OpenRouterUnknownOutcome('Synthetic interruption')
            if failure=='empty':return SimpleNamespace(text='',model_version=api_model,usage_metadata=None)
            if failure:raise OpenRouterHTTPError(int(failure))
            return SimpleNamespace(text='Synthetic OpenRouter **reply**',model_version=api_model,usage_metadata=SimpleNamespace(total_token_count=9))
        return SimpleNamespace(send_message=send)
