/* Write-only credentials. Never persist, reflect, log or prefill secret inputs. */
(()=>{'use strict';
const dialog=document.getElementById('api-keys-dialog');if(!dialog)return;
const area=document.getElementById('api-keys-providers'),status=document.getElementById('api-keys-status');
const names={gemini:'Google Gemini',groq:'GroqCloud',openrouter:'OpenRouter'};
let state=null,busy=false,opener=null;
const say=text=>{status.textContent=text;};
async function api(data){if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('HTTPS is required before entering personal keys.');const options={cache:'no-store',credentials:'same-origin'};if(data){options.method='POST';options.headers={'Content-Type':'application/json','X-CSRF-Token':dialog.dataset.csrf};options.body=JSON.stringify(data);}
const r=await fetch('/account/api-keys',options);const value=await r.json();if(!r.ok)throw Error(value.error||'Settings could not be confirmed. Reload and review.');return value;}
function button(text,run){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=run;return b;}
function clearSecrets(){area.querySelectorAll('input').forEach(i=>i.value='');}
async function change(data){if(busy)return;busy=true;say('Saving…');area.querySelectorAll('button').forEach(b=>b.disabled=true);try{state=await api({...data,revision:state.revision});render();say('Saved. Existing conversations and drafts are unchanged.');document.dispatchEvent(new CustomEvent('tarvx-key-settings-changed',{detail:state}));}catch(e){say(e.message);clearSecrets();try{const previous=state?.revision;state=await api();render();if(previous!==state.revision)document.dispatchEvent(new CustomEvent('tarvx-key-settings-changed',{detail:state}));}catch(_){area.replaceChildren();}}finally{busy=false;}}
function render(){area.replaceChildren();for(const [provider,info] of Object.entries(state.providers)){
const card=document.createElement('section');card.className='api-key-card';const header=document.createElement('header'),title=document.createElement('h3');title.textContent=names[provider];const count=document.createElement('span');count.textContent='3 chat models';header.append(title,count);card.append(header);
const modes=document.createElement('div');modes.className='api-key-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label',names[provider]+' credential source');
for(const [mode,label] of [['app','TARVX Key'],['personal','My Key'],['disabled','Disable']]){const b=button(label,()=>change({provider,action:'mode',mode}));b.setAttribute('aria-pressed',String(info.mode===mode));b.disabled=!state.management_ready||(mode==='personal'&&!info.saved)||(mode==='app'&&!info.app_available)||(mode==='disabled'&&info.mode!=='disabled'&&(Object.values(state.providers).filter(p=>p.mode==='disabled').length>=2||Object.values(state.providers).filter(p=>p.usable).length===0||(info.usable&&Object.values(state.providers).filter(p=>p.usable).length===1)));modes.append(b);}card.append(modes);
const saved=document.createElement('p');saved.textContent=(info.saved?'Personal key saved securely.':'No personal key saved.')+(info.mode==='disabled'?' Three chat models hidden.':!info.usable?' Selected credential unavailable. Review before sending.':'');card.append(saved);
const actions=document.createElement('div');actions.className='api-key-actions';const form=document.createElement('form');form.className='api-key-editor';form.hidden=true;form.autocomplete='off';const label=document.createElement('label');label.textContent='New '+names[provider]+' key (write-only)';const input=document.createElement('input');input.type='password';input.autocomplete='off';input.maxLength=4096;input.minLength=16;input.required=true;input.spellcheck=false;input.setAttribute('aria-label',label.textContent);label.append(input);form.append(label);
const save=document.createElement('button');save.type='submit';save.textContent='Save key';const use=document.createElement('button');use.type='submit';use.value='personal';use.textContent='Save & use My Key';form.append(save,use,button('Cancel',()=>{input.value='';form.hidden=true;}));form.onsubmit=e=>{e.preventDefault();if(busy)return;const key=input.value;input.value='';form.hidden=true;change({provider,action:'save',key,...(e.submitter?.value==='personal'?{select_personal:true}:{})});};
const add=button(info.saved?'Replace key':'+ Add personal key',()=>{clearSecrets();form.hidden=false;input.focus();});add.disabled=!state.management_ready;actions.append(add);
if(info.saved){const remove=button('Remove',()=>{const selected=info.mode==='personal';if(selected&&!info.app_available){say('Select another safe mode before removing this key.');return;}
 if(card.querySelector('.api-key-remove-confirm'))return;
 clearSecrets();form.hidden=true;
 const confirmation=document.createElement('div');confirmation.className='api-key-remove-confirm';
 const message=document.createElement('p');message.textContent=selected?'Remove this key and explicitly switch this provider to TARVX Key?':'Remove the saved personal key?';
 const cancel=button('Cancel removal',()=>{confirmation.remove();remove.focus();});
 confirmation.append(message,button('Remove key',()=>change({provider,action:'remove',confirm_app:selected})),cancel);card.append(confirmation);cancel.focus();
});remove.disabled=!state.management_ready;actions.append(remove);}card.append(actions,form);area.append(card);}
if(!state.management_ready)say('Personal key management is unavailable until the reviewed migration and server encryption configuration are activated.');}
async function open(e){opener=e.currentTarget;dialog.showModal();say('Loading…');try{state=await api();render();}catch(e){area.replaceChildren();say(e.message);}}
document.querySelectorAll('[data-api-keys-open]').forEach(b=>b.addEventListener('click',open));document.getElementById('api-keys-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{clearSecrets();area.replaceChildren();(opener?.getClientRects().length?opener:document.getElementById("account-trigger"))?.focus();});
// Before chat sends this check catches other-tab edits without reading any key.
window.tarvxKeySettings={async verify(revision){const current=await api();if(current.revision!==revision){document.dispatchEvent(new CustomEvent('tarvx-key-settings-changed',{detail:current}));throw Error('API key settings changed. Review the current model and fallback recipients before sending again.');}}};
})();
