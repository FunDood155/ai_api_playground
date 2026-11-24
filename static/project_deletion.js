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
 confirm.textContent=unknown?'Check deletion status':started?'Resume deletion':choice.checked?'Delete project & chats':'Delete project';
 confirm.dataset.intent=unknown?'status':started?'resume':'delete';
 confirm.setAttribute('aria-busy',String(working));
 $('project-delete-recovery').hidden=!unknown;
 $('project-delete-recovery').textContent='Outcome unconfirmed. Check status before resuming; no automatic retry.'+(started?'':' Closing cannot cancel server work.');
 dialog.setAttribute('aria-describedby','project-delete-name project-delete-warning project-delete-outcome project-delete-irreversible'+(unknown?' project-delete-recovery':''));
 $('project-delete-outcome').textContent=started
  ?(operation.delete_conversations?'Confirmed: conversations, messages and Chat Memory will be permanently deleted.':'Confirmed: conversations, their history and Chat Memory are kept.')+' Closing does not cancel deletion.'
  :choice.checked?'These project conversations, messages and Chat Memory will also be permanently deleted.'
  :'Conversations, their history, Chat Memory and pin/archive settings are kept.';
}
function complete(result){
 if(result.state!=='complete')throw Error('Deletion has not completed. Resume the same operation.');
 window.tarvxWorkspace?.takeGrant('project-delete');
 const current=$('conversation-id').value;
 const removed=result.delete_conversations&&result.conversation_ids?.includes(current);
 say('Project deleted. Refreshing conversations…');
 // Existing navigation/draft/pagehide handlers clear ephemeral state. Retained
 // chats reload from server without rewriting their pin/archive/history fields.
 if(removed)location.assign('/');else location.reload();
}
async function open(project,invoker){
 if(working||document.querySelector('dialog[open]')||window.tarvxTourActive)return;
 generation++;const token=generation;plan={id:project.id,invoker};operation=null;unknown=false;
 choice.checked=false;$('project-delete-name').textContent=project.name;
 say('Checking project…');render();dialog.showModal();cancel.focus({preventScroll:true});
 try{
  const result=await api('preview',{project_id:project.id});
  if(token!==generation||!dialog.open)return;
  operation=result;
  $('project-delete-name').textContent=result.project_name;
  say('');
  render();
 }catch(error){if(token===generation&&dialog.open){say(error.message);render();}}
}
choice.addEventListener('change',render);
choice.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
dialog.addEventListener('keydown',event=>{
 if(event.key!=='Tab'||!dialog.open)return;
 const controls=[choice,cancel,confirm].filter(control=>!control.disabled&&visible(control));
 const first=controls[0],last=controls.at(-1);
 if(!first){event.preventDefault();return;}
 if(!controls.includes(document.activeElement)||(event.shiftKey?document.activeElement===first:document.activeElement===last)){
  event.preventDefault();
  (event.shiftKey?last:first).focus({preventScroll:true});
 }
});
form.addEventListener('submit',async event=>{
 event.preventDefault();if(working||!operation)return;
 if(window.tarvxChat.state().busy||window.tarvxChat.state().unknown||window.tarvxAutomationActive){
  say('Resolve active or uncertain chat requests and stop Auto Repeat first.');return;
 }
 working=true;render();
 try{
  if(unknown){
   operation=await api('status',{operation_id:operation.operation_id});unknown=false;
   if(operation.state==='complete'){complete(operation);return;}
   say(operation.state==='prepared'?'Not started. Close and review again if the confirmation expired.':'Status checked. Choose Resume deletion to continue.');
   return;
  }
  if(operation.state==='prepared'){
   say('Deleting project…');
   operation=await api('begin',{operation_id:operation.operation_id,delete_conversations:choice.checked});
   render(); // Show the confirmed, immutable choice while cleanup is in flight.
  }
  while(operation.state==='cleaning'&&operation.files_remaining>0){
   say('Removing project files… '+operation.files_remaining+' left.');
   operation=await api('step',{operation_id:operation.operation_id});
  }
  if(operation.state!=='complete'){say('Deleting project…');operation=await api('finish',{operation_id:operation.operation_id});}
  complete(operation);
 }catch(error){
  unknown=true;say(error.message);
 }finally{working=false;render();}
});
cancel.addEventListener('click',()=>{if(!working)dialog.close();});
dialog.addEventListener('cancel',event=>{if(working){event.preventDefault();say('Deletion is still processing. Closing cannot cancel server work.');}});
dialog.addEventListener('close',()=>{generation++;choice.checked=false;focusBack();plan=null;operation=null;unknown=false;});
window.tarvxProjectDelete={open};
})();
