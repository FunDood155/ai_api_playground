/* Private workspace UI. API ownership, scopes and one-send consent stay server-enforced. */
(()=>{'use strict';
const $=id=>document.getElementById(id), cid=()=>String($('conversation-id')?.value||'').trim()||null;
const dialog=$('workspace-dialog'),active=$('workspace-active'),status=$('workspace-status'),narrow=matchMedia('(max-width:1199px)');
let available=false,busy=false,uncertain=false,overview={projects:[],chats:[]},view='memory',selectedProject=null,projectTab='memory',memoryPlan=null,responsePlan=null,returnFocus=null,responseReturn=null;
let boundCid=cid(),overviewCid,overviewPending=null;
let availabilityPending=null;
let attachment=null,attachmentMessage='';
const composer=$('prompt-input'),indicator=$('workspace-attachment');
const launch=$('workspace-launch');
const commonPicker=$('workspace-common-upload'),commonEditor=$('workspace-common-upload-editor');
const commonSave=$('workspace-common-upload-save'),commonReplace=$('workspace-common-upload-replace'),commonCancel=$('workspace-common-upload-cancel');
const memoryTitle=$('workspace-memory-title'),memoryContent=$('workspace-memory-content'),memorySave=$('workspace-memory-save');
const maxFileSize=5*1024*1024;
let uploadSelection=null,pickerScope=null,panelVersion=0,uploadRecovery=null;
const commonRecoveryKey='tarvx-common-upload-recovery:'+chatPageConfig.userId;
const commonRecoveryMessage='Upload outcome is uncertain. Refresh and inspect Common Dropbox before retrying.';
function commonRecoveryPending(){
 try{return sessionStorage.getItem(commonRecoveryKey)==='1';}catch(_){return false;}
}
function recordCommonRecovery(pending){
 try{
  if(pending)sessionStorage.setItem(commonRecoveryKey,'1');
  else sessionStorage.removeItem(commonRecoveryKey);
 }catch(_){/* In-memory workspace recovery still applies in this document. */}
}
if(commonRecoveryPending()){
 uncertain=true;
 uploadRecovery={project:null,destination:'Common Dropbox',message:commonRecoveryMessage};
}
const projectTabs=[...document.querySelectorAll('[data-project-tab]')];
const nonce=()=>crypto.randomUUID();
function say(text){status.textContent=text;}
async function api(url,data,form=false,signal,keepalive=false){
 const options={cache:'no-store',...(signal?{signal}:{}),...(keepalive?{keepalive:true}:{})};
 if(data!==undefined){options.method='POST';options.headers={'X-CSRF-Token':chatPageConfig.csrfToken};options.body=form?data:JSON.stringify(data);if(!form)options.headers['Content-Type']='application/json';}
 const r=await fetch(url,options);let value;try{value=await r.json();}catch(_){throw Error('Operation could not be confirmed. Inspect existing items before trying again.');}
 if(!r.ok)throw Object.assign(Error(value.error||'Workspace unavailable.'),{status:r.status,code:value.error_code});return value;
}
const action=(data,signal)=>api('/workspace/action',data,false,signal);
function btn(text,run,after){
 const button=document.createElement('button');button.type='button';button.textContent=text;
 button.addEventListener('click',()=>perform(run).then(after));return button;
}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function item(title,body){const box=document.createElement('div');box.className='workspace-item';const strong=document.createElement('strong');strong.textContent=title;box.append(strong);if(body){const p=document.createElement('p');p.textContent=body;box.append(p);}return box;}
function empty(target,text){const p=document.createElement('p');p.className='workspace-empty';p.textContent=text;target.append(p);}
async function perform(run,recovery=false,propagate=false){
 if(busy){if(propagate)throw Object.assign(Error('Another workspace operation is still finishing.'),{status:409});return;}
 if(uncertain&&!recovery){
  const message='Refresh workspace state and inspect existing items before repeating an uncertain operation.';
  say(message);window.tarvxProjectOrganization?.recovery(message);
  if(propagate)throw Object.assign(Error(message),{status:409,uploadOutcome:'uncertain'});
  return;
 }
 busy=true;updateEditorActions();
 try{return await run();}
 catch(error){
  if(error.uploadOutcome==='uncertain'||(error.uploadOutcome!=='no-workspace-write'&&(!error.status||error.status>=500))){
   uncertain=true;document.querySelectorAll('#workspace-active button:not([role=tab])').forEach(button=>button.disabled=true);
   $('workspace-response-save').disabled=true;
  }
  say(error.message);
  if(error.uploadOutcome!=='no-workspace-write')
   window.tarvxProjectOrganization?.recovery('Workspace state could not be confirmed. Refresh Projects and inspect existing items before repeating an operation.');
  if(propagate)throw error;
 }finally{busy=false;updateEditorActions();}
}
function pid(){return selectedProject;}
function hideEditors(){closeFileMenu(false);resetUpload();memoryPlan=null;['workspace-memory-editor','workspace-preview'].forEach(id=>$(id).hidden=true);}
function chatInert(value){[...document.querySelector('.chat-main').children].filter(n=>!n.matches('.chat-toolbar, dialog')).forEach(n=>n.inert=value);}
function layout(){
 const opened=!dialog.hidden,modal=opened&&narrow.matches;
 $('workspace-backdrop').hidden=!modal;dialog.setAttribute('role',modal?'dialog':'complementary');
 if(modal)dialog.setAttribute('aria-modal','true');else dialog.removeAttribute('aria-modal');
 if(opened){chatInert(modal);$('conversation-sidebar').inert=modal||(matchMedia('(max-width:700px)').matches?!document.body.classList.contains('sidebar-open'):document.body.classList.contains('sidebar-collapsed'));document.body.style.overflow=modal?'hidden':'';}
}
function closePanel(focus=true){
 if(dialog.hidden)return;panelVersion++;hideEditors();dialog.hidden=true;document.body.classList.remove('workspace-open');$('workspace-backdrop').hidden=true;
 chatInert(false);$('conversation-sidebar').inert=matchMedia('(max-width:700px)').matches?!document.body.classList.contains('sidebar-open'):document.body.classList.contains('sidebar-collapsed');
 document.body.style.overflow=document.body.classList.contains('sidebar-open')?'hidden':'';launch.setAttribute('aria-expanded','false');
 document.querySelector('.tools-launcher').append($('tools-run-indicator'));
 if(focus){const target=[returnFocus,$('account-trigger'),$('sidebar-toggle'),$('tools-toggle')].find(n=>n?.isConnected&&!n.closest('[inert],[hidden]')&&n.getClientRects().length);target?.focus({preventScroll:true});}
 window.dispatchEvent(new Event('resize'));
}
async function open(v='memory',project=null){
 if(window.tarvxTourActive||document.querySelector('dialog[open]'))return;
 returnFocus=document.activeElement;window.tarvxTools?.close(false);
 if(document.body.classList.contains('sidebar-open'))$('sidebar-close')?.click();
 panelVersion++;const version=panelVersion;
 view=project?'projects':(v==='files'?'files':v==='personal'?'personal':'memory');selectedProject=project;projectTab=v==='files'?'files':'memory';hideEditors();['projects','memory','files'].forEach(id=>$('workspace-'+id).hidden=true);$('workspace-title').textContent=project?'Project details':'Memory';$('workspace-project-label').hidden=!project;$('workspace-project-icon').toggleAttribute('hidden',!project);dialog.dataset.projectId=project||'';dialog.hidden=false;document.body.classList.add('workspace-open');launch.setAttribute('aria-expanded','true');
 $('workspace-run-slot').append($('tools-run-indicator'));layout();$('workspace-close').focus({preventScroll:true});
 if(!available){say('Workspace is inactive or its availability could not be confirmed. Ordinary chat remains available.');return;}say('Loading workspace…');await loadOverview();if(version!==panelVersion)return;await render();if(version===panelVersion)say(uploadRecovery?.message||(uncertain?'Refresh and inspect existing items before repeating a save.':''));
}
window.addEventListener('resize',layout);
new MutationObserver(()=>{if(!dialog.hidden&&(window.tarvxTourActive||document.querySelector('dialog[open]')))closePanel(false);}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
document.addEventListener('tarvx-chat-updated',()=>{const current=cid();if(current===boundCid)return;boundCid=current;clearAttachment();hideEditors();if(available&&!dialog.hidden&&!busy)perform(async()=>{await loadOverview();await render();});});
document.addEventListener('sidebar-state-changed',()=>{if(narrow.matches&&document.body.classList.contains('sidebar-open'))closePanel(false);});
document.addEventListener('keydown',event=>{
 if(dialog.hidden||document.querySelector('dialog[open]')||event.defaultPrevented)return;
 if(event.key==='Escape'){event.preventDefault();closePanel();}
 if(event.key==='Tab'&&narrow.matches){const nodes=[...dialog.querySelectorAll('button, select, input, textarea, summary, a[href]')].filter(n=>!n.disabled&&n.getClientRects().length);const first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
});
async function loadOverview(){
 if(overviewPending)return overviewPending;
 const context=cid(),controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),10000);
 overviewPending=(async()=>{
 try{
 const result=await api('/workspace/action',{action:'overview',...(context?{cid:context}:{})},false,controller.signal);
 if(context!==cid()){overviewPending=null;return loadOverview();}
 overview=result;overviewCid=context;
 if(attachment&&attachment.project!== (overview.project_id||null)){
  if(attachment.fileProject)clearAttachment();
  else{attachment.project=overview.project_id||null;renderAttachment();}
 }
 window.tarvxSidebarProjects?.update(overview);window.tarvxProjectOrganization?.update(overview);if(!uncertain)window.tarvxProjectOrganization?.recovered();
 }catch(error){window.tarvxSidebarProjects?.notice('Projects could not be refreshed. Existing chats remain available.');window.tarvxProjectOrganization?.recovery('Projects could not be refreshed. Existing chats remain available.');throw error;}
 })();
 try{return await overviewPending;}finally{clearTimeout(deadline);overviewPending=null;}
}
function validMemoryText(field){
 const value=field.value;
 return Boolean(value.trim())&&value.length<=field.maxLength&&!value.includes('\0');
}
function updateMemorySave(){
 if(!memoryPlan)return;
 memorySave.disabled=busy||uncertain||!validMemoryText(memoryTitle)||!validMemoryText(memoryContent);
 $('workspace-project-title-count').textContent=memoryTitle.value.length+' / '+memoryTitle.maxLength;
 $('workspace-project-content-count').textContent=memoryContent.value.length+' / '+memoryContent.maxLength;
}
const memoryCategory=$('workspace-memory-category');
const indexOnUpload=$('workspace-index-on-upload');
const personalCategories={personal_info:'Personal information',preference:'Personal preference',general_instruction:'General instruction'};
const projectCategories={legacy:'Uncategorized',project_instruction:'Project instruction',project_fact:'Project fact',confirmed_decision:'Confirmed decision',project_workflow:'Project workflow'};
const categorized=scope=>Boolean(memoryCategory&&(scope.personal||scope.project_id));
function editMemory(scope,entry=null){
 if(!scope.cid&&!scope.project_id&&!scope.personal){say('Open or start a saved conversation first.');return;}
 const editor=$('workspace-memory-editor'),project=Boolean(scope.project_id);
 memoryPlan={scope,entry};
 if(project)$('workspace-project-memory-list').before(editor);
 else $('workspace-memory-list').before(editor);
 $('workspace-memory-heading').textContent=entry?'Edit memory':'Add memory';
 $('workspace-memory-content-label').textContent=project?'Exact memory content':'Memory';
 memoryTitle.value=entry?.title||'';memoryContent.value=entry?.content||'';
 if(memoryCategory){const categories=scope.personal?personalCategories:projectCategories;$('workspace-memory-category-label').hidden=!categorized(scope);memoryCategory.replaceChildren(...Object.entries(categories).map(([k,v])=>option(k,v)));if(entry?.category in categories)memoryCategory.value=entry.category;}
 memorySave.disabled=uncertain;
 editor.hidden=false;updateMemorySave();memoryTitle.focus();
}
function hasMemorySource(value){
 if(typeof value==='string')return value.trim().length>0;
 if(value&&typeof value==='object')return Object.values(value).some(hasMemorySource);
 return value!==null&&value!==undefined;
}
async function memories(target,scope){
 target.replaceChildren();if(!scope.cid&&!scope.project_id&&!scope.personal){empty(target,'Open or start a saved conversation to manage its private chat memory.');return;}
 const project=Boolean(scope.project_id);
 if(project){$('workspace-project-memory-count').textContent='Memory entries';$('workspace-project-memory-add').disabled=true;}
 const version=panelVersion,data=await action({action:categorized(scope)?'assistant_memory_list':'memories',...scope});
 let indexEntries=null;if(categorized(scope)){try{indexEntries=(await action({action:'assistant_memory_index_list'})).entries||[];}catch(_){indexEntries=null;}}
 if(version!==panelVersion)return;
 if(project){
  $('workspace-project-memory-count').textContent='Memory entries · '+data.entries.length+' / 12';
  $('workspace-project-memory-add').disabled=data.entries.length>=12;
  $('workspace-project-memory-add').dataset.ineligible=String(data.entries.length>=12);
 }
 if(!data.entries.length)empty(target,'No memories yet.');
 data.entries.forEach(m=>{
  const box=item(m.title,m.content);
  if(categorized(scope)){const detail=document.createElement('small');detail.textContent=(scope.personal?personalCategories:projectCategories)[m.category]||'Uncategorized';box.append(detail);}
  if(hasMemorySource(m.source)){const details=document.createElement('small');details.textContent='Source: '+JSON.stringify(m.source);box.append(details);}
  const edit=btn('Edit',()=>{closeFileMenu(true);editMemory(scope,m);});
  const remove=btn('Delete',async()=>{closeFileMenu(true);if(!confirm('Delete this scoped memory entry?'))return;await action({action:categorized(scope)?'assistant_memory_delete':'memory_delete',...scope,id:m.id,...(categorized(scope)?{version:m.version,nonce:nonce()}: {})});await render();say('Memory deleted.');});
  const indexEntry=indexEntries?.find(e=>e.memory_id===m.id&&e.memory_version===m.version);
  let indexRetry=null,indexRevoke=null;
  if(categorized(scope)&&m.category!=='legacy'){
   const detail=document.createElement('small');detail.textContent=indexEntries===null?'Memory index status unavailable':indexEntry?'Index: '+indexEntry.state:'Not indexed';box.append(detail);
   if(indexEntries!==null&&(!indexEntry||indexEntry.state!=='ready'))indexRetry=btn(indexEntry?'Retry indexing':'Index memory…',async()=>{if(!indexEntry&&!confirm('Index this exact memory revision using the persistent Gemini indexing permission in your profile?'))return;const r=await action({action:'assistant_memory_index_retry',id:m.id,version:m.version});await render();say('Memory index: '+r.state);});
   if(indexEntry)indexRevoke=btn('Revoke memory index',async()=>{if(!confirm('Remove this memory index? The saved memory remains.'))return;await action({action:'assistant_memory_index_revoke',id:m.id});await render();say('Memory index revoked.');});
  }
  const historical=categorized(scope)?btn('History',async()=>{const data=await action({action:'assistant_memory_history',...scope,id:m.id});const history=document.createElement('div');history.className='workspace-item';history.append(item('Previous revisions',data.revisions.length?'Choose a previous value to restore through a new revision.':'No previous revisions.'));for(const rev of data.revisions){const old=item('Revision '+rev.version,rev.content);old.append(btn('Restore',()=>editMemory(scope,{...m,title:rev.title,content:rev.content,category:rev.category})));history.append(old);}box.append(history);}):null;
  if(project){
   box.classList.add('project-memory-row');
   const heading=document.createElement('div');heading.className='project-memory-entry-heading';
   const menu=actionMenu(box,m.title,'memory-'+m.id,'Memory');
   heading.append(box.firstElementChild,menu.button);box.prepend(heading);
   menu.panel.append(edit,remove);if(historical)menu.panel.append(historical);if(indexRetry)menu.panel.append(indexRetry);if(indexRevoke)menu.panel.append(indexRevoke);box.append(menu.panel);
  }else {box.append(edit,remove);if(historical)box.append(historical);if(indexRetry)box.append(indexRetry);if(indexRevoke)box.append(indexRevoke);}
  target.append(box);
 });
}
let openFileMenu=null;
function closeFileMenu(focus=false){if(!openFileMenu)return;const current=openFileMenu;openFileMenu=null;current.panel.hidden=true;current.button.setAttribute('aria-expanded','false');if((focus||current.panel.contains(document.activeElement))&&current.button.isConnected)current.button.focus({preventScroll:true});}
function actionMenu(row,name,id,label){
 const button=document.createElement('button');button.type='button';button.className='common-file-trigger';button.textContent='⋯';button.setAttribute('aria-label','Actions for '+name);button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','workspace-actions-'+id);
 const panel=document.createElement('div');panel.className='common-file-actions';panel.id='workspace-actions-'+id;panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-label',label+' actions for '+name);
 function show(last=false){closeFileMenu(false);panel.hidden=false;button.setAttribute('aria-expanded','true');openFileMenu={row,button,panel};const nodes=[...panel.querySelectorAll('button:not(:disabled),a[href]')];(last?nodes.at(-1):nodes[0])?.focus();}
 button.onclick=()=>{if(openFileMenu?.button===button)closeFileMenu(true);else show();};
 row.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&openFileMenu?.row===row){event.preventDefault();event.stopPropagation();closeFileMenu(true);return;}
  if(event.target===button&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();show(event.key==='ArrowUp');return;}
  if(panel.hidden||!panel.contains(event.target))return;
  const nodes=[...panel.querySelectorAll('button:not(:disabled),a[href]')],index=nodes.indexOf(document.activeElement);let next=null;
  if(event.key==='ArrowDown')next=nodes[(index+1)%nodes.length];if(event.key==='ArrowUp')next=nodes[(index-1+nodes.length)%nodes.length];if(event.key==='Home')next=nodes[0];if(event.key==='End')next=nodes.at(-1);
  if(next){event.preventDefault();next.focus();}
 });
 row.addEventListener('focusout',()=>setTimeout(()=>{if(openFileMenu?.row===row&&!row.contains(document.activeElement))closeFileMenu(false);},0));
 return {button,panel};
}
document.addEventListener('click',event=>{if(openFileMenu&&!openFileMenu.row.contains(event.target))closeFileMenu(false);});
function fileSize(bytes){return bytes<1024?bytes+' B':bytes<1024*1024?(bytes/1024).toFixed(1)+' KiB':(bytes/(1024*1024)).toFixed(1)+' MiB';}
function documentValidation(file){
 if(!/\.(txt|md|markdown|csv|json|py|js|java|pdf|docx)$/i.test(file.name))return 'Unsupported file type. See File types and limits.';
 if(!file.size)return 'This file is empty.';
 if(file.size>maxFileSize)return 'Choose a file up to 5 MiB.';
 return '';
}
function currentUploadScope(){
 if(dialog.hidden)return undefined;
 if(view==='files')return null;
 if(view==='projects'&&projectTab==='files')return pid();
}
const uploadAdd=project=>$(project===null?'workspace-common-upload-add':'workspace-project-upload-add');
function resetUpload(){
 uploadSelection=pickerScope=null;
 commonPicker.value='';
 commonEditor.hidden=true;
 commonSave.disabled=true;
}
function updateEditorActions(){
 updateMemorySave();
 const project=currentUploadScope(),selected=uploadSelection;
 if(project!==undefined)uploadAdd(project).disabled=uncertain||busy;
 commonSave.disabled=busy||uncertain||!selected||project!==selected.project||Boolean(documentValidation(selected.file));
 commonReplace.disabled=commonCancel.disabled=busy||uncertain;
}
function showUploadSelection(message){
 if(!uploadSelection)return;
 const {file}=uploadSelection;
 $('workspace-common-upload-name').textContent=file.name;
 $('workspace-common-upload-size').textContent=fileSize(file.size);
 $('workspace-common-upload-status').textContent=documentValidation(file)||message||'';
 commonEditor.hidden=false;
 updateEditorActions();
}
function pickUpload(){
 const project=currentUploadScope();
 if(project===undefined||busy||uncertain)return;
 pickerScope={project,version:panelVersion};
 commonPicker.value='';
 commonPicker.click();
}
function restoreFileFocus(target,id,project){
 if(dialog.hidden||currentUploadScope()!==project)return;
 const trigger=[...target.querySelectorAll('.common-file-trigger')].find(b=>b.closest('[data-file-id]').dataset.fileId===id);
 if(document.activeElement===document.body||document.activeElement.closest('[hidden]'))(trigger||uploadAdd(project)).focus({preventScroll:true});
}
async function files(target,project){
 closeFileMenu(false);target.replaceChildren();
 const version=panelVersion,data=await action({action:'files',project_id:project},AbortSignal.timeout(15000));
 let knowledge=[];if(indexOnUpload){try{knowledge=(await action({action:'assistant_knowledge_list'})).files||[];}catch(_){knowledge=null;}}
 if(version!==panelVersion)return;
 if(!data.files.length)empty(target,'No files yet.');
 data.files.forEach(f=>{
 const common=project===null,attachLabel=common?'Use once with AI…':'Attach to chat';
  const box=document.createElement('div');box.className='workspace-item common-file-row';box.dataset.fileId=f.id;
  const heading=document.createElement('div');heading.className='common-file-heading';const icon=document.createElement('span');icon.className='common-file-icon';icon.textContent='▤';icon.setAttribute('aria-hidden','true');const name=document.createElement('strong');name.textContent=f.name;name.title=f.name;
  const metadata=document.createElement('p');metadata.className='common-file-meta';metadata.textContent=fileSize(f.size)+' · '+(f.state==='ready'?'Ready':f.state==='uploading'?'Upload pending':'Deletion pending');
  const info=document.createElement('div');info.className='common-file-info';info.append(name,metadata);
  const indexed=knowledge?.find(k=>k.file_id===f.id&&k.file_version===f.version);if(indexOnUpload){const note=document.createElement('small');note.textContent=knowledge===null?'Knowledge status unavailable':indexed?'Index: '+indexed.state:'Not authorized for persistent indexing';info.append(note);}
  const menu=actionMenu(box,f.name,'file-'+f.id,'File');heading.append(icon,info,menu.button);box.append(heading);
  if(f.state==='ready'&&!f.extractable){const note=document.createElement('p');note.className='common-file-note';note.textContent=f.reason||'Text extraction is unavailable.';box.append(note);}
  if(f.state==='ready'&&f.extractable&&(!cid()||(!common&&project!==overview.project_id))){const note=document.createElement('p');note.className='common-file-note';note.textContent=common?'Open a saved chat to use this file with AI.':'Open a conversation in this project to attach this file.';box.append(note);}
  const controls=menu.panel;box.append(controls);
 if(f.state!=='ready')empty(box,f.state==='uploading'?'Upload pending or uncertain. Ask the operator to reconcile it before retrying or cleanup.':'Deletion pending. Access is disabled; retry Delete on this same file after checking Storage.');
 const operation=(label,run)=>btn(label,()=>{
  closeFileMenu(true);return run();
 },()=>{if(!document.querySelector('dialog[open]'))restoreFileFocus(target,f.id,project);});
 if(f.state==='ready'){
  controls.append(operation('Preview',async()=>{const version=panelVersion,p=await api('/workspace/file/'+f.id+'?preview=1');if(version!==panelVersion)return;target.parentElement.append($('workspace-preview'));$('workspace-file-preview').textContent=p.text||p.reason;$('workspace-preview').hidden=false;$('workspace-file-preview').focus();}));
  const a=document.createElement('a');a.textContent='Download';a.href='/workspace/file/'+f.id;a.className='workspace-download';a.addEventListener('click',()=>closeFileMenu(true));controls.append(a);
  controls.append(operation('Rename',async()=>{const name=prompt('Display filename (keep its extension)',f.name);if(name){await action({action:'file_rename',id:f.id,version:f.version,name});if(attachment?.id===f.id){attachment.changed=true;renderAttachment();}await render();say('File renamed.');}}));
  const use=operation(attachLabel,()=>stageFile(f,project));
  if(!f.extractable||!cid()||(project&&project!==overview.project_id)){use.disabled=true;use.dataset.ineligible='true';use.title=!f.extractable?(f.reason||'Text extraction is unavailable.'):'Open a saved chat in this scope first.';}
  controls.append(use);
  if(indexOnUpload&&f.extractable&&knowledge!==null){
   if(!indexed){controls.append(operation('Index for assistant…',async()=>{if(!confirm('Authorize persistent indexing of this exact file version? Extracted text may be sent to the selected Gemini credential. This is separate from Use once with AI.'))return;const r=await action({action:'assistant_knowledge_index',file_id:f.id,version:f.version,consent:true});await render();say('Index status: '+r.state);}));}
   else{if(indexed.state!=='ready')controls.append(operation('Retry indexing',async()=>{const r=await action({action:'assistant_knowledge_retry',file_id:f.id,version:f.version});await render();say('Index status: '+r.state);}));controls.append(operation('Revoke persistent indexing',async()=>{if(!confirm('Revoke persistent indexing and remove the stored index for this file?'))return;await action({action:'assistant_knowledge_revoke',file_id:f.id});await render();say('Persistent index revoked.');}));}
  }
 }else{
  for(const label of ['Preview','Download','Rename',attachLabel]){const unavailable=document.createElement('button');unavailable.type='button';unavailable.textContent=label;unavailable.disabled=true;unavailable.dataset.ineligible='true';unavailable.title='Unavailable while this file operation is pending. See the visible recovery guidance.';controls.append(unavailable);}
 }
 controls.append(operation('Delete',async()=>{if(!confirm('Disable access and delete this private file? Pending failures may require repeating Delete on this same file.'))return;if(attachment?.id===f.id)clearAttachment();await api('/workspace/file/'+f.id+'/delete',{});await render();say('File deleted.');}));target.append(box);
 });
}
async function render(){
 if(dialog.hidden)return;
 closeFileMenu(false);updateEditorActions();
 ['projects','memory','files'].forEach(v=>$('workspace-'+v).hidden=view!==v&&!(v==='memory'&&view==='personal'));
 $('workspace-general-nav').hidden=view==='projects';
 document.querySelectorAll('[data-workspace-view]').forEach(tab=>tab.setAttribute('aria-pressed',String(view===tab.dataset.workspaceView)));
 $('workspace-chat-memory-add').disabled=view!=='personal'&&!cid();
 if($('workspace-chat-memory-label'))$('workspace-chat-memory-label').textContent=view==='personal'?'Personal Memory':'Chat Memory';
 const project=overview.projects.find(p=>p.id===pid());
 const title=$('workspace-title');
 title.textContent=view==='projects'?(project?.name||'Project unavailable'):'Memory';
 title.title=view==='projects'?title.textContent:'';
 if(view==='projects'){
 $('workspace-project-empty').hidden=!!project;$('workspace-project-content').hidden=!project;
 if(!project)return;
 for(const tab of projectTabs){
  const selected=tab.dataset.projectTab===projectTab;
  tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
  $(tab.getAttribute('aria-controls')).hidden=!selected;
 }
 if(projectTab==='memory')await memories($('workspace-project-memory-list'),{project_id:project.id});
 else{
  $('workspace-project-upload-slot').append($('workspace-upload-controls'));
  await files($('workspace-project-file-list'),project.id);
 }
 }else if(view==='memory'||view==='personal')await memories($('workspace-memory-list'),view==='personal'?{personal:true}:{cid:cid()});
 else{
  $('workspace-common-upload-slot').append($('workspace-upload-controls'));
  await files($('workspace-file-list'),null);
 }
}
async function finishRecovery(){
 const recovery=uploadRecovery;
 if(recovery&&(dialog.hidden||currentUploadScope()!==recovery.project)&&
    (recovery.project===null||overview.projects.some(project=>project.id===recovery.project))){
  await action({action:'files',project_id:recovery.project},AbortSignal.timeout(15000));
 }
 if(uncertain)resetUpload();
 if(recovery?.project===null)recordCommonRecovery(false);
 uncertain=false;
 uploadRecovery=null;
 return recovery?'Refreshed. Inspect '+recovery.destination+' before repeating the upload.':
  'Refreshed. Inspect listed items before repeating an uncertain operation.';
}
function revokeGrant(token){
 if(token)api('/workspace/action',{action:'grant_revoke',id:token},false,undefined,true).catch(()=>{});
}
function clearAttachment(){
 attachment=null;attachmentMessage='';renderAttachment();
}
function recipientPlan(){
 const order=chatPageConfig.globalRouting?.order;
 if(!order?.length||order.some(id=>!chatPageConfig.modelCatalog[id]))return null;
 const routing=chatPageConfig.globalRouting.revision,credentials=chatPageConfig.keySettingsRevision;
 return {order:[...order],routing,credentials,signature:JSON.stringify([cid(),attachment?.project,
  attachment?.id,attachment?.version,routing,credentials,order])};
}
function attachmentReady(){
 if(window.tarvxComposerAttachments?.blocksSend())return false;
 if(!attachment)return true;
 const plan=recipientPlan();
 return available&&!uncertain&&!attachment.changed&&attachment.cid===cid()&&Boolean(plan)&&
  attachment.acceptedPlan===plan.signature;
}
async function prepareGrant(file,prompt,isCurrent){
 const plan=recipientPlan();
 if(file!==attachment||!attachmentReady())return null;
 const started=Date.now();
 let result;
 try{
  result=await api('/workspace/grant',{cid:file.cid,file_id:file.id,expected_file_version:file.version,
   expected_project_id:file.project,prompt,order:plan.order,consent:true,
   routing_revision:plan.routing,credential_revision:plan.credentials},false,AbortSignal.timeout(15000));
 }catch(error){
  if(attachment===file){
   if(error.code==='file_changed')file.changed=true;
   attachmentMessage=error.status&&error.status<500?error.message:'File access could not be confirmed. Try Send again.';
   renderAttachment();
  }
  return null;
 }
 const expires=started+Math.min(result?.expires_in,300)*1000;
 if(typeof result?.grant!=='string'||!result.grant||!Number.isFinite(expires)||expires<=Date.now()||
    result.revision!==plan.credentials||result.routing_revision!==plan.routing||
    JSON.stringify(result.order)!==JSON.stringify(plan.order)){
  if(typeof result?.grant==='string')revokeGrant(result.grant);
  if(attachment===file){attachmentMessage='File access could not be confirmed. Try Send again.';renderAttachment();}
  return null;
 }
 if(!isCurrent()||attachment!==file||!attachmentReady()||recipientPlan()?.signature!==plan.signature){
  revokeGrant(result.grant);
  return null;
 }
 return result.grant;
}
const chipName=document.createElement('strong'),chipStatus=document.createElement('span');
const chipIcon=document.createElement('span'),chipMeta=document.createElement('span');
const nameWrap=document.createElement('div'),nameTip=document.createElement('span');
const chipNote=$('attachment-send-notice'),acceptPlan=$('attachment-accept-plan');
chipIcon.textContent='▤';chipIcon.className='workspace-attachment-icon';chipIcon.setAttribute('aria-hidden','true');
chipName.className='workspace-attachment-name';
nameWrap.className='workspace-attachment-filename';
nameTip.className='workspace-attachment-filename-tip';nameTip.setAttribute('aria-hidden','true');
nameWrap.append(chipName,nameTip);
function updateFilenameTooltip(){
 const clipped=chipName.clientWidth>0&&chipName.scrollWidth>chipName.clientWidth;
 nameWrap.toggleAttribute('data-truncated',clipped);
 if(clipped)chipName.tabIndex=0;
 else chipName.removeAttribute('tabindex');
}
new ResizeObserver(updateFilenameTooltip).observe(chipName);
chipMeta.className='workspace-attachment-meta';
chipStatus.className='workspace-attachment-status';chipStatus.setAttribute('role','status');
const chipDetails=document.createElement('div');chipDetails.className='workspace-attachment-details';
chipDetails.append(chipMeta,chipStatus);
const removeAttachment=document.createElement('button');
removeAttachment.type='button';
removeAttachment.className='workspace-attachment-remove';
removeAttachment.textContent='×';removeAttachment.setAttribute('aria-label','Remove');removeAttachment.title='Remove attachment';
removeAttachment.onclick=()=>{clearAttachment();composer.focus();};
acceptPlan.onclick=()=>{
 const plan=recipientPlan();
 if(!attachment||!plan||attachment.changed||modelSettingsBlockReason()||window.tarvxChat.state().busy)return;
 attachment.acceptedPlan=plan.signature;
 attachmentMessage='';
 renderAttachment();
 composer.focus({preventScroll:true});
};
function renderAttachment(){
 indicator.hidden=!attachment;
 if(!attachment){
  indicator.replaceChildren();
  acceptPlan.hidden=true;
  chipNote.hidden=true;chipNote.textContent='';
 }
 else{
  const plan=recipientPlan(),modelBlocked=Boolean(modelSettingsBlockReason());
  const changed=Boolean(plan&&attachment.acceptedPlan!==plan.signature);
  const chatState=window.tarvxChat.state();
  const ready=attachmentReady()&&!modelBlocked&&!chatState.blocked&&!chatState.busy&&!window.tarvxAutomationActive;
  if(!indicator.childElementCount)indicator.append(chipIcon,nameWrap,chipDetails,removeAttachment);
  if(chipName.textContent!==attachment.name){
   chipName.textContent=nameTip.textContent=attachment.name;
  }
  const type=attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase()||'Document';
  const metadata=type+(Number.isSafeInteger(attachment.size)&&attachment.size>0?' · '+fileSize(attachment.size):'');
  if(chipMeta.textContent!==metadata)chipMeta.textContent=metadata;
  updateFilenameTooltip();
  const state=attachment.changed?'File changed. Attach it again.':preparingAttachment?'Preparing file access…':
   routingStale||!plan?'Checking recipient settings':modelBlocked?'Recipient settings need attention':changed?'Attachment plan changed':
   ready?'Ready to send':'File attached';
  if(chipStatus.textContent!==state)chipStatus.textContent=state;
  const showReview=changed&&!attachment.changed&&!modelBlocked;
  if(showReview&&acceptPlan.hidden)$('route-details').open=true;
  acceptPlan.hidden=!showReview;
  acceptPlan.disabled=chatState.busy;
  chipNote.textContent=attachmentMessage;chipNote.hidden=!attachmentMessage;
 }
 renderComposerRecipients();
 updateManualSendButton();
}
function stageFile(file,project){
 if(!cid()||file.state!=='ready'||!file.extractable||!Number.isInteger(file.version)||
    (project&&project!==overview.project_id)||window.tarvxChat.state().busy)return false;
 attachment={id:file.id,name:file.name,size:file.size,version:file.version,cid:cid(),fileProject:project,
  project:overview.project_id||null,acceptedPlan:null,changed:false};
 if(!routingNeedsReload&&!editorHasChanges()&&chatPageConfig.globalRouting?.key_revision===chatPageConfig.keySettingsRevision){
  attachment.acceptedPlan=recipientPlan()?.signature;
 }
 attachmentMessage='';
 closePanel(false);renderAttachment();
 composer.focus({preventScroll:true});
 return true;
}
for(const event of ['tarvx-routing-settings-changed','tarvx-key-settings-changed','tarvx-routing-editor-changed',
 'tarvx-conversation-send-state','tarvx-chat-request-state']){
 document.addEventListener(event,()=>{if(attachment)renderAttachment();});
}
async function organize(data){
 return perform(async()=>{if(!available)throw Object.assign(Error('Workspace is inactive or unavailable.'),{status:503});
 const result=await action(data);hideEditors();await loadOverview();if(!dialog.hidden)await render();return result;},false,true);
}
async function refreshProjects(recovery=false){return perform(async()=>{
 if(!available&&recovery)await checkAvailability();
 if(!available)throw Object.assign(Error('Workspace is inactive or unavailable. Verify its approved activation.'),{status:503});
 await loadOverview();
 document.querySelectorAll('#workspace-active button:not([data-ineligible=true])').forEach(b=>b.disabled=false);
 if(!dialog.hidden)await render();
 const message=await finishRecovery();attachmentMessage='';renderAttachment();responseButtons();
 window.tarvxProjectOrganization?.recovered();say(message);
},recovery,true);}
async function startProject(project){return perform(async()=>{if(window.tarvxChat.state().busy||window.tarvxChat.state().unknown||window.tarvxAutomationActive)throw Object.assign(Error('Finish or resolve the active send first.'),{status:409});const r=await api('/workspace/start-chat',{project_id:project});location.href='/?conversation_id='+r.conversation_id;},false,true);}
async function uploadFile(file,project,signal,progress=()=>{}){
 if(!file.size||file.size>maxFileSize)throw Object.assign(Error('Choose a nonempty file no larger than 5 MiB.'),{status:400});
 const noWrite=(error,retryUpload=false)=>Object.assign(error,{uploadOutcome:'no-workspace-write',retryUpload});
 const canceled=()=>noWrite(Object.assign(Error('Upload canceled.'),{status:409}));
 let plan;
 try{
  // This endpoint only signs a fresh temporary path. Without a response the
  // browser cannot PUT bytes or complete the upload.
  plan=await api('/workspace/upload-url',{name:file.name,project_id:project},false,signal);
  if(!plan?.upload_url||!plan.id||!plan.mime||!plan.publishable_key)
   throw Error('The upload link was incomplete.');
 }catch(error){
  if(signal?.aborted)throw canceled();
  const retry=!error.status||error.status>=500;
  const message=!error.status?'Upload link could not be confirmed. No file was sent.':error.message;
  throw noWrite(Object.assign(Error(message),{status:error.status}),retry);
 }
 let completionSubmitted=false;
 try{
  signal?.throwIfAborted();
  progress('Uploading…');
  const response=await fetch(plan.upload_url,{method:'PUT',headers:{'Content-Type':plan.mime,'apikey':plan.publishable_key},body:file,cache:'no-store',signal});
  if(!response.ok)throw Object.assign(Error('Private Storage rejected the upload.'),{status:response.status});
  signal?.throwIfAborted();
  progress('Processing…');
  completionSubmitted=true;
  const result=(await api('/workspace/upload-complete',{id:plan.id,name:file.name,project_id:project,nonce:nonce()},false,signal)).file;
  if(result?.state!=='ready'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(result.id))
   throw Error('File completion was not confirmed.');
  return result;
 }catch(error){
  if(completionSubmitted){
   if(!error.status||error.status===409||error.status>=500)error.uploadOutcome='uncertain';
   throw error;
  }
  const result=await api('/workspace/upload-abort',{id:plan.id},false,AbortSignal.timeout(8000),true).catch(()=>null);
  if(result?.discarded!==true)throw Object.assign(Error('Temporary upload cleanup was not confirmed.'),{uploadOutcome:'uncertain'});
  if(signal?.aborted)throw canceled();
  if(error.status&&error.status<500)throw noWrite(error,true);
  // A disconnected PUT might still be finishing. Do not retry automatically
  // or claim its temporary object was never written.
  throw Object.assign(Error('The Storage transfer was interrupted.'),{uploadOutcome:'uncertain'});
 }
}
async function attachmentProject(){
 await loadOverview();
 return overview.project_id||null;
}
async function stageCommon(file,expectedCid,isCurrent,expectedProject=null){
 await loadOverview();
 if(!isCurrent()||cid()!==expectedCid||(overview.project_id||null)!==expectedProject||!available||uncertain||window.tarvxChat.state().busy||window.tarvxChat.state().unknown)return false;
 return stageFile(file,null);
}
window.tarvxWorkspace={open:(v,p)=>perform(()=>open(v,p),true),close:closePanel,available:()=>available,organize,refreshProjects,startProject,attachmentReady,prepareGrant,revokeGrant,clearAttachment,renderAttachment,
 selection:()=>attachment,fileSize,
 readyForUpload:()=>available?Promise.resolve(true):checkAvailability(),
 attachmentProject, currentAttachmentProject:()=>overviewCid===cid()?(overview.project_id||null):undefined,
 hasAttachment:()=>attachment!==null,documentValidation,
 commonRecoveryPending,
 uploadCommon:async(file,signal,progress)=>{
  let storageStarted=false;
  try{
   const result=await perform(()=>uploadFile(file,null,signal,label=>{
    if(!storageStarted){
     recordCommonRecovery(true);
     storageStarted=true;
    }
    progress(label);
   }),false,true);
   recordCommonRecovery(false);
   return result;
  }catch(error){
   if(storageStarted&&error.uploadOutcome==='uncertain'&&!uploadRecovery){
    uploadRecovery={project:null,destination:'Common Dropbox',message:commonRecoveryMessage};
    say(commonRecoveryMessage);window.tarvxProjectOrganization?.recovery(commonRecoveryMessage);
   }else if(storageStarted&&error.uploadOutcome!=='uncertain')recordCommonRecovery(false);
   throw error;
  }
 },
 attachmentChat:(request,signal)=>api('/workspace/start-chat',{project_id:null,attachment_request_id:request},false,signal),
 commonFile:async id=>{
  await initialStatus;
  if(!available)throw Error('Common Dropbox is unavailable. Inspect the saved file when it is available again.');
  return (await action({action:'files',project_id:null},AbortSignal.timeout(15000))).files.find(file=>file.id===id);
 },
 stageCommon};
launch.onclick=()=>{
 $('account-menu').hidden=true;$('account-trigger').setAttribute('aria-expanded','false');
 perform(()=>open('memory'),true);
};
$('workspace-reload').onclick=()=>refreshProjects(true).catch(()=>{});
$('workspace-close').onclick=()=>closePanel();$('workspace-backdrop').onclick=()=>closePanel();
$('workspace-tools').onclick=()=>window.tarvxTools.open();
$('workspace-response-close').onclick=()=>$('workspace-response-dialog').close();
document.querySelectorAll('[data-workspace-view]').forEach(b=>b.onclick=()=>perform(async()=>{view=b.dataset.workspaceView;hideEditors();await render();}));
function selectProjectTab(tab){
 if(view!=='projects'||projectTab===tab.dataset.projectTab)return;
 return perform(async()=>{
  projectTab=tab.dataset.projectTab;
  panelVersion++;resetUpload();$('workspace-preview').hidden=true;
  await render();
 },true);
}
for(const tab of projectTabs){
 tab.onclick=()=>selectProjectTab(tab);
 tab.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||busy)return;
  event.preventDefault();
  const next=event.key==='Home'?projectTabs[0]:event.key==='End'?projectTabs.at(-1):projectTabs.find(other=>other!==tab);
  selectProjectTab(next);next.focus();
 });
}
$('workspace-project-memory-add').onclick=()=>editMemory({project_id:pid()});
$('workspace-chat-memory-add').onclick=()=>editMemory(view==='personal'?{personal:true}:{cid:cid()});
$('workspace-memory-cancel').onclick=()=>{
 const project=memoryPlan?.scope.project_id,entry=memoryPlan?.entry;
 $('workspace-memory-editor').hidden=true;memoryPlan=null;
 const trigger=project&&entry&&[...$('workspace-project-memory-list').querySelectorAll('.common-file-trigger')]
  .find(button=>button.getAttribute('aria-controls')==='workspace-actions-memory-'+entry.id);
 (trigger||$(project?'workspace-project-memory-add':'workspace-chat-memory-add')).focus();
};
for(const field of [memoryTitle,memoryContent])field.addEventListener('input',updateMemorySave);
memorySave.onclick=()=>{
 if(!memoryPlan||memorySave.disabled)return;
 return perform(async()=>{
  const {scope,entry}=memoryPlan;
  const result=await action({action:categorized(scope)?'assistant_memory_save':'memory_save',...scope,...(entry?{id:entry.id,version:entry.version}:{}),title:memoryTitle.value,content:memoryContent.value,nonce:nonce(),...(categorized(scope)?{category:memoryCategory.value}: {})});
  $('workspace-memory-editor').hidden=true;memoryPlan=null;await render();say((scope.cid?'Memory saved.':'Memory saved in its selected scope.')+(result.index_state?' Index: '+result.index_state+'.':''));
 });
};
for(const control of [$('workspace-common-upload-add'),$('workspace-project-upload-add'),commonReplace])control.onclick=pickUpload;
commonPicker.addEventListener('cancel',()=>{pickerScope=null;});
commonPicker.addEventListener('change',()=>{
 const file=commonPicker.files[0],scope=pickerScope;
 pickerScope=null;
 if(!file||!scope||scope.version!==panelVersion||scope.project!==currentUploadScope()||uncertain)return;
 uploadSelection={file,...scope};if(indexOnUpload)indexOnUpload.checked=false;
 say('');showUploadSelection();
 (commonSave.disabled?commonReplace:commonSave).focus();
});
commonCancel.onclick=()=>{
 const project=uploadSelection?.project;
 resetUpload();if(project!==undefined)uploadAdd(project).focus();
};
commonSave.onclick=async()=>{
 const selected=uploadSelection;
 if(!selected||commonSave.disabled||busy||uncertain||documentValidation(selected.file))return;
 const {file,project,version}=selected;
 if(version!==panelVersion||project!==currentUploadScope())return;
 const destination=project===null?'Common Dropbox':overview.projects.find(item=>item.id===project)?.name||'Project Dropbox';
 const indexRequested=Boolean(indexOnUpload?.checked);
 try{
  await perform(async()=>{
   showUploadSelection('Uploading privately…');
   const saved=await uploadFile(file,project,undefined,message=>{if(uploadSelection===selected)showUploadSelection(message);});
   let indexMessage='';if(indexRequested){try{const r=await action({action:'assistant_knowledge_index',file_id:saved.id,version:saved.version,consent:true});indexMessage=' Index: '+r.state+'.';}catch(_){indexMessage=' Indexing not confirmed; review the file index status before retrying.';}}
   if(uploadSelection===selected)resetUpload();
   if(version===panelVersion){
    await render();say('File uploaded.'+indexMessage);
   }
  },false,true);
  if(version===panelVersion)uploadAdd(project).focus({preventScroll:true});
 }catch(error){
  if(uncertain){
   uploadRecovery={project,destination,message:`Upload to ${destination} is uncertain. Refresh and inspect that Dropbox before retrying.`};
   say(uploadRecovery.message);window.tarvxProjectOrganization?.recovery(uploadRecovery.message);
  }
  if(uploadSelection===selected)showUploadSelection(error.message);
 }
};
$('workspace-response-dialog').addEventListener('close',()=>{if(!document.querySelector('dialog[open]'))(responseReturn?.isConnected?responseReturn:$('tools-toggle')).focus({preventScroll:true});});
$('workspace-preview-close').onclick=()=>{$('workspace-preview').hidden=true;};
window.addEventListener('pagehide',clearAttachment);
$('workspace-response-save').onclick=()=>perform(async()=>{try{await api('/workspace/response',{...responsePlan,destination:$('workspace-response-destination').value,title:$('workspace-response-name').value,nonce:nonce()});$('workspace-response-status').textContent='Saved.';$('workspace-response-save').disabled=true;}catch(e){$('workspace-response-status').textContent=e.message;$('workspace-response-save').disabled=!e.status||e.status>=500;}});
function responseButtons(){if(!available)return;(window.tarvxPreserveHistoryPosition|| (fn=>fn()))(()=>{document.querySelectorAll('.ai-message[id]').forEach(m=>{if(m.querySelector('.workspace-save-response'))return;const mid=m.id.replace('message-','');if(!/^[1-9][0-9]{0,18}$/.test(mid))return;const b=btn('Save to…',async()=>{const r=await api('/workspace/response',{cid:cid(),message_id:mid,preview:true});responseReturn=b;responsePlan={cid:cid(),message_id:mid,fingerprint:r.fingerprint,expected_project_id:r.project_id};$('workspace-response-content').value=r.content;$('workspace-response-status').textContent='';$('workspace-response-save').disabled=false;closePanel(false);window.tarvxTools?.close(false);$('workspace-response-dialog').showModal();});b.className='workspace-save-response';b.setAttribute('aria-label','Save response to…');b.title='Save response to…';b.innerHTML='<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a1 1 0 0 0-1 1v17l7-4 7 4v-8M19 3v6m-3-3h6"/></svg>';const actions=m.querySelector('.ai-message-actions')||m;actions.insertBefore(b,actions.querySelector('.read-aloud-button, .regeneration-controls')); });});}
const observer=new MutationObserver(responseButtons);observer.observe(document.querySelector('.chat'),{childList:true,subtree:true,attributes:true,attributeFilter:['id']});
// Save from the existing preview preserves format/mode/date/selected-group semantics.
for(const destination of ['project_dropbox','common_dropbox']){
 const b=btn(destination==='project_dropbox'?'Save to Project Dropbox':'Save to Common Dropbox',async()=>{
  if(!available||$('export-preview-download').disabled)throw Error('Activate workspaces and finish loading the export preview first.');
  const params=new URLSearchParams({format:previewFormat.value,mode:previewMode});appendExportDateParams(params);
  const body=new URLSearchParams({destination,nonce:nonce()});if(previewGroupIds!==null){body.set('selection','selected');previewGroupIds.forEach(id=>body.append('group_ids',id));}
  try{await api('/workspace/export/'+previewConversationId+'?'+params,body,true);$('export-preview-status').textContent='Saved to Dropbox.';}catch(e){$('export-preview-status').textContent=e.message;}b.dataset.wsPreview=String(previewVersion);b.disabled=true;
 });b.className='workspace-export';b.hidden=true;$('export-preview-download')?.after(b);
}
new MutationObserver(()=>{document.querySelectorAll('.workspace-export').forEach(b=>{b.disabled=$('export-preview-download').disabled||b.dataset.wsPreview===String(previewVersion);});}).observe($('export-preview-status'),{childList:true,subtree:true});
function checkAvailability(){
 if(availabilityPending)return availabilityPending;
 availabilityPending=api('/workspace/status',undefined,false,AbortSignal.timeout(10000)).then(result=>{
  available=result.available===true;
  active.hidden=!available;
  launch.querySelector('[data-workspace-launch-label]').textContent=available?'Memory':'Memory · inactive';
  document.querySelectorAll('.workspace-export').forEach(button=>button.hidden=!available);
  if(!available){
   window.tarvxSidebarProjects?.notice('Workspace inactive. Existing chats remain available.');
   window.tarvxProjectOrganization?.recovery('Workspace inactive. Refresh after verifying its approved activation.');
  }
  say(result.notice);
  return available;
 }).finally(()=>{availabilityPending=null;});
 return availabilityPending;
}
const initialStatus=checkAvailability().then(async ready=>{
 if(ready){responseButtons();await loadOverview();if(uploadRecovery)window.tarvxProjectOrganization?.recovery(uploadRecovery.message);}
}).catch(()=>{
 say('Workspace availability could not be confirmed. Ordinary chat remains available.');
 window.tarvxSidebarProjects?.notice('Workspace availability could not be confirmed. Existing chats remain available.');
 window.tarvxProjectOrganization?.recovery('Workspace availability could not be confirmed. Refresh Projects to check again.');
}).finally(()=>{
 // Archive has no project tree to announce layout settlement, but the
 // availability/recovery controls may still change sidebar height.
 if(chatPageConfig.sidebarView==='archived')document.dispatchEvent(new Event('sidebar-projects-settled'));
});
})();
