/* Project deletion only: durable server operation, no browser Storage access. */
(()=>{'use strict';
const $=id=>document.getElementById(id),dialog=$('project-delete-dialog'),form=$('project-delete-form');
const choice=$('project-delete-chats'),confirm=$('project-delete-submit'),cancel=$('project-delete-cancel');
let plan=null,operation=null,working=false,unknown=false,generation=0;
const visible=n=>n?.isConnected&&!n.closest('[hidden],[inert]')&&n.getClientRects().length;
function say(text){$('project-delete-status').textContent=text;}
function focusBack(){const row=plan?document.querySelector('[data-sidebar-project="'+CSS.escape(plan.id)+'"] .sidebar-project-more'):null;[plan?.invoker,row,$('sidebar-project-new'),$('sidebar-toggle')].find(visible)?.focus({preventScroll:true});}
async function api(action,data={}){
 const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetch('/workspace/project-delete',{method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},
   body:JSON.stringify({action,...data}),signal:controller.signal});
  let result;try{result=await response.json();}catch(_){throw Error('Deletion response is unconfirmed. Check this same operation; no automatic retry was made.');}
  if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Project deletion could not be confirmed.');
  if(!['prepared','cleaning','complete'].includes(result.state)||typeof result.operation_id!=='string')throw Error('Deletion state could not be confirmed.');
  return result;
 }finally{clearTimeout(deadline);}
}
function render(){
 const started=operation&&operation.state!=='prepared';
 $('project-delete-choice').hidden=Boolean(started);
 choice.disabled=working||unknown||Boolean(started)||!operation;
 confirm.disabled=working||!operation;
 cancel.disabled=working;cancel.textContent=started?'Close':'Cancel';
 confirm.textContent=unknown?'Check deletion status':started?'Resume deletion':choice.checked?'Delete Project & Chats':'Delete Project';
 $('project-delete-outcome').textContent=started
  ?'Deletion was already confirmed. Project conversations will be '+(operation.delete_conversations?'permanently deleted.':'kept with their messages, Chat Memory, pinned and archived states.')+' Resources stay unavailable until cleanup completes. Closing does not cancel this operation.'
  :choice.checked?'Permanently delete only this project’s conversations, their messages and Chat Memory, along with Project Memory and Project Dropbox files. This cannot be undone.'
  :'Keep all project conversations, messages, Chat Memory, pinned and archived states. Remove only their project membership.';
}
function complete(result){
 if(result.state!=='complete')throw Error('Deletion has not completed. Resume the same operation.');
 window.tarvxWorkspace?.takeGrant('project-delete');
 const current=$('conversation-id').value;
 const removed=result.delete_conversations&&result.conversation_ids?.includes(current);
 say('Project deletion confirmed. Refreshing conversations…');
 // Existing navigation/draft/pagehide handlers clear ephemeral state. Retained
 // chats reload from server without rewriting their pin/archive/history fields.
 if(removed)location.assign('/');else location.reload();
}
async function open(project,invoker){
 if(working||document.querySelector('dialog[open]')||window.tarvxTourActive)return;
 generation++;const token=generation;plan={id:project.id,invoker};operation=null;unknown=false;
 choice.checked=false;$('project-delete-title').textContent='Delete Project: '+project.name;
 say('Checking activation and project contents…');render();dialog.showModal();cancel.focus({preventScroll:true});
 try{
  const result=await api('preview',{project_id:project.id});
  if(token!==generation||!dialog.open)return;
  operation=result;
  $('project-delete-title').textContent='Delete Project: '+result.project_name;
  say(result.state==='prepared'?'Review the deletion choice before confirming. '+result.conversation_ids.length+' conversations; '+result.file_count+' project files.':'An unfinished deletion exists. Resume this same operation; its original conversation choice is fixed.');
  render();
 }catch(error){if(token===generation&&dialog.open){say(error.message);render();}}
}
choice.addEventListener('change',render);
choice.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
form.addEventListener('submit',async event=>{
 event.preventDefault();if(working||!operation)return;
 if(window.tarvxChat.state().busy||window.tarvxChat.state().unknown||window.tarvxAutomationActive){
  say('Finish or stop automation and resolve active or uncertain chat requests first.');return;
 }
 working=true;render();
 try{
  if(unknown){
   operation=await api('status',{operation_id:operation.operation_id});unknown=false;
   if(operation.state==='complete'){complete(operation);return;}
   say(operation.state==='prepared'?'No deletion has started. If contents changed or confirmation expired, close and review again.':'Operation recovered. Choose Resume deletion to continue the same tracked cleanup.');
   return;
  }
  if(operation.state==='prepared'){
   say('Starting the confirmed deletion… Closing cannot cancel an operation already submitted.');
   operation=await api('begin',{operation_id:operation.operation_id,delete_conversations:choice.checked});
  }
  while(operation.state==='cleaning'&&operation.files_remaining>0){
   say('Removing private project files… '+operation.files_remaining+' remaining. An interrupted operation can be resumed.');
   operation=await api('step',{operation_id:operation.operation_id});
  }
  if(operation.state!=='complete')operation=await api('finish',{operation_id:operation.operation_id});
  complete(operation);
 }catch(error){
  unknown=true;say(error.message+' Check this operation before continuing. No automatic retry was made. Reopen Delete Project on this folder to recover after navigation.');
 }finally{working=false;render();}
});
cancel.addEventListener('click',()=>{if(!working)dialog.close();});
dialog.addEventListener('cancel',event=>{if(working){event.preventDefault();say('A deletion request is still finishing. Closing cannot cancel server work.');}});
dialog.addEventListener('close',()=>{generation++;choice.checked=false;focusBack();plan=null;operation=null;unknown=false;});
window.tarvxProjectDelete={open};
})();
