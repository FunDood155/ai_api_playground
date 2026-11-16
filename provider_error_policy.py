"""Bounded structured error classification; never retain/log upstream bodies."""
import json


def error_fields(value):
    if not isinstance(value, dict):return {}, []
    error=value.get('error',value)
    if not isinstance(error,dict):return {}, []
    details=error.get('details',[])
    return error, details if isinstance(details,list) else []


def authentication_rejected(error):
    if getattr(error,'code',None)==401 or getattr(error,'authentication_rejected',False) is True:
        return True
    _, details=error_fields(getattr(error,'details',None))
    return getattr(error,'code',None)==400 and any(isinstance(d,dict) and
        d.get('@type')=='type.googleapis.com/google.rpc.ErrorInfo' and
        d.get('reason')=='API_KEY_INVALID' for d in details[:20])


def http_error_flags(error, provider):
    """Only fixed JSON codes prove model denial. No free-text matching or retries."""
    model_rejected=False
    try:
        raw=error.read(8193)
        if len(raw)>8192:return False
        value=json.loads(raw)
        entry,_=error_fields(value)
        code=entry.get('code')
        if provider=='groq':
            model_rejected=(error.code==403 and code in
                {'model_permission_blocked_org','model_permission_blocked_project'})
            # Generic 404 is not enough to prove an unprocessed model rejection.
        return model_rejected
    except Exception:
        return False
