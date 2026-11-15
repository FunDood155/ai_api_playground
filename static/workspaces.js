/* Private workspace UI. Only explicit per-send grants reach the composer. */
(()=>{'use strict';
const $=id=>document.getElementById(id), cid=()=>String($('conversation-id')?.value||'').trim()||null;
const dialog=$('workspace-dialog'),active=$('workspace-active'),status=$('workspace-status');
let available=false,busy=false,overview={projects:[],chats:[]},view='projects',editing=null,responsePlan=null,filePlan=null,grant=null;
const nonce=()=>crypto.randomUUID();
function say(text){status.textContent=text;}
async function api(url,data,form=false){
 const options={cache:'no-store'};
 if(data!==undefined){options.method='POST';options.headers={'X-CSRF-Token':chatPageConfig.csrfToken};options.body=form?data:JSON.stringify(data);if(!form)options.headers['Content-Type']='application/json';}
 const r=await fetch(url,options);let value;try{value=await r.json();}catch(_){throw Error('Operation could not be confirmed. Inspect existing items before trying again.');}
 if(!r.ok)throw Object.assign(Error(value.error||'Workspace unavailable.'),{status:r.status});return value;
}
const action=data=>api('/workspace/action',data);
function btn(text,run){const b=document.createElement('button');b.type='button';b.textContent=text;b.addEventListener('click',()=>perform(run));return b;}
function option(value,label){const o=document.createElement('option');o.value=value;o.textContent=label;return o;}
function item(title,body){const box=document.createElement('div');box.className='workspace-item';const strong=document.createElement('strong');strong.textContent=title;box.append(strong);if(body){const p=document.createElement('p');p.textContent=body;box.append(p);}return box;}
async function perform(run){if(busy)return;busy=true;try{await run();}catch(e){if(!e.status||e.status>=500){document.querySelectorAll('#workspace-active button').forEach(b=>b.disabled=true);$('workspace-response-save').disabled=true;$('workspace-consent-save').disabled=true;}say(e.message);if($('workspace-consent-dialog').open)$('workspace-consent-status').textContent=e.message;}finally{busy=false;}}
function pid(){return $('workspace-project').value||null;}
function memoryScope(){if($('workspace-memory-scope').value==='project'){if(!pid())throw Error('Select a project first.');return{project_id:pid()};}if(!cid())throw Error('Start/select a saved conversation first.');return{cid:cid()};}
async function loadOverview(){
 overview=await action({action:'overview',...(cid()?{cid:cid()}:{})});
 const selected=pid()||overview.project_id||'';$('workspace-project').replaceChildren(option('','Common Dropbox / no project'),...overview.projects.map(p=>option(p.id,p.name)));$('workspace-project').value=selected;
 $('workspace-effective').textContent='AI memory scope: '+(cid()?'chat '+cid()+' plus '+(overview.projects.find(p=>p.id===overview.project_id)?.name||'no project'):'no conversation selected')+'. Dropbox is excluded unless granted once.';
 $('workspace-chat').replaceChildren(...overview.chats.map(c=>option(String(c.id),c.title)));if(cid())$('workspace-chat').value=String(cid());
 const list=$('workspace-sidebar-list');list.replaceChildren(...overview.projects.map(p=>btn(p.name,async()=>{$('workspace-project').value=p.id;view='projects';dialog.showModal();await render();})));
}
async function render(){
 ['projects','memory','files'].forEach(v=>$('workspace-'+v).hidden=view!==v);
 $('workspace-project-rename').disabled=!pid();$('workspace-project-delete').disabled=!pid();
 const list=$('workspace-chat-list');list.replaceChildren();overview.chats.filter(c=>c.project_id===(pid()||null)).forEach(c=>{const a=document.createElement('a');a.textContent=c.title;a.href='/?conversation_id='+encodeURIComponent(c.id);const row=item(c.title);row.replaceChildren(a);list.append(row);});
 if(view==='memory'){
  const rows=$('workspace-memory-list');rows.replaceChildren();const data=await action({action:'memories',...memoryScope()});
  data.entries.forEach(m=>{const box=item(m.title,m.content);const details=document.createElement('small');details.textContent='Source: '+JSON.stringify(m.source||{});box.append(details,btn('Edit',()=>{editing=m;$('workspace-memory-title').value=m.title;$('workspace-memory-content').value=m.content;}),btn('Delete',async()=>{if(!confirm('Delete this scoped memory entry?'))return;await action({action:'memory_delete',...memoryScope(),id:m.id});await render();}));rows.append(box);});
 }
 if(view==='files'){
  const data=await action({action:'files',project_id:pid()});const rows=$('workspace-file-list');rows.replaceChildren();
  data.files.forEach(f=>{const box=item(f.name,`${f.size} bytes · ${f.state} · ${f.extractable?'Text extraction available':f.reason||'No AI text extraction'}`);
   if(f.state==='ready'){
    box.append(btn('Preview',async()=>{const p=await api('/workspace/file/'+f.id+'?preview=1');$('workspace-file-preview').textContent=p.text||p.reason;}));
    const a=document.createElement('a');a.textContent='Download';a.href='/workspace/file/'+f.id;a.className='workspace-download';box.append(a);
    box.append(btn('Rename',async()=>{const name=prompt('Display filename (keep its extension)',f.name);if(name){await action({action:'file_rename',id:f.id,version:f.version,name});await render();}}));
    box.append(btn('Use once with AI…',async()=>{if(!cid())throw Error('Start/select a chat before granting one-time access.');filePlan=f;$('workspace-file-consent').checked=false;$('workspace-recipient-order').textContent=recipientOrder().map(id=>chatPageConfig.modelCatalog[id].label).join(' → ');$('workspace-consent-status').textContent=f.name;dialog.close();$('workspace-consent-dialog').showModal();}));
   }
   box.append(btn('Delete',async()=>{if(!confirm('Disable access and delete this private file? Pending failures may require repeating Delete on this same file.'))return;await api('/workspace/file/'+f.id+'/delete',{});await render();}));rows.append(box);
  });
 }
}
function recipientOrder(){const config=currentFallbackConfig();const primary=$('model-selector').value;return[primary,...(config.mode==='custom'?config.backups:config.mode==='auto'&&!isNonGeminiModel()?chatPageConfig.automaticBackupOrder.filter(id=>id!==primary).slice(0,2):[])];}
async function open(v){view=v;dialog.showModal();if(document.body.classList.contains('sidebar-open'))$('sidebar-close')?.click();if(!available)return;say('Dropbox contents are private by default. Memory scope is shown in the Memory view.');await loadOverview();await render();}
function revoke(){if(!grant)return;const old=grant;grant=null;$('workspace-attachment').textContent='';action({action:'grant_revoke',id:old}).catch(()=>{});}
window.tarvxWorkspace={available:()=>available,takeGrant(source){const value=grant;grant=null;$('workspace-attachment').textContent='';if(value&&source!=='manual'){action({action:'grant_revoke',id:value}).catch(()=>{});return null;}return value;}};
const sidebar=document.createElement('section');sidebar.id='workspace-sidebar';const launch=btn('Memory & Projects',()=>open('projects'));launch.className='workspace-launch';const projectList=document.createElement('div');projectList.id='workspace-sidebar-list';sidebar.append(launch,projectList);document.querySelector('.new-chat')?.after(sidebar);
const attach=btn('Dropbox file…',()=>open('files'));attach.className='workspace-attach';attach.hidden=true;const indicator=document.createElement('span');indicator.id='workspace-attachment';$('prompt-assistance-controls')?.append(attach,indicator);if(!indicator.isConnected)$('prompt-form').append(attach,indicator);
$('workspace-reload').onclick=()=>perform(async()=>{document.querySelectorAll('#workspace-active button').forEach(b=>b.disabled=false);$('workspace-consent-save').disabled=false;await loadOverview();await render();say('Workspace state refreshed. Inspect listed items before repeating an uncertain save.');});
$('workspace-close').onclick=()=>dialog.close();$('workspace-response-close').onclick=()=>$('workspace-response-dialog').close();$('workspace-consent-close').onclick=()=>$('workspace-consent-dialog').close();
document.querySelectorAll('[data-workspace-view]').forEach(b=>b.onclick=()=>perform(async()=>{view=b.dataset.workspaceView;await render();}));
$('workspace-project').onchange=()=>perform(async()=>{editing=null;await render();});$('workspace-memory-scope').onchange=()=>perform(async()=>{editing=null;await render();});
$('workspace-project-create').onclick=()=>perform(async()=>{await action({action:'project_create',name:$('workspace-project-name').value,nonce:nonce()});await loadOverview();await render();});
$('workspace-project-rename').onclick=()=>perform(async()=>{const p=overview.projects.find(p=>p.id===pid());await action({action:'project_rename',id:p.id,name:$('workspace-project-name').value,version:p.version});await loadOverview();await render();});
$('workspace-project-delete').onclick=()=>perform(async()=>{if(!confirm('Delete this empty project? Nonempty projects are protected.'))return;await action({action:'project_delete',id:pid()});$('workspace-project').value='';await loadOverview();await render();});
$('workspace-start').onclick=()=>perform(async()=>{const r=await api('/workspace/start-chat',{project_id:pid()});location.href='/?conversation_id='+r.conversation_id;});
$('workspace-move').onclick=()=>perform(async()=>{await action({action:'move',cid:$('workspace-chat').value,project_id:pid()});revoke();await loadOverview();await render();});
$('workspace-memory-cancel').onclick=()=>{editing=null;$('workspace-memory-title').value='';$('workspace-memory-content').value='';};
$('workspace-memory-save').onclick=()=>perform(async()=>{await action({action:'memory_save',...memoryScope(),...(editing?{id:editing.id,version:editing.version}:{}),title:$('workspace-memory-title').value,content:$('workspace-memory-content').value,nonce:nonce()});editing=null;$('workspace-memory-content').value='';await render();});
$('workspace-upload-save').onclick=()=>perform(async()=>{const file=$('workspace-upload').files[0];if(!file)throw Error('Choose one local file.');const body=new FormData();body.set('file',file);body.set('nonce',nonce());if(pid())body.set('project_id',pid());await api('/workspace/upload',body,true);$('workspace-upload').value='';await render();});
$('workspace-consent-save').onclick=()=>perform(async()=>{if(!$('workspace-file-consent').checked)throw Error('Check explicit one-send consent first.');if(window.tarvxChat.state().busy||window.tarvxAutomationActive)throw Error('Finish the active send first.');const r=await api('/workspace/grant',{cid:cid(),file_id:filePlan.id,expected_project_id:overview.project_id||null,prompt:$('prompt-input').value,order:recipientOrder(),consent:true});revoke();grant=r.grant;indicator.textContent='One manual send: '+r.name+' ';indicator.append(btn('Remove',revoke));$('workspace-consent-dialog').close();});
$('prompt-input').addEventListener('input',revoke);['model-selector','fallback-mode','fallback-first','fallback-second'].forEach(id=>$(id).addEventListener('change',revoke));window.addEventListener('pagehide',revoke);
$('workspace-response-save').onclick=()=>perform(async()=>{try{await api('/workspace/response',{...responsePlan,destination:$('workspace-response-destination').value,title:$('workspace-response-name').value,nonce:nonce()});$('workspace-response-status').textContent='Saved.';$('workspace-response-save').disabled=true;}catch(e){$('workspace-response-status').textContent=e.message;$('workspace-response-save').disabled=!e.status||e.status>=500;}});
function responseButtons(){if(!available)return;document.querySelectorAll('.ai-message[id]').forEach(m=>{if(m.querySelector('.workspace-save-response'))return;const mid=m.id.replace('message-','');if(!/^[1-9][0-9]{0,18}$/.test(mid))return;const b=btn('Save to…',async()=>{const r=await api('/workspace/response',{cid:cid(),message_id:mid,preview:true});responsePlan={cid:cid(),message_id:mid,fingerprint:r.fingerprint,expected_project_id:r.project_id};$('workspace-response-content').value=r.content;$('workspace-response-status').textContent='';$('workspace-response-save').disabled=false;$('workspace-response-dialog').showModal();});b.className='workspace-save-response';(m.querySelector('.ai-message-actions')||m).append(b);});}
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
api('/workspace/status').then(async r=>{available=r.available;active.hidden=!available;attach.hidden=!available;launch.textContent=available?'Memory & Projects':'Memory & Projects · inactive';say(r.notice);document.querySelectorAll('.workspace-export').forEach(b=>b.hidden=!available);if(available){await loadOverview();responseButtons();}}).catch(()=>say('Workspace availability could not be confirmed. Ordinary chat remains available.'));
})();
