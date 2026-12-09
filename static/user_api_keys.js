/* Write-only keys. Authorization uses quota; closing is not upstream cancellation. */
(()=>{'use strict';
const dialog=document.getElementById('api-keys-dialog');if(!dialog)return;
const area=document.getElementById('api-keys-providers'),status=document.getElementById('api-keys-status');
const names={gemini:'Google Gemini',groq:'GroqCloud',openrouter:'OpenRouter'};
const errorDialog=document.getElementById('api-key-error-dialog'),errorDismiss=document.getElementById('api-key-error-dismiss');
const details=dialog.querySelector('.api-keys-details');
let state=null,busy=false,opener=null,pendingError=null;
let settingsLoad=null,opening=0,successTimer,progress='',recentSave=null;
function say(text,notification=false){
 clearTimeout(successTimer);
 status.setAttribute('aria-live',notification?'off':'polite');
 status.textContent=text;
}
async function api(data){
 if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('HTTPS is required before entering personal keys.');
 const options={cache:'no-store',credentials:'same-origin'};
 if(data){options.method='POST';options.headers={'Content-Type':'application/json','X-CSRF-Token':dialog.dataset.csrf};options.body=JSON.stringify(data);}
 const response=await fetch('/account/api-keys',options);let value;
 try{value=await response.json();}catch(_){throw Error('Save outcome could not be confirmed. Reopen My API Keys and review before trying again.');}
 if(!response.ok)throw Object.assign(Error(value.error||'Settings could not be confirmed. Reopen and review.'),{notSaved:value.save_outcome==='not_saved',status:response.status});
 return value;
}
function button(text,run){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=run;return b;}
function showSaved(){
 say('Saved successfully.');
 successTimer=setTimeout(()=>{recentSave=null;say('');},3500);
}
function clearSecrets(){area.querySelectorAll('input').forEach(i=>i.value='');}
function changed(){document.dispatchEvent(new CustomEvent('tarvx-key-settings-changed',{detail:state}));}
function openEditor(provider){if(busy)return;clearSecrets();const card=area.querySelector('[data-key-provider="'+provider+'"]');const form=card?.querySelector('form');if(form){form.hidden=false;if(!errorDialog.open)form.querySelector('input').focus();}}
function authorizationFeedback(error){
 // Only the server's definitive no-save marker plus HTTP category can establish
 // rejection/quota. Never put arbitrary API or upstream error strings in a notice.
 if(error.notSaved&&error.status===422)return {title:'API key authorization failed',message:'The provider rejected authorization. Check your key and its supported model permissions before trying again. This attempt did not save a key.',inline:'Key rejected. Review the authorization notice.'};
 if(error.notSaved&&error.status===429)return {title:'Authorization rate or quota limit',message:'Unable to verify because of a rate or quota limit. Try again later. This attempt did not save a key.',inline:'Unable to verify because of a rate or quota limit. Try again later.'};
 if(error.notSaved&&error.status===409)return {title:'Authorization is still finishing',message:'Another authorization may still be in progress. Review current key settings before submitting again.',inline:'Authorization is still finishing. Review current key settings.'};
 if(error.notSaved)return {title:'Could not confirm authorization',message:'The provider may be unavailable or the verification response was inconclusive. Review key settings before trying again. This attempt did not save a key.',inline:'Unable to verify provider access. Review the authorization notice.'};
 return {title:'Review API key settings',message:'Settings may have changed, or authorization and its save outcome could not be confirmed. Reopen My API Keys and review the current settings before trying again.',inline:'Save outcome could not be confirmed. Reopen My API Keys and review current state before trying again.'};
}
function presentError(){
 if(!pendingError||!dialog.open||errorDialog.open)return;
 document.getElementById('api-key-error-title').textContent=pendingError.feedback.title;
 document.getElementById('api-key-error-message').textContent=pendingError.feedback.message;
 errorDialog.showModal();errorDismiss.focus({preventScroll:true});
}
function dismissError(){errorDialog.close();}
errorDismiss.onclick=dismissError;
errorDialog.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();dismissError();});
errorDialog.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();dismissError();}});
errorDialog.addEventListener('close',()=>{
 const previous=pendingError;pendingError=null;
 if(!dialog.open)return;
 const card=area.querySelector('[data-key-provider="'+previous?.provider+'"]');
 const candidates=[previous?.action==='reauthorize'?card?.querySelector('[data-key-action=reauthorize]'):card?.querySelector('form:not([hidden]) input'),card?.querySelector('.api-key-actions button:not(:disabled)'),document.getElementById('api-keys-close')];
 candidates.find(n=>n&&!n.disabled&&n.getClientRects().length)?.focus({preventScroll:true});
});
async function change(data){
 if(busy)return;pendingError=null;recentSave=null;busy=true;const authorization=['authorize','reauthorize'].includes(data.action);
 progress=authorization?'Checking '+names[data.provider]+' key… Closing will not cancel an upstream request.':'Saving…';
 say(progress);
 area.querySelectorAll('button,input').forEach(b=>b.disabled=true);
 try{
  state=await api({...data,revision:state.revision});busy=false;
  recentSave={revision:state.revision,expires:Date.now()+30000};
  if(dialog.open){
   render();
   showSaved();
  }
  changed();
 }catch(error){
  clearSecrets();const feedback=authorization?authorizationFeedback(error):null;
  const message=feedback?feedback.inline:(error.notSaved?error.message:'Save outcome could not be confirmed. Reopen My API Keys and review current state before trying again.');
  progress=message;
  if(feedback){pendingError={feedback,provider:data.provider,action:data.action};presentError();} // Do not wait for a settings refresh to make the error visible.
  try{
   const previous=state?.revision;
   state=await api();busy=false;
   if(dialog.open){render();if(error.notSaved&&data.action==='authorize')openEditor(data.provider);}
   if(previous!==state.revision)changed();
  }catch(_){area.replaceChildren();}
  if(dialog.open)say(message,authorization);
 }finally{busy=false;}
}
function render(){
 area.replaceChildren();
 for(const [provider,info] of Object.entries(state.providers)){
  const card=document.createElement('section');card.className='api-key-card';card.dataset.keyProvider=provider;
  const information=document.createElement('div');information.className='api-key-information';
  const credentialControls=document.createElement('div');credentialControls.className='api-key-controls';
  const header=document.createElement('header'),title=document.createElement('h3'),count=document.createElement('span');
  title.textContent=names[provider];count.textContent='3 chat models';header.append(title,count);
  const modes=document.createElement('div');modes.className='api-key-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label',names[provider]+' credential source');
  const usable=Object.values(state.providers).filter(p=>p.usable).length,disabled=Object.values(state.providers).filter(p=>p.mode==='disabled').length;
  for(const [mode,label] of [['app','TARVX Key'],['personal','My Key'],['disabled','Disable']]){
   const b=button(label,()=>change({provider,action:'mode',mode}));b.setAttribute('aria-pressed',String(info.mode===mode));
   b.disabled=busy||!state.management_ready||(mode==='personal'&&!info.authorized)||(mode==='app'&&!info.app_available)||(mode==='disabled'&&info.mode!=='disabled'&&(disabled>=2||usable===0||(info.usable&&usable===1)));modes.append(b);
  }
  const saved=document.createElement('p');saved.className='api-key-authorization-status';
  saved.textContent=info.authorized?'Authorized using '+info.authorized_model_label+'.':info.saved?'Verification needed. Reauthorize or replace this saved key.':'No personal key saved.';
  if(info.mode==='disabled')saved.textContent+=' Three chat models hidden.';
  else if(!info.usable)saved.textContent+=' Selected credential unavailable; review before sending.';
  const form=document.createElement('form');form.className='api-key-editor';form.hidden=true;form.autocomplete='off';
  const label=document.createElement('label');label.textContent='New '+names[provider]+' key (write-only)';
  const input=document.createElement('input');input.type='password';input.autocomplete='off';input.maxLength=4096;input.minLength=16;input.required=true;input.spellcheck=false;input.setAttribute('aria-label',label.textContent);label.append(input);form.append(label);
  const notice=document.createElement('p');notice.className='api-key-verification-notice';notice.textContent='Authorization tests up to three supported models using a short synthetic request. It can use quota and incur provider charges. One success proves only the tested model at that instant.';form.append(notice);
  const actions=document.createElement('div');actions.className='api-key-editor-actions';
  const cancel=button('Cancel',()=>{input.value='';form.hidden=true;});const authorize=document.createElement('button');authorize.type='submit';authorize.textContent='Authorize & Save';actions.append(cancel,authorize);form.append(actions);
  form.onsubmit=e=>{e.preventDefault();if(busy)return;const key=input.value;input.value='';change({provider,action:'authorize',key});};
  const controls=document.createElement('div');controls.className='api-key-actions';
  const add=button(info.saved?'Replace key':'+ Add personal key',()=>openEditor(provider));add.disabled=busy||!state.management_ready;controls.append(add);
  if(info.saved){
   const reauthorize=button('Reauthorize',()=>change({provider,action:'reauthorize'}));reauthorize.dataset.keyAction='reauthorize';reauthorize.disabled=busy||!state.management_ready;controls.append(reauthorize);
   const remove=button('Remove',()=>{
    const selected=info.mode==='personal';if(selected&&!info.app_available){say('Select another safe mode before removing this key.');return;}
    if(card.querySelector('.api-key-remove-confirm'))return;clearSecrets();form.hidden=true;
    const confirmation=document.createElement('div');confirmation.className='api-key-remove-confirm';const message=document.createElement('p');
    message.textContent=selected?'Remove this key and explicitly switch this provider to TARVX Key?':'Remove the saved personal key?';
    const cancelRemove=button('Cancel removal',()=>{confirmation.remove();remove.focus();});
    confirmation.append(message,button('Remove key',()=>change({provider,action:'remove',confirm_app:selected})),cancelRemove);card.append(confirmation);cancelRemove.focus();
   });remove.disabled=busy||!state.management_ready;controls.append(remove);
  }
  information.append(header,saved);
  credentialControls.append(modes,controls);
  card.append(information,credentialControls,form);area.append(card);
 }
 if(!state.management_ready)say('Personal key management is unavailable until migration, encryption and activation are ready.');
}
async function open(e){
 if(dialog.open)return;
 const request=++opening;
 opener=e.currentTarget;details.open=false;area.replaceChildren();dialog.showModal();presentError();
 if(busy){if(state)render();say(progress,Boolean(pendingError));return;}
 say('Loading…');
 settingsLoad ||= api().finally(()=>{settingsLoad=null;});
 try{
  const current=await settingsLoad;
  if(request!==opening||!dialog.open)return;
  state=current;say('');render();
  // The save may have finished just before closing, or while closed. Only
  // display the receipt after a fresh read confirms the same revision.
  if(recentSave?.revision===current.revision&&recentSave.expires>Date.now())showSaved();
  else recentSave=null;
 }catch(_){
  if(request===opening&&dialog.open){area.replaceChildren();say("Couldn't load settings. Try again.");}
 }
}
document.querySelectorAll('[data-api-keys-open]').forEach(b=>b.addEventListener('click',open));
document.getElementById('api-keys-close').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{
 if(dialog.open)return;
 if(errorDialog.open)errorDialog.close();
 clearSecrets();area.replaceChildren();say('');
 (opener?.getClientRects().length?opener:document.getElementById('account-trigger'))?.focus();
});
window.tarvxKeySettings={async verify(revision){const current=await api();if(current.revision!==revision){state=current;changed();throw Error('API key settings changed. Review model recipients before sending again.');}}};
})();
