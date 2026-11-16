/* Write-only keys. Authorization uses quota; closing is not upstream cancellation. */
(()=>{'use strict';
const dialog=document.getElementById('api-keys-dialog');if(!dialog)return;
const area=document.getElementById('api-keys-providers'),status=document.getElementById('api-keys-status');
const names={gemini:'Google Gemini',groq:'GroqCloud',openrouter:'OpenRouter'};
let state=null,busy=false,opener=null;
const say=text=>{status.textContent=text;};
async function api(data){
 if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('HTTPS is required before entering personal keys.');
 const options={cache:'no-store',credentials:'same-origin'};
 if(data){options.method='POST';options.headers={'Content-Type':'application/json','X-CSRF-Token':dialog.dataset.csrf};options.body=JSON.stringify(data);}
 const response=await fetch('/account/api-keys',options);let value;
 try{value=await response.json();}catch(_){throw Error('Save outcome could not be confirmed. Reopen My API Keys and review before trying again.');}
 if(!response.ok)throw Object.assign(Error(value.error||'Settings could not be confirmed. Reopen and review.'),{notSaved:value.save_outcome==='not_saved'});
 return value;
}
function button(text,run){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=run;return b;}
function clearSecrets(){area.querySelectorAll('input').forEach(i=>i.value='');}
function changed(){document.dispatchEvent(new CustomEvent('tarvx-key-settings-changed',{detail:state}));}
function openEditor(provider){if(busy)return;clearSecrets();const card=area.querySelector('[data-key-provider="'+provider+'"]');const form=card?.querySelector('form');if(form){form.hidden=false;form.querySelector('input').focus();}}
async function change(data){
 if(busy)return;busy=true;const authorization=['authorize','reauthorize'].includes(data.action);
 say(authorization?'Checking '+names[data.provider]+' key… Closing will not cancel an upstream request.':'Saving…');
 area.querySelectorAll('button,input').forEach(b=>b.disabled=true);
 try{
  state=await api({...data,revision:state.revision});busy=false;render();
  const info=state.providers[data.provider];
  say(authorization?'Authorized using '+info.authorized_model_label+' · Saved and My Key selected.':'Saved. Existing conversations and drafts are unchanged.');changed();
 }catch(error){
  busy=false;clearSecrets();const message=error.notSaved?error.message:'Save outcome could not be confirmed. Reopen My API Keys and review current state before trying again.';
  try{const previous=state?.revision;state=await api();render();if(previous!==state.revision)changed();if(error.notSaved&&data.action==='authorize')openEditor(data.provider);}
  catch(_){area.replaceChildren();}
  say(message);
 }finally{busy=false;}
}
function render(){
 area.replaceChildren();
 for(const [provider,info] of Object.entries(state.providers)){
  const card=document.createElement('section');card.className='api-key-card';card.dataset.keyProvider=provider;
  const header=document.createElement('header'),title=document.createElement('h3'),count=document.createElement('span');
  title.textContent=names[provider];count.textContent='3 chat models';header.append(title,count);card.append(header);
  const modes=document.createElement('div');modes.className='api-key-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label',names[provider]+' credential source');
  const usable=Object.values(state.providers).filter(p=>p.usable).length,disabled=Object.values(state.providers).filter(p=>p.mode==='disabled').length;
  for(const [mode,label] of [['app','TARVX Key'],['personal','My Key'],['disabled','Disable']]){
   const b=button(label,()=>change({provider,action:'mode',mode}));b.setAttribute('aria-pressed',String(info.mode===mode));
   b.disabled=busy||!state.management_ready||(mode==='personal'&&!info.authorized)||(mode==='app'&&!info.app_available)||(mode==='disabled'&&info.mode!=='disabled'&&(disabled>=2||usable===0||(info.usable&&usable===1)));modes.append(b);
  }
  card.append(modes);const saved=document.createElement('p');saved.className='api-key-authorization-status';
  saved.textContent=info.authorized?'Authorized using '+info.authorized_model_label+'.':info.saved?'Verification needed. Reauthorize or replace this saved key.':'No personal key saved.';
  if(info.mode==='disabled')saved.textContent+=' Three chat models hidden.';
  else if(!info.usable)saved.textContent+=' Selected credential unavailable; review before sending.';
  card.append(saved);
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
   const reauthorize=button('Reauthorize',()=>change({provider,action:'reauthorize'}));reauthorize.disabled=busy||!state.management_ready;controls.append(reauthorize);
   const remove=button('Remove',()=>{
    const selected=info.mode==='personal';if(selected&&!info.app_available){say('Select another safe mode before removing this key.');return;}
    if(card.querySelector('.api-key-remove-confirm'))return;clearSecrets();form.hidden=true;
    const confirmation=document.createElement('div');confirmation.className='api-key-remove-confirm';const message=document.createElement('p');
    message.textContent=selected?'Remove this key and explicitly switch this provider to TARVX Key?':'Remove the saved personal key?';
    const cancelRemove=button('Cancel removal',()=>{confirmation.remove();remove.focus();});
    confirmation.append(message,button('Remove key',()=>change({provider,action:'remove',confirm_app:selected})),cancelRemove);card.append(confirmation);cancelRemove.focus();
   });remove.disabled=busy||!state.management_ready;controls.append(remove);
  }
  card.append(controls,form);area.append(card);
 }
 if(!state.management_ready)say('Personal key management is unavailable until migration, encryption and activation are ready.');
}
async function open(e){opener=e.currentTarget;dialog.showModal();if(busy){render();say('Authorization is still finishing; do not resubmit.');return;}say('Loading…');try{state=await api();render();}catch(_){area.replaceChildren();say('Key settings could not be loaded. No new operation was submitted.');}}
document.querySelectorAll('[data-api-keys-open]').forEach(b=>b.addEventListener('click',open));
document.getElementById('api-keys-close').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{clearSecrets();area.replaceChildren();(opener?.getClientRects().length?opener:document.getElementById('account-trigger'))?.focus();});
window.tarvxKeySettings={async verify(revision){const current=await api();if(current.revision!==revision){state=current;changed();throw Error('API key settings changed. Review model recipients before sending again.');}}};
})();
