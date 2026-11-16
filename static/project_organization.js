/* Sidebar project organization; all mutations reuse owner-checked workspace APIs. */
(()=>{'use strict';
const $=id=>document.getElementById(id),editor=$('project-org-dialog'),form=$('project-org-form'),menu=$('sidebar-project-menu');
let overview=null,plan=null,saving=false,refreshing=false,trigger=null,menuProject=null,invoker=null;
const visible=n=>n?.isConnected&&!n.closest('[hidden],[inert]')&&n.getClientRects().length;
const chatBusy=()=>window.tarvxChat.state().busy||window.tarvxChat.state().unknown||window.tarvxAutomationActive;
const ready=()=>Boolean(overview&&window.tarvxWorkspace?.available());
const membership=cid=>overview?.chats.find(c=>String(c.id)===String(cid))?.project_id||null;
const project=id=>overview?.projects.find(p=>p.id===id);
const notice=text=>{$('project-org-status').textContent=text;};
function recovery(text){$('sidebar-project-recovery-status').textContent=text;$('sidebar-project-recovery').hidden=false;$('sidebar-project-refresh').disabled=refreshing;}
function recovered(){const box=$('sidebar-project-recovery'),focused=box.contains(document.activeElement);box.hidden=true;if($('project-org-feedback').dataset.recovery==='true')$('project-org-feedback').hidden=true;if(focused)[$('sidebar-project-new'),$('sidebar-toggle')].find(visible)?.focus({preventScroll:true});}
function report(text,recover=false){$('project-org-feedback').textContent=text;$('project-org-feedback').hidden=false;$('project-org-feedback').dataset.recovery=String(recover);if(recover)recovery(text);}

function restoreFocus(){const pid=plan?.project;const replacement=pid?document.querySelector('[data-sidebar-project="'+CSS.escape(pid)+'"] .sidebar-project-more'):null;[invoker,replacement,$('sidebar-project-new'),$('sidebar-toggle')].find(visible)?.focus({preventScroll:true});}
function closeMenu(focus=false){const old=trigger;menu.hidden=true;trigger=null;old?.setAttribute('aria-expanded','false');if(focus&&visible(old))old.focus({preventScroll:true});}
function showMenu(id,button){
 if(!ready()||!project(id)||window.tarvxTourActive||document.querySelector('dialog[open]'))return;
 if(trigger===button){closeMenu(true);return;}closeMenu();trigger=button;menuProject=id;menu.hidden=false;button.setAttribute('aria-expanded','true');
 const rect=button.getBoundingClientRect(),bounds=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(rect.right-bounds.width,innerWidth-bounds.width-8))+'px';menu.style.top=Math.max(8,rect.bottom+bounds.height<innerHeight-8?rect.bottom:rect.top-bounds.height)+'px';menu.querySelector('button').focus({preventScroll:true});
}
function canEdit(){return ready()&&!window.tarvxTourActive&&!document.querySelector('dialog[open]');}
function edit(kind,id=null,cid=null,source=null){
 if(!canEdit())return;const p=project(id);if(kind==='rename'&&!p)return;
 invoker=source||document.activeElement;plan={kind,project:id,cid,version:p?.version,member:cid?membership(cid):null,nonce:crypto.randomUUID()};
 $('project-org-name').hidden=kind==='assign';$('project-org-name-label').hidden=kind==='assign';$('project-org-name').required=kind!=='assign';$('project-org-name').value=kind==='rename'?p.name:'';
 $('project-org-target').hidden=kind!=='assign';$('project-org-target-label').hidden=kind!=='assign';$('project-org-target').required=kind==='assign';
 const select=$('project-org-target');select.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='Choose a project';select.append(blank);
 for(const item of overview.projects){if(item.id===plan.member)continue;const option=document.createElement('option');option.value=item.id;option.textContent=item.name;select.append(option);}
 $('project-org-title').textContent=kind==='create'?'New Project':kind==='rename'?'Rename project':plan.member?'Move to Project':'Add to Project';$('project-org-submit').textContent=kind==='create'?'Create project':kind==='rename'?'Save name':'Move conversation';
 $('project-org-submit').disabled=kind==='assign'&&!select.options[1];notice(kind==='assign'&&!select.options[1]?'No other projects. Create one from the Projects section first.':'');
 editor.showModal();(kind==='assign'?select:$('project-org-name')).focus();
}
function safeError(error){return error.status&&error.status<500?error.message:'Project operation could not be confirmed. Refresh Projects and inspect existing items before repeating it.';}
async function assign(cid,remove=false,source=null){
 if(!canEdit()||chatBusy())return;
 if(!overview.chats.some(c=>String(c.id)===String(cid)))return;
 if(!remove){edit('assign',null,String(cid),source);return;}
 const previous=membership(cid);if(!previous)return;
 const accepted=await window.tarvxConfirm({title:'Remove from Project?',message:'Keep this conversation and its Chat Memory, and remove only its project membership. Project Memory will no longer apply.',confirmLabel:'Remove from Project',invoker:source});if(!accepted)return;
 try{await window.tarvxWorkspace.refreshProjects();if(membership(cid)!==previous)throw Object.assign(Error('Conversation project changed. Review it before trying again.'),{status:409});await window.tarvxWorkspace.organize({action:'move',cid:String(cid),project_id:null});const targets=[...document.querySelectorAll('[data-conversation-id="'+CSS.escape(String(cid))+'"] .conversation-row>a')];[...targets,document.querySelector('[data-sidebar-toggle=recent]'),$('sidebar-toggle')].find(visible)?.focus({preventScroll:true});}
 catch(error){report(safeError(error),true);}
}
form.onsubmit=async event=>{
 event.preventDefault();if(saving||!plan)return;saving=true;$('project-org-submit').disabled=true;$('project-org-cancel').disabled=true;notice('Saving…');
 try{
  if(plan.kind==='assign'){
   if(chatBusy())throw Object.assign(Error('Finish or stop the active send first.'),{status:409});
   const selected=$('project-org-target').value;plan.project=selected;await window.tarvxWorkspace.refreshProjects();
   if(membership(plan.cid)!==plan.member||!project(selected))throw Object.assign(Error('Project settings changed. Close and review the current folders.'),{status:409});
   await window.tarvxWorkspace.organize({action:'move',cid:plan.cid,project_id:selected});
  }else await window.tarvxWorkspace.organize(plan.kind==='create'?{action:'project_create',name:$('project-org-name').value,nonce:plan.nonce}:{action:'project_rename',id:plan.project,name:$('project-org-name').value,version:plan.version});
  editor.close();
 }catch(error){notice(safeError(error));recovery(safeError(error));}finally{saving=false;$('project-org-submit').disabled=false;$('project-org-cancel').disabled=false;}
};
$('project-org-cancel').onclick=()=>editor.close();editor.addEventListener('cancel',event=>{if(saving){event.preventDefault();notice('The operation is still finishing. Do not resubmit.');}});
editor.addEventListener('close',()=>{$('project-org-name').value='';restoreFocus();plan=null;});
$('sidebar-project-new')?.addEventListener('click',()=>edit('create'));
$('sidebar-project-refresh')?.addEventListener('click',async()=>{
 if(refreshing)return;refreshing=true;$('sidebar-project-refresh').disabled=true;$('sidebar-project-recovery-status').textContent='Refreshing project state…';
 try{await window.tarvxWorkspace.refreshProjects(true);recovered();}
 catch(_){recovery('Projects could not be refreshed. Inspect existing items before retrying.');}
 finally{refreshing=false;$('sidebar-project-refresh').disabled=false;}
});
menu.addEventListener('click',async event=>{
 const action=event.target.closest('[data-project-action]')?.dataset.projectAction;if(!action)return;const id=menuProject,source=trigger;closeMenu(true);
 if(action==='rename'){edit('rename',id,null,source);return;}
 try{
  if(action==='start'){await window.tarvxWorkspace.startProject(id);return;}
  const p=project(id);if(!p)return;
  const accepted=await window.tarvxConfirm({title:'Delete empty project?',message:'Only an empty project can be deleted. Conversations, memories and files must be moved or removed explicitly first.',confirmLabel:'Delete empty project',danger:true,invoker:source});if(accepted){await window.tarvxWorkspace.organize({action:'project_delete',id});report('Empty project deleted.');[$('sidebar-project-new'),$('sidebar-toggle')].find(visible)?.focus({preventScroll:true});}
 }catch(error){report(safeError(error),true);}
});
menu.addEventListener('keydown',event=>{
 const nodes=[...menu.querySelectorAll('button')],at=nodes.indexOf(document.activeElement);let next;
 if(event.key==='ArrowDown')next=nodes[(at+1)%nodes.length];if(event.key==='ArrowUp')next=nodes[(at+nodes.length-1)%nodes.length];if(event.key==='Home')next=nodes[0];if(event.key==='End')next=nodes.at(-1);if(next){event.preventDefault();next.focus();}
});
document.addEventListener('click',event=>{if(trigger&&!menu.contains(event.target)&&event.target!==trigger&&!trigger.contains(event.target))closeMenu();});
window.addEventListener('keydown',event=>{if(trigger&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeMenu(true);}},true);
document.querySelector('.conversation-list').addEventListener('scroll',()=>closeMenu());window.addEventListener('resize',()=>closeMenu());document.addEventListener('sidebar-state-changed',()=>closeMenu());
window.tarvxProjectOrganization={ready,membership,assign,menu:showMenu,recovery,recovered,update(data){overview=data;closeMenu();if($('sidebar-project-new'))$('sidebar-project-new').disabled=!ready();}};
})();
