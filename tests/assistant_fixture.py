"""Synthetic application adapter for UI tests. SQL authority is tested separately."""
from copy import deepcopy
from backend.assistant import AssistantError

class AssistantFixture:
    def __init__(self):
        self.reset()
    def reset(self):
        self.settings={};self.tasks={};self.reviews={};self.memories={};self.history={};self.indexes={};self.memory_indexes={}
    def state(self,owner):
        return self.settings.setdefault(owner,dict(agent_enabled=False,capture_enabled=False,recall_enabled=False,
            knowledge_enabled=False,auto_index_enabled=False,memory_index_enabled=False,permission_mode='approval',timezone_name='UTC',revision=0))
    def rpc(self,owner,action,**data):
        settings=self.state(owner);tasks=self.tasks.setdefault(owner,{})
        if action=='settings':return deepcopy(settings)
        if action=='settings_save':
            if settings['revision']!=data['revision']:raise AssistantError('Stale revision',409)
            settings.update({k:v for k,v in data.items() if k!='operation_id'});settings['revision']+=1
            return {'settings':deepcopy(settings)}
        if action=='tasks':return {'tasks':deepcopy(list(tasks.values()))}
        if action=='task_create':
            row={k:v for k,v in data.items() if k!='operation_id'};row['revision']=1
            tasks[row['id']]=row;return {'task':deepcopy(row)}
        if action in ('task_update','task_delete'):
            row=tasks.get(data['id'])
            if not row or row['revision']!=data['revision']:raise AssistantError('Stale task',409)
            if action=='task_delete':
                del tasks[data['id']];return {'task':deepcopy(row),'deleted':True}
            row.update({k:v for k,v in data.items() if k not in ('operation_id','revision')});row['revision']+=1
            return {'task':deepcopy(row)}
        raise AssertionError(action)
    def review(self,owner,action,**data):
        state=self.state(owner);records=self.reviews.setdefault(owner,{})
        if action=='list':return {'reviews':deepcopy(list(records.values()))}
        if action=='propose':
            key=data['id']
            if key in records:return deepcopy(records[key])
            row=dict(id=key,kind=data.get('kind','task_create'),task_data=data['task_data'],state='pending',settings_revision=state['revision'],conversation_id=data['conversation_id'],prompt_id=data['prompt_id'],ordinal=data.get('ordinal',0))
            records[key]=row
            if state['permission_mode']=='all' and not data.get('force_review'):
                return self.review(owner,'approve',id=key)
            return deepcopy(row)
        row=records[data['id']]
        if row['state']!='pending':return deepcopy(row)
        if action=='reject':row['state']='rejected'
        elif state['revision']!=row['settings_revision'] or not state['agent_enabled']:row['state']='expired'
        else:
            kind=row['kind'];values=row['task_data']
            if kind.startswith('memory_'):
                row['result']=self.memory(owner,'save',operation_id=row['id'],**values)
            elif kind=='task_conditional':
                match=next((r for r in self.tasks.get(owner,{}).values() if r['title'].casefold()==values['title'].casefold()),None)
                row['result']={'already_exists':True,'task':match} if match else self.rpc(owner,'task_create',id=row['id'],operation_id=row['id'],**values)
            elif kind=='task_create':row['result']=self.rpc(owner,kind,id=row['id'],operation_id=row['id'],**values)
            else:row['result']=self.rpc(owner,kind,operation_id=row['id'],**values)
            row['state']='applied'
        return deepcopy(row)
    def memory(self,owner,action,**data):
        stored=self.memories.setdefault(owner,{})
        if action=='list':return {'entries':deepcopy([row for row in stored.values() if row.get('project_id')==data.get('project_id')])}
        if action=='projects':return {'projects':[]}
        if action=='history':return {'revisions':deepcopy(self.history.get(data['id'],[]))}
        if action=='save':
            key=data.get('id') or data['operation_id']
            row=stored.get(key)
            if not row and not data.get('id'):
                existing=next((r for r in stored.values() if r.get('project_id')==data.get('project_id') and r['category']==data['category'] and r['title'].strip().casefold()==data['title'].strip().casefold() and r['content']==data['content']),None)
                if existing:return {'entry':deepcopy(existing)}
            if row:
                self.history.setdefault(key,[]).insert(0,deepcopy(row));self.memory_indexes.get(owner,{}).pop(key,None)
                row.update({k:v for k,v in data.items() if k in ('title','content','category')});row['version']+=1
            else:
                row=dict(id=key,version=1,source={'kind':'manual'},**{k:v for k,v in data.items() if k not in ('operation_id','id','version')})
                stored[key]=row
            return {'entry':deepcopy(row)}
        if action=='delete':
            stored.pop(data['id']);return {'deleted':True}
        raise AssertionError(action)
    def knowledge(self,owner,action,**data):
        stored=self.indexes.setdefault(owner,{})
        if action=='list':return {'files':[{k:v for k,v in entry.items() if k!='chunks'} for entry in stored.values()]}
        if action=='search':
            return {'passages':[dict(name=entry.get('name','QA knowledge.md'),content=chunk['content'],line_start=chunk['line_start'],line_end=chunk['line_end'],mode='keyword')
                    for entry in stored.values() for chunk in entry.get('chunks',[]) if data['query'].lower() in chunk['content'].lower()]}
        fid=data['file_id']
        if action=='revoke':
            stored.pop(fid,None);return {'state':'revoked'}
        if action=='authorize':
            stored.setdefault(fid,dict(file_id=fid,file_version=data['version'],state='pending'))
        entry=stored[fid]
        if action=='store':
            entry.update(state='keyword',chunks=deepcopy(data['chunks']))
        return {'state':entry['state'],'version':entry['file_version'],'settings_revision':self.state(owner)['revision']}
    def memory_index(self,owner,action,**data):
        stored=self.memory_indexes.setdefault(owner,{})
        if action=='list':return {'entries':[{k:v for k,v in index.items() if k not in ('title','content','chunks')} for index in stored.values()]}
        if action=='search':
            return {'passages':[dict(name=e['title'],content=c['content'],revision=e['memory_version'],mode='keyword') for e in stored.values() for c in e.get('chunks',[]) if data['query'].lower() in c['content'].lower()]}
        mid=data['memory_id']
        if action=='revoke':stored.pop(mid,None);return {'state':'revoked'}
        if action in ('claim','queue'):
            row=self.memories[owner][mid]
            stored.setdefault(mid,dict(memory_id=mid,memory_version=row['version'],state='pending',title=row['title'],content=row['content']))
        entry=stored[mid]
        if action=='store':entry.update(state='keyword',chunks=deepcopy(data['chunks']))
        if action=='fail':entry['state']='error'
        return {**deepcopy(entry),'version':entry['memory_version'],'settings_revision':self.state(owner)['revision']}
