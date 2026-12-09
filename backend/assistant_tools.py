"""Provider-neutral native tool selection with independently authorized arguments."""
import re
from backend.assistant import AssistantError, AssistantText, READ_TOOLS, PLAN_TOOLS, unsafe_memory

REFERENCE_TOOLS=[
    {'type':'function','function':{'name':'recall_memory','description':'Read saved active personal preferences or memories; no writes.',
        'parameters':{'type':'object','properties':{'scope':{'type':'string','enum':['preferences','all']}},'required':['scope'],'additionalProperties':False}}},
    {'type':'function','function':{'name':'search_knowledge','description':'Search authorized indexed sources using the explicit question; no writes.',
        'parameters':{'type':'object','properties':{'scope':{'type':'string','enum':['documents','memory','combined']},'query':{'type':'string'}},'required':['scope','query'],'additionalProperties':False}}},
]
MEMORY_PLAN_TOOLS=[
    {'type':'function','function':{'name':'propose_memory_action','description':'Choose a clearly requested memory capture or correction, quoting the whole explicit clause. No mutation by the model.',
        'parameters':{'type':'object','properties':{'evidence':{'type':'string'}},'required':['evidence'],'additionalProperties':False}}},
]
TOOL_REGISTRY={tool['function']['name']:tool for tool in [*READ_TOOLS,*PLAN_TOOLS,*REFERENCE_TOOLS,*MEMORY_PLAN_TOOLS]}


def native_reference_intent(prompt):
    """Only explicit account-scoped natural queries; never infer authority."""
    text=prompt.strip().rstrip('.?')
    if re.search(r'\b(?:do not|don.t|never|hypothetically|suppose|what if|for example|instead|delete|remove|create|add|save|update)\b|[“”"]',text,re.I):
        return None
    if re.fullmatch(r'(?:(?:please|can you|could you|would you) )?(?:tell me |show me )?what (?:do )?you remember about (?:me|my preferences)',text,re.I):
        return {'name':'recall_memory','arguments':{'scope':'preferences' if 'preferences' in text.casefold() else 'all'}}
    m=re.fullmatch(r'(?:(?:please|can you|could you|would you) )?(?:find|look up) (.{1,500}?) in my (?:indexed |saved )?(documents|files|knowledge|memories)',text,re.I)
    if m:
        query,source=m.groups()
        scope='combined' if source.casefold()=='knowledge' else 'memory' if source.casefold()=='memories' else 'documents'
        return {'name':'search_knowledge','arguments':{'scope':scope,'query':query.strip()}}
    return None


def verified_reference_read(service,owner,conversation,spec,first,key_state,allowed_models,usage):
    from backend.assistant_knowledge import retrieve,current_passages,format_passages
    calls=getattr(first,'tool_calls',None)
    if not isinstance(calls,list) or len(calls)!=1 or calls[0].get('name')!=spec['name'] or calls[0].get('arguments')!=spec['arguments']:
        raise AssistantError('The model did not select the exact requested reference lookup. No records were changed.',502)
    settings=service.rpc(owner,'settings')
    if not settings.get('agent_enabled'):raise AssistantError('Assistant tools are disabled.',409)
    if spec['name']=='recall_memory':
        if not settings.get('recall_enabled'):raise AssistantError('Personal memory recall is disabled.',409)
        def records():
            values=service.memory(owner,'list')['entries']
            return [r for r in values if r.get('project_id') is None and r.get('category')!='legacy'
                    and (spec['arguments']['scope']=='all' or r['category']=='preference') and not unsafe_memory(r['content'])][:12]
        rows=records()
        payload={'count':len(rows),'memories':[{'category':r['category'],'title':r['title'],'content':r['content'][:400],'revision':r['version']} for r in rows[:6]]}
        text=AssistantText('Saved personal memories (current records):\n\n'+'\n\n'.join(f'{r["title"]}: {r["content"]}' for r in rows) if rows else 'No matching personal memories.','memory_read',count=len(rows))
        def verify():
            latest=service.rpc(owner,'settings')
            if not latest.get('agent_enabled') or not latest.get('recall_enabled') or latest['revision']!=settings['revision'] or records()!=rows:
                raise AssistantError('Memory permission or records changed; no further provider request was made.',409)
    else:
        args=spec['arguments']
        passages,query_data=retrieve(service,owner,conversation,args['query'],key_state,allowed_models,usage,scope=args['scope'])
        payload={'sources':[{k:v for k,v in p.items() if k in ('name','content','revision','line_start','line_end','mode')} for p in passages]}
        text=AssistantText(format_passages(passages),'knowledge',count=len(passages),sources=[{k:v for k,v in p.items() if k in ('name','content','revision','line_start','line_end','mode')} for p in passages],query=args['query'],source_scope=args['scope'])
        def verify():
            latest=service.rpc(owner,'settings')
            if not latest.get('agent_enabled') or latest['revision']!=settings['revision'] or current_passages(service,owner,query_data)!=passages:
                raise AssistantError('Knowledge permission or sources changed; no further request was made.',409)
    return text,payload,calls[0],verify


def verify_model_mixed_plan(service,owner,prompt,today,calls):
    """Native planner may propose an exact ordered mixed request, never add authority."""
    from backend.assistant import task_plan,memory_plan,verify_model_task_plan,personal_memory_intent,mixed_workspace_intent,mixed_action_clauses,unsafe_mixed_request
    if not mixed_workspace_intent(prompt) or not isinstance(calls,list) or not 2<=len(calls)<=4:return []
    if unsafe_mixed_request(prompt):return []
    clauses=mixed_action_clauses(prompt)
    if len(clauses)!=len(calls):return []
    operations=[]
    for clause,call in zip(clauses,calls):
        args=call.get('arguments') if isinstance(call,dict) else None
        if not isinstance(args,dict) or not isinstance(args.get('evidence'),str) or args['evidence'].strip().rstrip('.?,;').strip()!=clause:return []
        if call.get('name')=='propose_memory_action' and set(args)=={'evidence'} and personal_memory_intent(clause):
            planned=memory_plan(service,owner,clause)
        elif call.get('name')=='propose_task_action':
            # Validate the provider's claim against the exact clause; never
            # interpret a model-generated title or date as independent authority.
            planned=verify_model_task_plan(service,owner,clause,today,[{**call,'arguments':{**args,'evidence':clause}}])
            exact,_=task_plan(service,owner,clause,today)
            # A tool cannot omit an explicit deadline, priority or substitute a
            # substring for the complete title; the deterministic plan is authority.
            if len(exact)!=1 or planned!=exact:return []
            planned=[('task_conditional' if k=='task_create' else k,v) for k,v in planned]
        else:return []
        if len(planned)!=1:return []
        operations.extend(planned)
    if not any(k.startswith('task_') for k,_ in operations) or not any(k.startswith('memory_') for k,_ in operations):return []
    keys=[(k,v.get('id') or v.get('title','').casefold()) for k,v in operations]
    return operations if len(set(keys))==len(keys) else []
