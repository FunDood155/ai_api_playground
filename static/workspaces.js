/* Private workspace UI. API ownership, scopes and one-send consent stay server-enforced. */
(()=>{'use strict';
const $=id=>document.getElementById(id), cid=()=>String($('conversation-id')?.value||'').trim()||null;
const dialog=$('workspace-dialog'),active=$('workspace-active'),status=$('workspace-status'),narrow=matchMedia('(max-width:1199px)');
let available=false,busy=false,uncertain=false,overview={projects:[],chats:[]},view='memory',selectedProject=null,memoryPlan=null,uploadPlan=undefined,responsePlan=null,returnFocus=null,responseReturn=null;
let boundCid=cid(),overviewPending=null;
let availabilityPending=null;
let attachment=null,review=null,expiryTimer,attachmentMessage='';
const composer=$('prompt-input'),indicator=$('workspace-attachment'),consentDialog=$('workspace-consent-dialog');
const consentCheck=$('workspace-file-consent'),consentSave=$('workspace-consent-save'),consentFeedback=$('workspace-consent-status');
const launch=$('workspace-launch');
const commonPicker=$('workspace-common-upload'),commonEditor=$('workspace-common-upload-editor');
const commonSave=$('workspace-common-upload-save'),commonReplace=$('workspace-common-upload-replace'),commonCancel=$('workspace-common-upload-cancel');
const memoryTitle=$('workspace-memory-title'),memoryContent=$('workspace-memory-content'),memorySave=$('workspace-memory-save');
const maxFileSize=5*1024*1024;
let commonSelection=null;
const nonce=()=>crypto.randomUUID();
function say(text){status.textContent=text;}
async function api(url,data,form=false,signal,keepalive=false){
 const options={cache:'no-store',...(signal?{signal}:{}),...(keepalive?{keepalive:true}:{})};
 if(data!==undefined){options.method='POST';options.headers={'X-CSRF-Token':chatPageConfig.csrfToken};options.body=form?data:JSON.stringify(data);if(!form)options.headers['Content-Type']='application/json';}
 const r=await fetch(url,options);let value;try{value=await r.json();}catch(_){throw Error('Operation could not be confirmed. Inspect existing items before trying again.');}
 if(!r.ok)throw Object.assign(Error(value.error||'Workspace unavailable.'),{status:r.status});return value;
}
const action=data=>api('/workspace/action',data);
function btn(text,run){const b=document.createElement('button');b.type='button';b.textContent=text;b.addEventListener('click',()=>perform(run));return b;}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function item(title,body){const box=document.createElement('div');box.className='workspace-item';const strong=document.createElement('strong');strong.textContent=title;box.append(strong);if(body){const p=document.createElement('p');p.textContent=body;box.append(p);}return box;}
function empty(target,text){const p=document.createElement('p');p.className='workspace-empty';p.textContent=text;target.append(p);}
async function perform(run,recovery=false,propagate=false){if(busy){if(propagate)throw Object.assign(Error('Another workspace operation is still finishing.'),{status:409});return;}if(uncertain&&!recovery){const message='Refresh workspace state and inspect existing items before repeating an uncertain operation.';say(message);window.tarvxProjectOrganization?.recovery(message);if(propagate)throw Object.assign(Error(message),{status:409});return;}busy=true;updateEditorActions();if(consentDialog.open)syncConsent();try{return await run();}catch(e){if(!e.status||e.status>=500){uncertain=true;document.querySelectorAll('#workspace-active button').forEach(b=>b.disabled=true);$('workspace-response-save').disabled=true;}say(e.message);window.tarvxProjectOrganization?.recovery('Workspace state could not be confirmed. Refresh Projects and inspect existing items before repeating an operation.');if($('workspace-consent-dialog').open)$('workspace-consent-status').textContent=e.message;if(propagate)throw e;}finally{busy=false;updateEditorActions();if(consentDialog.open)syncConsent();}}
function pid(){return selectedProject;}
function hideEditors(){closeFileMenu(false);resetCommonUpload();memoryPlan=null;uploadPlan=undefined;['workspace-memory-editor','workspace-upload-editor','workspace-preview'].forEach(id=>$(id).hidden=true);}
function chatInert(value){[...document.querySelector('.chat-main').children].filter(n=>!n.matches('.chat-toolbar, dialog')).forEach(n=>n.inert=value);}
function layout(){
 const opened=!dialog.hidden,modal=opened&&narrow.matches;
 $('workspace-backdrop').hidden=!modal;dialog.setAttribute('role',modal?'dialog':'complementary');
 if(modal)dialog.setAttribute('aria-modal','true');else dialog.removeAttribute('aria-modal');
 if(opened){chatInert(modal);$('conversation-sidebar').inert=modal||(matchMedia('(max-width:700px)').matches?!document.body.classList.contains('sidebar-open'):document.body.classList.contains('sidebar-collapsed'));document.body.style.overflow=modal?'hidden':'';}
}
function closePanel(focus=true){
 if(dialog.hidden)return;closeFileMenu(false);resetCommonUpload();dialog.hidden=true;document.body.classList.remove('workspace-open');$('workspace-backdrop').hidden=true;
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
 view=project?'projects':(v==='files'?'files':'memory');selectedProject=project;hideEditors();['projects','memory','files'].forEach(id=>$('workspace-'+id).hidden=true);$('workspace-title').textContent=project?'Project details':'Memory';$('workspace-project-label').hidden=!project;dialog.dataset.projectId=project||'';dialog.hidden=false;document.body.classList.add('workspace-open');launch.setAttribute('aria-expanded','true');
 $('workspace-run-slot').append($('tools-run-indicator'));layout();$('workspace-close').focus({preventScroll:true});
 if(!available){say('Workspace is inactive or its availability could not be confirmed. Ordinary chat remains available.');return;}say('Loading workspace…');await loadOverview();if(project){if(!overview.projects.some(p=>p.id===project))throw Object.assign(Error('Project unavailable. Refresh and choose an owned project.'),{status:404});selectedProject=project;}await render();say('');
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
 overview=result;
 if(attachment&&attachment.project!== (overview.project_id||null)){
  if(attachment.fileProject)clearAttachment();
  else{attachment.project=overview.project_id||null;invalidateConsent();}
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
 if(memoryPlan?.scope.cid)memorySave.disabled=busy||uncertain||!validMemoryText(memoryTitle)||!validMemoryText(memoryContent);
}
function editMemory(scope,entry=null){
 if(!scope.cid&&!scope.project_id){say('Open or start a saved conversation first.');return;}
 const editor=$('workspace-memory-editor'),project=Boolean(scope.project_id);
 memoryPlan={scope,entry};
 if(project)$('workspace-project-memory-list').parentElement.append(editor);
 else $('workspace-memory-list').before(editor);
 $('workspace-memory-heading').textContent=project?'Project memory entry':entry?'Edit memory':'Add memory';
 $('workspace-memory-content-label').textContent=project?'Exact memory content':'Memory';
 memoryTitle.value=entry?.title||'';memoryContent.value=entry?.content||'';
 memorySave.disabled=uncertain;
 editor.hidden=false;updateMemorySave();memoryTitle.focus();
}
function editProjectUpload(project){uploadPlan=project;$('workspace-project-file-list').parentElement.append($('workspace-upload-editor'));$('workspace-upload-heading').textContent='Upload to selected Project Dropbox';$('workspace-upload-editor').hidden=false;$('workspace-upload').focus();}
function hasMemorySource(value){
 if(typeof value==='string')return value.trim().length>0;
 if(value&&typeof value==='object')return Object.values(value).some(hasMemorySource);
 return value!==null&&value!==undefined;
}
async function memories(target,scope){
 target.replaceChildren();if(!scope.cid&&!scope.project_id){empty(target,'Open or start a saved conversation to manage its private chat memory.');return;}
 const data=await action({action:'memories',...scope});if(!data.entries.length)empty(target,scope.cid?'No memories yet.':'No memories yet. Add only the context you want AI to use in this scope.');
 data.entries.forEach(m=>{const box=item(m.title,m.content);if(hasMemorySource(m.source)){const details=document.createElement('small');details.textContent='Source: '+JSON.stringify(m.source);box.append(details);}box.append(btn('Edit',()=>editMemory(scope,m)),btn('Delete',async()=>{if(!confirm('Delete this scoped memory entry?'))return;await action({action:'memory_delete',...scope,id:m.id});await render();say('Memory deleted.');}));target.append(box);});
}
let openFileMenu=null;
function closeFileMenu(focus=false){if(!openFileMenu)return;const current=openFileMenu;openFileMenu=null;current.panel.hidden=true;current.button.setAttribute('aria-expanded','false');if((focus||current.panel.contains(document.activeElement))&&current.button.isConnected)current.button.focus({preventScroll:true});}
function fileMenu(row,name,id){
 const button=document.createElement('button');button.type='button';button.className='common-file-trigger';button.textContent='⋯';button.setAttribute('aria-label','Actions for '+name);button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','common-actions-'+id);
 const panel=document.createElement('div');panel.className='common-file-actions';panel.id='common-actions-'+id;panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-label','File actions for '+name);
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
function resetCommonUpload(){
 commonSelection=null;
 commonPicker.value='';
 commonEditor.hidden=true;
 commonSave.disabled=true;
}
function updateEditorActions(){
 updateMemorySave();
 $('workspace-common-upload-add').disabled=uncertain||Boolean(busy&&commonSelection);
 commonSave.disabled=busy||uncertain||!commonSelection||Boolean(documentValidation(commonSelection));
 commonReplace.disabled=commonCancel.disabled=busy||uncertain;
}
function showCommonSelection(message){
 if(!commonSelection)return;
 $('workspace-common-upload-name').textContent=commonSelection.name;
 $('workspace-common-upload-size').textContent=fileSize(commonSelection.size);
 $('workspace-common-upload-status').textContent=documentValidation(commonSelection)||message||'';
 updateEditorActions();
 commonEditor.hidden=false;
}
function pickCommonFile(){
 if((busy&&commonSelection)||uncertain||dialog.hidden||view!=='files')return;
 commonPicker.value='';
 commonPicker.click();
}
function restoreFileFocus(id){const trigger=[...$('workspace-file-list').querySelectorAll('.common-file-trigger')].find(b=>b.closest('[data-file-id]').dataset.fileId===id);if(document.activeElement===document.body||document.activeElement.closest('[hidden]'))(trigger||$('workspace-common-upload-add')).focus({preventScroll:true});}
async function files(target,project){
 closeFileMenu(false);target.replaceChildren();const data=await action({action:'files',project_id:project});if(!data.files.length)empty(target,project===null?'No files yet.':'No files yet. Upload a document or save a complete AI response or conversation export here.');
 data.files.forEach(f=>{
 const common=project===null;let box,controls,menu;
 if(common){
  box=document.createElement('div');box.className='workspace-item common-file-row';box.dataset.fileId=f.id;
  const heading=document.createElement('div');heading.className='common-file-heading';const icon=document.createElement('span');icon.className='common-file-icon';icon.textContent='▤';icon.setAttribute('aria-hidden','true');const name=document.createElement('strong');name.textContent=f.name;name.title=f.name;
  const metadata=document.createElement('p');metadata.className='common-file-meta';metadata.textContent=fileSize(f.size)+' · '+(f.state==='ready'?'Ready':f.state==='uploading'?'Upload pending':'Deletion pending');
  const info=document.createElement('div');info.className='common-file-info';info.append(name,metadata);
  menu=fileMenu(box,f.name,f.id);heading.append(icon,info,menu.button);box.append(heading);
  if(f.state==='ready'&&!f.extractable){const note=document.createElement('p');note.className='common-file-note';note.textContent=f.reason||'Text extraction is unavailable.';box.append(note);}
  if(f.state==='ready'&&f.extractable&&!cid()){const note=document.createElement('p');note.className='common-file-note';note.textContent='Open a saved chat to use this file with AI.';box.append(note);}
  controls=menu.panel;box.append(controls);
 }else{box=item(f.name,`${f.size} bytes · ${f.state} · ${f.extractable?'Text extraction available':f.reason||'No AI text extraction'}`);controls=box;}
 if(f.state!=='ready')empty(box,f.state==='uploading'?'Upload pending or uncertain. Ask the operator to reconcile it before retrying or cleanup.':'Deletion pending. Access is disabled; retry Delete on this same file after checking Storage.');
 const operation=(label,run)=>btn(label,async()=>{if(common)closeFileMenu(true);await run();if(common&&!document.querySelector('dialog[open]'))restoreFileFocus(f.id);});
 if(f.state==='ready'){
  controls.append(operation('Preview',async()=>{const p=await api('/workspace/file/'+f.id+'?preview=1');target.parentElement.append($('workspace-preview'));$('workspace-file-preview').textContent=p.text||p.reason;$('workspace-preview').hidden=false;$('workspace-file-preview').focus();}));
  const a=document.createElement('a');a.textContent='Download';a.href='/workspace/file/'+f.id;a.className='workspace-download';if(common)a.addEventListener('click',()=>closeFileMenu(true));controls.append(a);
  controls.append(operation('Rename',async()=>{const name=prompt('Display filename (keep its extension)',f.name);if(name){await action({action:'file_rename',id:f.id,version:f.version,name});if(attachment?.id===f.id){attachment.name=name.trim();invalidateConsent();}await render();say('File renamed.');}}));
  const use=operation('Use once with AI…',()=>stageFile(f,project));
  if(!f.extractable||!cid()||(project&&project!==overview.project_id)){use.disabled=true;use.dataset.ineligible='true';use.title=!f.extractable?(f.reason||'Text extraction is unavailable.'):'Open a saved chat in this scope first.';}
  controls.append(use);
 }else if(common){
  for(const label of ['Preview','Download','Rename','Use once with AI…']){const unavailable=document.createElement('button');unavailable.type='button';unavailable.textContent=label;unavailable.disabled=true;unavailable.dataset.ineligible='true';unavailable.title='Unavailable while this file operation is pending. See the visible recovery guidance.';controls.append(unavailable);}
 }
 controls.append(operation('Delete',async()=>{if(!confirm('Disable access and delete this private file? Pending failures may require repeating Delete on this same file.'))return;if(attachment?.id===f.id)clearAttachment();await api('/workspace/file/'+f.id+'/delete',{});await render();say('File deleted.');}));target.append(box);
 });
}
async function render(){
 closeFileMenu(false);
 ['projects','memory','files'].forEach(v=>$('workspace-'+v).hidden=view!==v);
 $('workspace-general-nav').hidden=view==='projects';
 document.querySelectorAll('[data-workspace-view]').forEach(tab=>tab.setAttribute('aria-pressed',String(view===tab.dataset.workspaceView)));
 $('workspace-chat-memory-add').disabled=!cid();
 const project=overview.projects.find(p=>p.id===pid());
 $('workspace-title').textContent=view==='projects'?(project?.name||'Project unavailable'):'Memory';
 if(view==='projects'){
 $('workspace-project-empty').hidden=!!project;$('workspace-project-content').hidden=!project;
 if(!project)return;
 await memories($('workspace-project-memory-list'),{project_id:project.id});await files($('workspace-project-file-list'),project.id);
 }else if(view==='memory')await memories($('workspace-memory-list'),{cid:cid()});
 else await files($('workspace-file-list'),null);
}
function revokeToken(token,keepalive=false){
 if(token)api('/workspace/action',{action:'grant_revoke',id:token},false,undefined,keepalive).catch(()=>{});
}
function dropGrant(){
 clearTimeout(expiryTimer);
 const token=attachment?.grant?.token;
 if(attachment)attachment.grant=null;
 return token;
}
function invalidateConsent(message=''){
 revokeToken(dropGrant());
 review=null;
 if(consentDialog.open)consentDialog.close();
 attachmentMessage=message;
 renderAttachment();
}
function clearAttachment(keepalive=false){
 revokeToken(dropGrant(),keepalive);
 attachment=null;review=null;attachmentMessage='';
 if(consentDialog.open)consentDialog.close();
 renderAttachment();
}
function promptForReview(){
 const text=composer.value.trim();
 return text&&composer.value.length<=composer.maxLength&&!text.includes('\0')?text:'';
}
function binding(prompt){
 return JSON.stringify([cid(),overview.project_id||null,prompt,effectiveOrder(),chatPageConfig.globalRouting.revision,chatPageConfig.keySettingsRevision]);
}
function manualGrant(prompt){
 if(window.tarvxComposerAttachments?.blocksSend())return false;
 if(!attachment)return null;
 const {grant}=attachment;
 return grant&&Date.now()<grant.expires&&grant.binding===binding(prompt)?grant.token:false;
}
function takeGrant(source,expected){
 if(source==='project-delete'){clearAttachment();return null;}
 if(source!=='manual'||!expected||manualGrant(composer.value.trim())!==expected)return null;
 const token=dropGrant();
 clearAttachment();
 return token;
}
const chipName=document.createElement('strong'),chipStatus=document.createElement('span'),chipNote=document.createElement('p');
const chipIcon=document.createElement('span');
chipIcon.textContent='▤';chipIcon.className='workspace-attachment-icon';chipIcon.setAttribute('aria-hidden','true');
chipName.className='workspace-attachment-name';
chipStatus.className='workspace-attachment-status';chipStatus.setAttribute('role','status');
chipNote.className='workspace-attachment-note';chipNote.setAttribute('role','status');
const removeAttachment=document.createElement('button'),reviewAccess=document.createElement('button');
removeAttachment.type=reviewAccess.type='button';
removeAttachment.className='workspace-attachment-remove';
removeAttachment.textContent='×';removeAttachment.setAttribute('aria-label','Remove');removeAttachment.title='Remove attachment';
reviewAccess.className='workspace-attachment-review';reviewAccess.textContent='Review access';
removeAttachment.onclick=()=>{clearAttachment();composer.focus();};
reviewAccess.onclick=()=>openReview();
function renderAttachment(){
 indicator.hidden=!attachment;
 if(!attachment)indicator.replaceChildren();
 else{
  const ready=Boolean(manualGrant(composer.value.trim()));
  if(!indicator.childElementCount)indicator.append(chipIcon,chipName,removeAttachment,chipStatus,reviewAccess,chipNote);
  chipName.textContent=chipName.title=attachment.name;
  const state=ready?'Ready for one send':'Consent needed';
  if(chipStatus.textContent!==state)chipStatus.textContent=state;
  reviewAccess.hidden=ready||!promptForReview();
  chipNote.textContent=attachmentMessage;chipNote.hidden=!attachmentMessage;
 }
 updateManualSendButton();
}
function stageFile(file,project){
 if(!cid()||file.state!=='ready'||!file.extractable||(project&&project!==overview.project_id))return false;
 clearAttachment();
 attachment={id:file.id,name:file.name,cid:cid(),fileProject:project,project:overview.project_id||null,grant:null};
 closePanel(false);renderAttachment();
 if(promptForReview())openReview(true);
 else composer.focus({preventScroll:true});
 return true;
}
function canAttach(){
 const prompt=promptForReview();
 return consentDialog.open&&consentCheck.checked&&available&&!busy&&!uncertain&&
  !window.tarvxChat.state().busy&&!window.tarvxAutomationActive&&Boolean(prompt)&&
  Boolean(review?.order.length)&&review.file===attachment&&review.signature===binding(prompt);
}
function syncConsent(){
 consentCheck.disabled=busy||uncertain;
 consentSave.disabled=!canAttach();
}
function openReview(fromSelection=false){
 if(!attachment||attachment.cid!==cid()||consentDialog.open||document.querySelector('dialog[open]'))return;
 if(uncertain){attachmentMessage='Refresh workspace state before reviewing file access again.';renderAttachment();return;}
 const prompt=promptForReview();
 if(!prompt){attachmentMessage='Enter a message before reviewing file access.';renderAttachment();return;}
 if((busy&&!fromSelection)||window.tarvxChat.state().busy||window.tarvxAutomationActive){attachmentMessage='Finish the active operation before reviewing file access.';renderAttachment();return;}
 try{
  currentFallbackConfig();
  const order=effectiveOrder(),labels=order.map(id=>chatPageConfig.modelCatalog[id]?.label);
  if(!labels.length||labels.some(label=>!label))throw Error('Review eligible model recipients before attaching a file.');
  review={file:attachment,project:attachment.project,prompt,order,signature:binding(prompt),routing:chatPageConfig.globalRouting.revision,credentials:chatPageConfig.keySettingsRevision};
  consentCheck.checked=false;
  $('workspace-consent-details').open=false;
  $('workspace-consent-filename').textContent=attachment.name;
  $('workspace-recipient-order').replaceChildren(...labels.map(label=>{
   const item=document.createElement('li');item.textContent=label;return item;
  }));
  consentFeedback.textContent='';
  attachmentMessage='';renderAttachment();consentDialog.showModal();syncConsent();
 }catch(error){attachmentMessage=error.message;renderAttachment();}
}
for(const event of ['tarvx-routing-settings-changed','tarvx-key-settings-changed','tarvx-routing-editor-changed']){
 document.addEventListener(event,()=>{if(attachment)invalidateConsent();});
}
async function organize(data){
 return perform(async()=>{if(!available)throw Object.assign(Error('Workspace is inactive or unavailable.'),{status:503});
 const result=await action(data);if(data.action==='move'&&attachment)invalidateConsent();hideEditors();await loadOverview();if(!dialog.hidden)await render();return result;},false,true);
}
async function refreshProjects(recovery=false){return perform(async()=>{
 if(!available&&recovery)await checkAvailability();
 if(!available)throw Object.assign(Error('Workspace is inactive or unavailable. Verify its approved activation.'),{status:503});
 await loadOverview();if(!dialog.hidden)await render();uncertain=false;attachmentMessage='';renderAttachment();responseButtons();
 document.querySelectorAll('#workspace-active button:not([data-ineligible])').forEach(b=>b.disabled=false);
 window.tarvxProjectOrganization?.recovered();say('Refreshed. Inspect listed items before repeating an uncertain operation.');
},recovery,true);}
async function startProject(project){return perform(async()=>{if(window.tarvxChat.state().busy||window.tarvxChat.state().unknown||window.tarvxAutomationActive)throw Object.assign(Error('Finish or resolve the active send first.'),{status:409});const r=await api('/workspace/start-chat',{project_id:project});location.href='/?conversation_id='+r.conversation_id;},false,true);}
async function uploadFile(file,project,signal,progress=()=>{}){
 if(!file.size||file.size>maxFileSize)throw Object.assign(Error('Choose a nonempty file no larger than 5 MiB.'),{status:400});
 const plan=await api('/workspace/upload-url',{name:file.name,project_id:project},false,signal);
 let completionSubmitted=false;
 try{
  const response=await fetch(plan.upload_url,{method:'PUT',headers:{'Content-Type':plan.mime,'apikey':plan.publishable_key},body:file,cache:'no-store',signal});
  if(!response.ok)throw Object.assign(Error('Private Storage rejected the upload. No workspace item was created.'),{status:400});
  signal?.throwIfAborted();
  progress('Validating your document…');
  completionSubmitted=true;
  return (await api('/workspace/upload-complete',{id:plan.id,name:file.name,project_id:project,nonce:nonce()},false,signal)).file;
 }catch(error){
  if(!completionSubmitted)await api('/workspace/upload-abort',{id:plan.id},false,undefined,true).catch(()=>{});
  throw error;
 }
}
async function stageCommon(file,expectedCid,isCurrent){
 await loadOverview();
 if(!isCurrent()||cid()!==expectedCid||!available||window.tarvxChat.state().busy||window.tarvxChat.state().unknown)return false;
 return stageFile(file,null);
}
window.tarvxWorkspace={open:(v,p)=>perform(()=>open(v,p)),close:closePanel,available:()=>available,organize,refreshProjects,startProject,manualGrant,takeGrant,
 readyForUpload:()=>available?Promise.resolve(true):checkAvailability(),
 hasAttachment:()=>attachment!==null,documentValidation,
 uploadCommon:(file,signal,progress)=>perform(()=>uploadFile(file,null,signal,progress),false,true),
 attachmentChat:(request,signal)=>api('/workspace/start-chat',{project_id:null,attachment_request_id:request},false,signal),
 commonFile:async id=>{
  await initialStatus;
  if(!available)throw Error('Common Dropbox is unavailable. Inspect the saved file when it is available again.');
  return (await action({action:'files',project_id:null})).files.find(file=>file.id===id);
 },
 stageCommon};
launch.onclick=()=>{
 $('account-menu').hidden=true;$('account-trigger').setAttribute('aria-expanded','false');
 perform(()=>open('memory'));
};
$('workspace-reload').onclick=()=>perform(async()=>{document.querySelectorAll('#workspace-active button:not([data-ineligible])').forEach(b=>b.disabled=false);await loadOverview();await render();if(uncertain)resetCommonUpload();uncertain=false;attachmentMessage='';renderAttachment();window.tarvxProjectOrganization?.recovered();say('Refreshed. Inspect listed items before repeating an uncertain save.');},true);
$('workspace-close').onclick=()=>closePanel();$('workspace-backdrop').onclick=()=>closePanel();
$('workspace-tools').onclick=()=>window.tarvxTools.open();
$('workspace-response-close').onclick=()=>$('workspace-response-dialog').close();$('workspace-consent-close').onclick=$('workspace-consent-cancel').onclick=()=>consentDialog.close();
document.querySelectorAll('[data-workspace-view]').forEach(b=>b.onclick=()=>perform(async()=>{view=b.dataset.workspaceView;hideEditors();await render();}));
$('workspace-project-memory-add').onclick=()=>editMemory({project_id:pid()});
$('workspace-chat-memory-add').onclick=()=>editMemory({cid:cid()});
$('workspace-memory-cancel').onclick=()=>{$('workspace-memory-editor').hidden=true;memoryPlan=null;};
for(const field of [memoryTitle,memoryContent])field.addEventListener('input',updateMemorySave);
memorySave.onclick=()=>{
 if(!memoryPlan||memorySave.disabled)return;
 return perform(async()=>{
  const {scope,entry}=memoryPlan;
  await action({action:'memory_save',...scope,...(entry?{id:entry.id,version:entry.version}:{}),title:memoryTitle.value,content:memoryContent.value,nonce:nonce()});
  $('workspace-memory-editor').hidden=true;memoryPlan=null;await render();say(scope.cid?'Memory saved.':'Memory saved in its selected scope.');
 });
};
$('workspace-common-upload-add').onclick=commonReplace.onclick=pickCommonFile;
commonPicker.addEventListener('change',()=>{
 const file=commonPicker.files[0];
 if(!file||dialog.hidden||view!=='files'||uncertain)return;
 commonSelection=file;say('');showCommonSelection();
 (commonSave.disabled?commonReplace:commonSave).focus();
});
commonCancel.onclick=()=>{resetCommonUpload();$('workspace-common-upload-add').focus();};
commonSave.onclick=async()=>{
 const file=commonSelection;
 if(!file||commonSave.disabled||busy||uncertain||documentValidation(file))return;
 try{
  await perform(async()=>{
   showCommonSelection('Uploading privately…');
   await uploadFile(file,null,undefined,message=>{if(commonSelection===file)showCommonSelection(message);});
   if(commonSelection===file)resetCommonUpload();
   if(!dialog.hidden&&view==='files'){
    await render();say('File uploaded to Common Dropbox.');
   }
  },false,true);
  if(!dialog.hidden&&view==='files')$('workspace-common-upload-add').focus({preventScroll:true});
 }catch(error){
  if(commonSelection===file)showCommonSelection(error.message);
 }
};
$('workspace-project-upload-add').onclick=()=>editProjectUpload(pid());
$('workspace-upload-cancel').onclick=()=>{$('workspace-upload-editor').hidden=true;uploadPlan=undefined;};
$('workspace-upload-save').onclick=()=>perform(async()=>{
 if(uploadPlan===undefined)throw Error('Choose a Dropbox destination first.');
 const file=$('workspace-upload').files[0];if(!file)throw Error('Choose one local file.');
 await uploadFile(file,uploadPlan||null);
 $('workspace-upload').value='';$('workspace-upload-editor').hidden=true;uploadPlan=undefined;await render();say('File uploaded to the selected Dropbox.');
});
$('workspace-response-dialog').addEventListener('close',()=>{if(!document.querySelector('dialog[open]'))(responseReturn?.isConnected?responseReturn:$('tools-toggle')).focus({preventScroll:true});});
consentDialog.addEventListener('close',()=>{
 if(!consentDialog.open){review=null;syncConsent();}
 if(!document.querySelector('dialog[open]'))composer.focus({preventScroll:true});
});
consentCheck.addEventListener('change',()=>{
 if(!busy&&!uncertain)consentFeedback.textContent='';
 syncConsent();
});
document.addEventListener('tarvx-chat-request-state',()=>{if(consentDialog.open)syncConsent();});
$('workspace-preview-close').onclick=()=>{$('workspace-preview').hidden=true;};
consentSave.onclick=()=>{
 if(!canAttach())return;
 const snapshot=review;
 consentFeedback.textContent='Requesting file access…';
 perform(async()=>{
  const started=Date.now();
  let result;
  try{
   result=await api('/workspace/grant',{cid:snapshot.file.cid,file_id:snapshot.file.id,expected_project_id:snapshot.project,prompt:snapshot.prompt,order:snapshot.order,consent:true,routing_revision:snapshot.routing,credential_revision:snapshot.credentials});
  }catch(error){
   if(error.status>=400&&error.status<500){if(review===snapshot&&consentDialog.open)consentFeedback.textContent=error.message;return;}
   attachmentMessage='File access could not be confirmed. Refresh workspace state before trying again.';renderAttachment();
   throw error;
  }
  const expires=started+Math.min(result?.expires_in,300)*1000;
  if(typeof result?.grant!=='string'||!result.grant||!Number.isFinite(expires)||expires<=Date.now()){
   revokeToken(typeof result?.grant==='string'?result.grant:null);
   attachmentMessage='File access could not be confirmed. Refresh workspace state before trying again.';renderAttachment();
   throw Error(attachmentMessage);
  }
  if(review!==snapshot||!consentDialog.open||attachment!==snapshot.file||snapshot.signature!==binding(promptForReview())||
     result.revision!==snapshot.credentials||result.routing_revision!==snapshot.routing||JSON.stringify(result.order)!==JSON.stringify(snapshot.order)){
   revokeToken(result.grant);
   if(consentDialog.open&&review===snapshot)consentFeedback.textContent='File access changed. Close and review it again.';
   return;
  }
  attachment.grant={token:result.grant,binding:snapshot.signature,expires};
  expiryTimer=setTimeout(()=>invalidateConsent('File access expired. Review it again before sending.'),expires-Date.now());
  attachmentMessage='';renderAttachment();consentDialog.close();
 });
};
composer.addEventListener('input',()=>{if(attachment)invalidateConsent();});
window.addEventListener('pagehide',()=>clearAttachment(true));
$('workspace-response-save').onclick=()=>perform(async()=>{try{await api('/workspace/response',{...responsePlan,destination:$('workspace-response-destination').value,title:$('workspace-response-name').value,nonce:nonce()});$('workspace-response-status').textContent='Saved.';$('workspace-response-save').disabled=true;}catch(e){$('workspace-response-status').textContent=e.message;$('workspace-response-save').disabled=!e.status||e.status>=500;}});
function responseButtons(){if(!available)return;document.querySelectorAll('.ai-message[id]').forEach(m=>{if(m.querySelector('.workspace-save-response'))return;const mid=m.id.replace('message-','');if(!/^[1-9][0-9]{0,18}$/.test(mid))return;const b=btn('Save to…',async()=>{const r=await api('/workspace/response',{cid:cid(),message_id:mid,preview:true});responseReturn=b;responsePlan={cid:cid(),message_id:mid,fingerprint:r.fingerprint,expected_project_id:r.project_id};$('workspace-response-content').value=r.content;$('workspace-response-status').textContent='';$('workspace-response-save').disabled=false;closePanel(false);window.tarvxTools?.close(false);$('workspace-response-dialog').showModal();});b.className='workspace-save-response';b.setAttribute('aria-label','Save response to…');b.title='Save response to…';b.innerHTML='<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a1 1 0 0 0-1 1v17l7-4 7 4v-8M19 3v6m-3-3h6"/></svg>';const actions=m.querySelector('.ai-message-actions')||m;actions.insertBefore(b,actions.querySelector('.read-aloud-button, .regeneration-controls')); });}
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
 if(ready){await loadOverview();responseButtons();}
}).catch(()=>{
 say('Workspace availability could not be confirmed. Ordinary chat remains available.');
 window.tarvxSidebarProjects?.notice('Workspace availability could not be confirmed. Existing chats remain available.');
 window.tarvxProjectOrganization?.recovery('Workspace availability could not be confirmed. Refresh Projects to check again.');
});
})();
