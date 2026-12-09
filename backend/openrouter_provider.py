"""One fixed OpenRouter text-chat endpoint. No SDK, redirects, retries or raw payload logs."""
from backend.provider_error_policy import http_error_flags
import json
import re
from types import SimpleNamespace
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError
from backend.model_fallback import OPENROUTER_API_MODELS

DEFAULT_MODEL = next(iter(OPENROUTER_API_MODELS))
ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
TIMEOUT = 90
MAX_RESPONSE_BYTES = 4 * 1024 * 1024


class OpenRouterHTTPError(Exception):
    def __init__(self, code, model_rejected=False):
        self.code = code
        self.model_rejected = model_rejected
        super().__init__('OpenRouter rejected the request.')


class OpenRouterUnknownOutcome(Exception):
    pass


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class OpenRouterProvider:
    def __init__(self, key):
        self._key = key if isinstance(key, str) else ''

    @property
    def configured(self):
        return bool(self._key.strip())

    def chat(self, history, instruction=None, model_id=DEFAULT_MODEL):
        self.api_model(model_id)
        provider = self
        class Chat:
            def send_message(self, prompt):
                return provider.generate(history, prompt, instruction, model_id=model_id)
        return Chat()

    @staticmethod
    def api_model(model_id):
        if not isinstance(model_id, str) or model_id not in OPENROUTER_API_MODELS:
            raise ValueError('Unsupported OpenRouter model.')
        return OPENROUTER_API_MODELS[model_id]

    def generate(self, history, prompt, instruction=None, model_id=DEFAULT_MODEL, *, max_tokens=None, timeout=TIMEOUT, tools=None, tool_choice="required"):
        api_model = self.api_model(model_id)
        if not self.configured:
            raise ValueError('OpenRouter is not configured on this server.')
        messages = ([{'role':'system','content':instruction}] if instruction else []) + history + ([{'role':'user','content':prompt}] if prompt is not None else [])
        body = {'model':api_model, 'messages':messages, 'stream':False}
        if tools is not None:
            body.update(tools=tools,tool_choice=tool_choice)
        body['provider'] = {'allow_fallbacks': False}
        if tools is not None:body['provider']['require_parameters']=True
        # OpenRouter's documented Chat Completions parameter; not Groq parameters.
        body['reasoning'] = {'exclude': True}
        if max_tokens is not None:
            body['max_tokens'] = max_tokens
        request = Request(ENDPOINT, data=json.dumps(body).encode('utf-8'), method='POST',
                          headers={'Authorization':'Bearer '+self._key, 'Content-Type':'application/json',
                                   'User-Agent':'TARVX/1.0'})
        try:
            # A new opener has no retry middleware, cookies or authentication handler.
            # Redirects are rejected, so the authorization header cannot follow them.
            with build_opener(NoRedirects()).open(request, timeout=timeout) as response:
                if response.status != 200:
                    raise OpenRouterUnknownOutcome('OpenRouter completion could not be confirmed.')
                raw = response.read(MAX_RESPONSE_BYTES+1)
            if len(raw)>MAX_RESPONSE_BYTES:
                raise ValueError
            data = json.loads(raw)
            # Responses identify the actual model, not necessarily its pricing variant.
            # Only the exact requested slug, with or without its :free suffix,
            # is accepted. Never accept another model, provider alias or revision.
            if not isinstance(data,dict) or data.get('model') not in {api_model, api_model.removesuffix(':free')}:
                raise ValueError
            choices=data.get('choices')
            if not isinstance(choices,list) or len(choices)!=1 or not isinstance(choices[0],dict):
                raise ValueError
            choice=choices[0];message=choice.get('message')
            if not isinstance(message,dict) or message.get('role')!='assistant' or choice.get('finish_reason') not in {'stop','length','tool_calls','content_filter'}:
                raise ValueError
            text=message.get('content')
            if text is not None and not isinstance(text,str):
                raise ValueError
            # Separate reasoning, tool arguments and arbitrary JSON never become replies.
            if message.get('tool_calls') or message.get('function_call') or choice['finish_reason'] in {'tool_calls','content_filter'}:
                text=''
            text=text or ''
            if '\x00' in text:
                raise ValueError
            if re.search(r'<\s*/?\s*think\b', text, re.IGNORECASE):
                # Do not guess where an unexpected inline reasoning trace ends.
                raise ValueError
            calls=None
            if tools is not None:
                from backend.assistant import normalize_native_calls
                calls=normalize_native_calls(message,choice['finish_reason'])
            usage=data.get('usage')
            usage=usage if isinstance(usage,dict) else {}
            normalized={}
            for source,target in [('prompt_tokens','prompt_token_count'),('completion_tokens','candidates_token_count'),('total_tokens','total_token_count')]:
                value=usage.get(source)
                if type(value) is int and value>=0:normalized[target]=value
            result=SimpleNamespace(text=text, model_version=data['model'], finish_reason=choice['finish_reason'], authorization_final=not any(message.get(k) for k in ('refusal','tool_calls','function_call')), usage_metadata=SimpleNamespace(**normalized))
            if tools is not None:result.tool_calls=calls
            return result
        except HTTPError as error:
            code=error.code
            rejected=http_error_flags(error,"openrouter")
            error.close()
            if code in {400,401,402,403,404,422,429} or 500 <= code <= 599:
                raise OpenRouterHTTPError(code, model_rejected=rejected) from None
            raise OpenRouterUnknownOutcome('OpenRouter completion could not be confirmed.') from None
        except OpenRouterHTTPError:
            raise
        except Exception:
            # Includes transport/timeouts/parse failures: never classify as saved/failed.
            raise OpenRouterUnknownOutcome('OpenRouter completion could not be confirmed. Review saved history before retrying.') from None
