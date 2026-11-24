"""One bounded, synthetic provider-only authorization action. No storage or history."""
from contextlib import contextmanager
from threading import Lock, BoundedSemaphore
from time import monotonic
from google import genai
from google.genai import types
import httpx
from backend.model_fallback import AUTO_BACKUP_ORDER, model_provider, GROQ_API_MODELS, OPENROUTER_API_MODELS
from backend.provider_error_policy import authentication_rejected

PROMPT='Reply with exactly TARVX_OK and nothing else.'
CONFIRMATION='TARVX_OK'
TIMEOUT_SECONDS=8
MAX_OUTPUT_TOKENS=512

MAX_GEMINI_RESPONSE_BYTES=65536


class BoundedStream(httpx.SyncByteStream):
    def __init__(self,stream):self.stream=stream
    def __iter__(self):
        total=0
        try:
            for chunk in self.stream:
                total+=len(chunk)
                if total>MAX_GEMINI_RESPONSE_BYTES:raise ValueError('Authorization response exceeded its limit.')
                yield chunk
        finally:self.close()
    def close(self):self.stream.close()


class AuthorizationTransport(httpx.BaseTransport):
    """Bound SDK response bytes before parsing; never retry or follow redirects."""
    def __init__(self,transport=None):self.transport=transport if transport is not None else httpx.HTTPTransport(retries=0)
    def handle_request(self,request):
        if request.url.scheme!='https' or request.url.host!='generativelanguage.googleapis.com' or request.url.port not in (None,443):
            raise ValueError('Authorization endpoint rejected.')
        response=self.transport.handle_request(request)
        # JSON does not need compression. Reject encoded bodies to cap decoded bytes
        # as well as transport bytes, including decompression-bomb responses.
        encoding=response.headers.get('content-encoding','identity')
        if encoding not in ('identity',''):
            response.close();raise ValueError('Encoded authorization response rejected.')
        return httpx.Response(response.status_code,headers=response.headers,
            stream=BoundedStream(response.stream),extensions=response.extensions)
    def close(self):self.transport.close()


def gemini_authorization_client(key):
    http=httpx.Client(transport=AuthorizationTransport(),follow_redirects=False,
        timeout=TIMEOUT_SECONDS,trust_env=False,headers={'Accept-Encoding':'identity'})
    try:
        return genai.Client(vertexai=False,api_key=key,http_options=types.HttpOptions(
            base_url='https://generativelanguage.googleapis.com/',api_version='v1beta',
            httpx_client=http,async_client_args={'trust_env':False,'follow_redirects':False},timeout=TIMEOUT_SECONDS*1000,
            retry_options=types.HttpRetryOptions(attempts=1)))
    except Exception:
        http.close();raise


class AuthorizationError(ValueError):
    def __init__(self,message,status=422):
        self.status=status
        super().__init__(message)


class AuthorizationLimiter:
    """Per process: five actions/account/5min, one active/account, four global."""
    def __init__(self):self.lock=Lock();self.entries={};self.slots=BoundedSemaphore(4)
    @contextmanager
    def claim(self,uid):
        with self.lock:
            now=monotonic()
            self.entries={u:e for u,e in self.entries.items() if e['busy'] or e['until']>now}
            e=self.entries.get(uid)
            if e and e['busy']:raise AuthorizationError('An authorization is still finishing. Do not resubmit.',409)
            if e and e['count']>=5:raise AuthorizationError('Authorization limit reached. Wait five minutes before trying deliberately.',429)
            if (not e and len(self.entries)>=512) or not self.slots.acquire(blocking=False):
                raise AuthorizationError('Authorization is busy. Nothing was saved.',503)
            if not e:e=self.entries[uid]=dict(until=now+300,count=0,busy=False)
            e['count']+=1;e['busy']=True
        try:yield
        finally:
            with self.lock:self.entries[uid]['busy']=False;self.slots.release()


def enum_name(value):return getattr(value,'name',value)


def verified_response(response, model):
    """Require an unambiguous complete confirmation from the requested model."""
    provider=model_provider(model)
    version=getattr(response,'model_version',None)
    allowed=({model} if provider=='gemini' else {GROQ_API_MODELS[model]} if provider=='groq'
             else {OPENROUTER_API_MODELS[model],OPENROUTER_API_MODELS[model].removesuffix(':free')})
    if version not in allowed or not isinstance(getattr(response,'text',None),str) or response.text.strip()!=CONFIRMATION:
        return False
    if provider!='gemini':return getattr(response,'finish_reason',None)=='stop' and getattr(response,'authorization_final',False) is True
    candidates=getattr(response,'candidates',None)
    if not isinstance(candidates,list) or len(candidates)!=1:return False
    candidate=candidates[0]
    if enum_name(getattr(candidate,'finish_reason',None))!='STOP':return False
    if any(getattr(r,'blocked',False) for r in (getattr(candidate,'safety_ratings',None) or [])):return False
    feedback=getattr(response,'prompt_feedback',None)
    if feedback and enum_name(getattr(feedback,'block_reason',None)) not in (None,'BLOCK_REASON_UNSPECIFIED'):return False
    content=getattr(candidate,'content',None)
    if getattr(content,'role',None)!='model':return False
    parts=getattr(content,'parts',None) or []
    if not parts or any(getattr(part,field,None) is not None for part in parts
        for field in ('function_call','executable_code','code_execution_result','inline_data','file_data')):return False
    final=''.join(getattr(part,'text',None) or '' for part in parts if not getattr(part,'thought',False))
    return final.strip()==CONFIRMATION


def model_rejected(error, provider):
    # Groq's fixed model-permission codes are explicit unprocessed rejections.
    if provider=='groq':return getattr(error,'model_rejected',False) is True
    # Gemini's fixed text-only model endpoint has no file/resource lookup. A
    # structured NOT_FOUND response here proves that this model was unavailable.
    details=getattr(error,'details',None)
    if provider=='gemini' and getattr(error,'code',None)==404 and isinstance(details,dict):
        entry=details.get('error',details)
        return isinstance(entry,dict) and entry.get('status')=='NOT_FOUND'
    # OpenRouter's documented generic errors do not reliably distinguish model
    # absence from provider/region/account policy. Do not guess from message text.
    return False


def authorize(provider,key,factory):
    client=None
    try:
        client=factory(provider,key)
        for model in (m for m in AUTO_BACKUP_ORDER if model_provider(m)==provider):
            try:
                if provider=='gemini':
                    response=client.models.generate_content(model=model,contents=PROMPT,
                        config=types.GenerateContentConfig(max_output_tokens=MAX_OUTPUT_TOKENS,
                            http_options=types.HttpOptions(timeout=TIMEOUT_SECONDS*1000,
                                retry_options=types.HttpRetryOptions(attempts=1))))
                else:
                    response=client.generate([],PROMPT,model_id=model,
                        max_tokens=MAX_OUTPUT_TOKENS,timeout=TIMEOUT_SECONDS)
            except Exception as error:
                if authentication_rejected(error):raise AuthorizationError('Key rejected. Nothing was saved.') from None
                if model_rejected(error,provider):continue
                if getattr(error,'code',None)==429:
                    raise AuthorizationError('Unable to verify because of a rate or quota limit. Nothing was saved.',429) from None
                raise AuthorizationError('Unable to verify provider access. Nothing was saved. Try again only deliberately.',503) from None
            if not verified_response(response,model):
                raise AuthorizationError('Unable to verify a valid final model response. Nothing was saved.',503)
            return model
        raise AuthorizationError('None of this provider’s supported models could be authorized. Nothing was saved.')
    except AuthorizationError:raise
    except Exception:
        raise AuthorizationError('Unable to verify provider access. Nothing was saved.',503) from None
    finally:
        if provider=='gemini' and client is not None:
            try:client.close()
            except Exception:pass
