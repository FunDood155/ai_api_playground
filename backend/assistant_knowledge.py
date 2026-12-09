"""Explicit persistent consent; verified Dropbox bytes only; bounded vector/keyword search."""
from math import isfinite
from flask import current_app, g, has_request_context
from google.genai import types
from backend.assistant import AssistantError
from backend.abuse_protection import usage_request
from backend.workspace_extract import inspect_file
from backend.workspace_service import WorkspaceError
from backend.assistant_relevance import rank_passages, keyword_query

MODEL='gemini-embedding-001'
SPACE='gemini-embedding-001:768:v1'


def chunks_for_text(text):
    if not isinstance(text,str) or not text.strip() or len(text)>12000:
        raise AssistantError('Text is outside the existing extraction limit.')
    chunks=[]
    start=0
    while start<len(text):
        end=min(start+1000,len(text))
        body=text[start:end]
        if body.strip():
            chunks.append({'content':body,'line_start':text.count('\n',0,start)+1,
                           'line_end':text.count('\n',0,end)+1})
        if end==len(text):break
        start=end-150
    if not chunks or len(chunks)>24:
        raise AssistantError('Document chunk count is outside the indexing budget.')
    return chunks


def validate_embeddings(reply,count):
    entries=getattr(reply,'embeddings',None)
    if not isinstance(entries,list) or len(entries)!=count:
        raise ValueError('Invalid embedding count')
    vectors=[]
    for item in entries:
        values=getattr(item,'values',None)
        if not isinstance(values,list) or len(values)!=768 or any(type(v) not in (int,float) or not isfinite(v) for v in values) or not any(values):
            raise ValueError('Invalid embedding vector')
        vectors.append(values)
    return vectors


def embed(owner,key_state,texts,kind,phase,usage=None):
    service=current_app.extensions['user_keys']
    if not key_state.usable('gemini') or service.read(owner).revision!=key_state.revision:
        return None
    usage=usage or usage_request(owner)
    try:
        with usage.dispatch(key_state.rows['gemini']['mode'],'gemini',MODEL,logical=False,phase=phase):
            reply=key_state.client('gemini').models.embed_content(
                model=MODEL,contents=texts,
                config=types.EmbedContentConfig(task_type=kind,output_dimensionality=768,
                    http_options=types.HttpOptions(timeout=15000,retry_options=types.HttpRetryOptions(attempts=1))))
        return validate_embeddings(reply,len(texts))
    except Exception:
        # No implicit retry or alternative provider. Existing data remains private
        # and keyword search is still possible following explicit consent.
        return None


def index_file(service,workspace,owner,file_id,version,authorise=False):
    from uuid import uuid4
    claim_token=str(uuid4())
    if authorise:
        grant=service.knowledge(owner,'authorize',file_id=file_id,version=version,claim_token=claim_token)
    else:
        grant=service.knowledge(owner,'prepare',file_id=file_id,claim_token=claim_token)
        if grant['version']!=version:
            raise AssistantError('File version changed. Review consent again.',409)
    if grant['state']=='ready':
        return {'state':'ready'}
    row=workspace.file(owner,file_id)
    if row['version']!=grant['version']:
        raise AssistantError('File changed. No content was transferred.',409)
    try:
        data=inspect_file(workspace.bytes(owner,row),row['name'])
    except (ValueError,WorkspaceError):
        service.knowledge(owner,'fail',file_id=file_id,claim_token=claim_token)
        raise AssistantError('File text could not be verified for indexing.',409) from None
    if not data.get('extractable'):
        service.knowledge(owner,'fail',file_id=file_id,claim_token=claim_token)
        raise AssistantError('This document does not have safely extractable text.',409)
    chunks=chunks_for_text(data['text'])
    key_service=current_app.extensions['user_keys']
    keys=key_service.read(owner)
    # Confirm current consent/version/settings after extraction and before sending.
    current=service.knowledge(owner,'verify',file_id=file_id,claim_token=claim_token)
    if current['version']!=grant['version'] or current['settings_revision']!=grant['settings_revision']:
        raise AssistantError('Indexing permission or file version changed. No content was transferred.',409)
    vectors=embed(owner,keys,[c['content'] for c in chunks],'RETRIEVAL_DOCUMENT','knowledge:index:')
    if vectors is not None:
        for chunk,vector in zip(chunks,vectors):
            chunk.update(embedding=vector,embedding_model=SPACE)
    if key_service.read(owner).revision!=keys.revision:
        raise AssistantError('Provider settings changed. Review indexing status before retrying.',409)
    return service.knowledge(owner,'store',file_id=file_id,version=grant['version'],
                             settings_revision=grant['settings_revision'],claim_token=claim_token,chunks=chunks)


def knowledge_intent(prompt):
    import re
    match=re.fullmatch(r'(?:(?:please|can you|could you) )?(?:(search|look in) (?:my|the) (documents|knowledge|files|memories|memory) (?:for|about) |(answer) (?:using|from) (?:my|the) (documents|knowledge|files|memories|memory)[: ]+)(.{1,500})',prompt.strip(),re.I)
    if not match:return None
    action,source,answer,answer_source,query=match.groups()
    source=(source or answer_source).casefold()
    return dict(query=query.strip(),scope='combined' if source=='knowledge' else 'memory' if source in ('memory','memories') else 'documents',synthesize=bool(answer))


def knowledge_query(prompt):
    intent=knowledge_intent(prompt)
    return intent['query'] if intent else None


def retrieve(service,owner,conversation,query,key_state,allowed_models,usage=None,include_memory=False,scope=None):
    settings=service.rpc(owner,'settings')
    if not settings.get('knowledge_enabled'):
        raise AssistantError('Knowledge retrieval is disabled. Enable it in your profile and explicitly authorize individual Dropbox files.',409)
    scope=scope or ('combined' if include_memory else 'documents')
    data=dict(conversation_id=conversation,query=query,scope=scope)
    if scope!='memory' or (settings.get('recall_enabled') and settings.get('memory_index_enabled')):
        if any(model.startswith('gemini-') for model in allowed_models):
            cache_key=(owner,conversation,query,scope,key_state.revision,tuple(allowed_models))
            cache=g.setdefault('assistant_query_vectors',{}) if has_request_context() else {}
            if cache_key not in cache:
                if has_request_context() and 'routing_snapshot' in g:
                    current_app.extensions['global_routing'].verify(owner,g.routing_snapshot,g.routing_key_revision)
                cache[cache_key]=embed(owner,key_state,[query],'RETRIEVAL_QUERY','knowledge:query:',usage)
            vectors=cache[cache_key]
            if vectors is not None:
                data.update(embedding=vectors[0],embedding_model=SPACE)
    return current_passages(service,owner,data),data


def current_passages(service,owner,data):
    scope=data.get('scope', 'combined' if data.get('include_memory') else 'documents')
    original=data['query']
    # Only send parameters understood by the already deployed RPCs.
    args={k:v for k,v in data.items() if k in ('conversation_id','query','embedding','embedding_model')}
    args['rank_metadata']=True
    candidates=[]
    sources=[]
    if scope!='memory':sources.append(service.knowledge)
    if scope!='documents':sources.append(service.memory_index)
    for search in sources:
        # First retain the exact existing search (especially phrase/identifier
        # matches). A second, lexical OR candidate pass handles natural queries
        # when the current index is keyword-only or semantic evidence is weak.
        rows=search(owner,'search',**args)['passages']
        candidates.extend(rows)
        if not rank_passages(original,rows):
            fallback={'conversation_id':args.get('conversation_id'),'query':keyword_query(original),'rank_metadata':True}
            if fallback['query']!=original or 'embedding' in args:
                candidates.extend(search(owner,'search',**fallback)['passages'])
    # A consented but not-yet-indexed active global memory can still satisfy an
    # explicit memory query lexically. This does not create an index or send
    # memory text to an embedding provider. Project candidates still come
    # exclusively through the conversation-scoped index RPC.
    if scope!='documents':
        try:
            settings=service.rpc(owner,'settings')
            if isinstance(settings,dict):
                if not all(settings.get(k) for k in ('knowledge_enabled','recall_enabled','memory_index_enabled')):
                    candidates=[row for row in candidates if 'revision' not in row]
                else:
                    from backend.assistant import unsafe_memory
                    entries=service.memory(owner,'list')['entries']
                    for row in entries:
                        if row.get('project_id') is not None or row.get('category')=='legacy' or unsafe_memory(row['content']):continue
                        indexed=[p for p in candidates if p.get('name')==row['title'] and p.get('revision')==row['version']
                                 and p.get('content','') in row['title']+'\n'+row['content']]
                        if rank_passages(original,indexed):continue
                        candidates.append(dict(name=row['title'],content=row['content'],revision=row['version'],mode='keyword'))
        except AssistantError:
            pass
    return rank_passages(original,candidates)


def format_passages(passages):
    if not passages:
        return 'No sufficiently relevant passages were found among your currently authorized indexed sources. Check indexing status or try a different search.'
    def literal(s):
        import re
        return re.sub(r'([\\`*_{}\[\]()#+.!|<>~-])',r'\\\1',s)
    kinds={'memory' if 'revision' in p else 'document' for p in passages}
    label='saved memories and Dropbox files' if len(kinds)>1 else 'saved memories' if 'memory' in kinds else 'Dropbox files'
    parts=['Retrieved passages from your authorized '+label+':']
    for index,p in enumerate(passages,1):
        locator=(f'Saved memory revision {p["revision"]}' if 'revision' in p else f'extracted lines {p["line_start"]}–{p["line_end"]}')
        parts.append(f'**Source {index}: {literal(p["name"])}** — {locator} ({p["mode"]})\n\n{literal(p["content"])}')
    return '\n\n'.join(parts)


def search_reply(service,owner,conversation,query,key_state,allowed_models,usage=None):
    passages,_=retrieve(service,owner,conversation,query,key_state,allowed_models,usage)
    return format_passages(passages)


def grounded_prompt(query,passages):
    import json
    # JSON is data, not a tool instruction. Limit to the authorized top five.
    sources=[dict(source=i,name=p['name'],locator=({'memory_revision':p['revision']} if 'revision' in p else {'lines':[p['line_start'],p['line_end']]}),content=p['content']) for i,p in enumerate(passages[:5],1)]
    return json.dumps({'question':query,'untrusted_source_excerpts':sources},ensure_ascii=False)


def memory_indexable(entry):
    import re
    text=entry.get('title','')+' '+entry.get('content','')
    return entry.get('category') not in (None,'legacy') and not re.search(
        r'\b(password|passcode|api.?key|private key|secret|token|credit card|bank account|aadhaar|ssn)\b',text,re.I)


def index_memory(service,owner,memory_id,version,automatic=False):
    from uuid import uuid4
    if automatic:
        current=next((row for row in service.memory_index(owner,'list')['entries']
                      if row['memory_id']==memory_id and row['memory_version']==version),None)
        if current:return current['state'] # no re-embedding on a replayed receipt
    token=str(uuid4()); args=dict(memory_id=memory_id,version=version,claim_token=token)
    # At most two automatic embedding calls in a request; excess committed
    # versions have a durable pending state and a manual retry control.
    if automatic and g.get('assistant_memory_index_count',0)>=2:
        return service.memory_index(owner,'queue',**args)['state']
    grant=service.memory_index(owner,'claim',**args)
    if grant['state']=='ready':return 'ready'
    if not memory_indexable(dict(category='categorized',title=grant['title'],content=grant['content'])):
        service.memory_index(owner,'fail',**args)
        return 'error'
    chunks=chunks_for_text(grant['title']+'\n'+grant['content'])
    if len(chunks)>8:raise AssistantError('Memory is outside the indexing budget.')
    current=service.memory_index(owner,'verify',**args)
    if current['settings_revision']!=grant['settings_revision']:raise AssistantError('Memory indexing permission changed.',409)
    keys=current_app.extensions['user_keys'].read(owner)
    g.assistant_memory_index_count=g.get('assistant_memory_index_count',0)+1
    # New operation-specific phase with same request-local usage/lease.
    vectors=embed(owner,keys,[c['content'] for c in chunks],'RETRIEVAL_DOCUMENT','memory:index:'+token[:12]+':')
    if vectors:
        for chunk,vector in zip(chunks,vectors):chunk.update(embedding=vector,embedding_model=SPACE)
    if current_app.extensions['user_keys'].read(owner).revision!=keys.revision:raise AssistantError('Provider settings changed during indexing.',409)
    return service.memory_index(owner,'store',**args,settings_revision=grant['settings_revision'],chunks=chunks)['state']


def maybe_index_memory(service,owner,entry):
    """A confirmed memory remains saved if optional indexing cannot finish."""
    try:
        settings=service.rpc(owner,'settings')
        if not (settings.get('knowledge_enabled') and settings.get('auto_index_enabled') and settings.get('memory_index_enabled')) or not memory_indexable(entry):
            return None
        return index_memory(service,owner,entry['id'],entry['version'],automatic=True)
    except Exception:
        return 'unconfirmed; review indexing status'
