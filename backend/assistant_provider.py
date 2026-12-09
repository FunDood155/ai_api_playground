"""Provider-native, explicitly allowlisted assistant read protocol.

Capabilities reviewed against the exact catalog model documentation. Live
credential access is independent; no provider is added to the user's route.
"""
from types import SimpleNamespace
from google.genai import types
from backend.model_fallback import GROQ_API_MODELS, OPENROUTER_API_MODELS, model_provider
from backend.assistant import READ_TOOLS, AssistantError

NATIVE_MODELS=frozenset((*GROQ_API_MODELS,*OPENROUTER_API_MODELS,
                        'gemini-3.6-flash','gemini-3.8-flash','gemini-3.5-flash-lite'))


def gemini_config(instruction, definitions=READ_TOOLS, allow_call=True):
    config=dict(system_instruction=instruction,max_output_tokens=400,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        http_options=types.HttpOptions(timeout=15000,retry_options=types.HttpRetryOptions(attempts=1)))
    if definitions:
        declared=[item['function'] for item in definitions]
        config['tool_config']=types.ToolConfig(function_calling_config=types.FunctionCallingConfig(mode='ANY' if allow_call else 'NONE',allowed_function_names=[d['name'] for d in declared] if allow_call else None))
        config['tools']=[types.Tool(function_declarations=[types.FunctionDeclaration(
            name=d['name'],description=d['description'],parameters_json_schema=d['parameters']) for d in declared])]
    return types.GenerateContentConfig(**config)


def gemini_first(provider,model,history,prompt,instruction,definitions=READ_TOOLS,max_calls=1):
    contents=history+[types.Content(role='user',parts=[types.Part.from_text(text=prompt)])]
    response=provider.models.generate_content(model=model,contents=contents,config=gemini_config(instruction,definitions))
    candidates=getattr(response,'candidates',None)
    if not isinstance(candidates,list) or len(candidates)!=1:
        raise AssistantError('The model did not return a verified native task call.',502)
    candidate=candidates[0]
    if str(getattr(candidate,'finish_reason',None)).split('.')[-1] not in {'STOP'}:
        raise AssistantError('The model did not complete a safe task lookup.',502)
    content=getattr(candidate,'content',None)
    calls=[]
    for part in getattr(content,'parts',None) or []:
        call=getattr(part,'function_call',None)
        if call is None:continue
        if not isinstance(call.name,str) or not isinstance(call.args,dict):
            raise AssistantError('Invalid native task call.',502)
        calls.append({'id':call.id or f'gemini-call-{len(calls)+1}','name':call.name,'arguments':call.args})
    if len(calls)>max_calls or len({c['id'] for c in calls})!=len(calls):
        raise AssistantError('Ambiguous native task call.',502)
    return SimpleNamespace(tool_calls=calls,usage_metadata=getattr(response,'usage_metadata',None),
                           native_content=content,native_history=contents)


def gemini_finish(provider,model,first,call,rows,instruction,definitions=READ_TOOLS):
    # Preserve the complete model content (including opaque thought signature)
    # only for the provider round trip. Never return it to UI or store it.
    original=next(part.function_call for part in first.native_content.parts if part.function_call is not None)
    part=types.Part(function_response=types.FunctionResponse(name=call['name'],id=original.id,response=rows))
    contents=first.native_history+[first.native_content,types.Content(role='user',parts=[part])]
    return provider.models.generate_content(model=model,contents=contents,config=gemini_config(instruction,definitions,allow_call=False))
