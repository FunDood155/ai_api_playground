/* Actual Flask/Jinja UI with synthetic keys and offline provider/database fixtures. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({openrouter:true,apiKeys:true,run:async({scenario,login,base})=>{
 const Q='groq:openai/gpt-oss-20b',G='gemini-3.6-flash';
 const secret='synthetic-browser-personal-key-only';
 async function reset(page){await page.evaluate(async()=>fetch('/__test__/keys',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({reset:true})}));}
 async function open(page){await login(page);await reset(page);await page.goto(base+'/?conversation_id=1');await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.locator('.api-key-card').first().waitFor();}
 const card=(page,name)=>page.locator('.api-key-card').filter({has:page.getByRole('heading',{name,exact:true})});
 async function mode(page,name,label){await card(page,name).getByRole('button',{name:label,exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');}
 const popup=page=>page.getByRole('alertdialog');
 async function dismiss(page){await page.locator('#api-key-error-dismiss').click();await popup(page).waitFor({state:'hidden'});}
 async function save(page,name){const c=card(page,name);await c.getByRole('button',{name:/Add personal key/}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');assert.equal(await popup(page).isVisible(),false);}
 await scenario('Loading clears after fetch and More details stays compact',async page=>{
  await login(page);await reset(page);await page.goto(base+'/?conversation_id=1');
  let reads=0, release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/account/api-keys',async route=>{
   if(route.request().method()!=='GET')return route.continue();
   reads++;
   await gate;
   return route.continue();
  });
  try{
   await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
   assert.equal(await page.locator('#api-keys-status').textContent(),'Loading…');
  } finally {release();}
  await page.locator('.api-key-card').first().waitFor();
  assert.equal(await page.locator('#api-keys-status').textContent(),'');
  const details=page.locator('.api-keys-details'),summary=details.locator('summary');
  assert.equal(await details.locator('ul').isVisible(),false);
  await summary.focus();await page.keyboard.press('Enter');
  const disclosures=await details.locator('ul').innerText();
  for(const phrase of ['at least one usable chat provider','Groq Voice Input and Read Aloud','permission denial',
   'TARVX Key fallback','optional titles and Improve Prompt','Future access and quota','provider charges','does not cancel']){
   assert(disclosures.includes(phrase),phrase);
  }
  await summary.click();assert.equal(await details.locator('ul').isVisible(),false);
  for(const width of [1280,390,320]){
   await page.setViewportSize({width,height:800});
   assert(await page.locator('#api-keys-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   assert.equal(await page.locator('.api-key-card').count(),3);
   for(const provider of await page.locator('.api-key-card').all()){
    const information=await provider.locator('.api-key-information').boundingBox();
    const name=await provider.locator('h3').boundingBox();
    const modelCount=await provider.getByText('3 chat models').boundingBox();
    const modes=await provider.locator('.api-key-modes').boundingBox();
    const segments=await Promise.all((await provider.locator('.api-key-modes button').all()).map(segment=>segment.boundingBox()));
    const status=await provider.locator('.api-key-authorization-status').boundingBox();
    const add=await provider.getByRole('button',{name:'+ Add personal key',exact:true}).boundingBox();
    assert.equal(segments.length,3);
    assert(segments.every(segment=>Math.abs(segment.width-segments[0].width)<=1));
    assert(name.y+name.height<=modelCount.y && modelCount.y+modelCount.height<=status.y);
    assert(Math.abs(name.x-modelCount.x)<=1 && Math.abs(name.x-status.x)<=1);
    assert(modes.y+modes.height<=add.y);
    assert(Math.abs(add.x+add.width-modes.x-modes.width)<=1);
    if(width===1280){
     assert(information.x+information.width<modes.x);
     assert(Math.abs(information.y-modes.y)<=1);
    }else{
     assert(information.y+information.height<modes.y);
     assert(Math.abs(information.x-modes.x)<=1 && Math.abs(information.width-modes.width)<=1);
    }
   }
  }
  assert.equal(reads,1);
 });
 await scenario('Load failure replaces Loading with an error and reopening loads again',async page=>{
  await login(page);await reset(page);await page.goto(base+'/?conversation_id=1');
  let reads=0;
  await page.route('**/account/api-keys',route=>{
   if(route.request().method()!=='GET')return route.continue();
   reads++;
   return reads===1?route.fulfill({status:503,json:{error:'Synthetic failure'}}):route.continue();
  });
  await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
  await page.getByText("Couldn't load settings. Try again.",{exact:true}).waitFor();
  await reopen(page);
  assert.equal(await page.locator('#api-keys-status').textContent(),'');
  assert.equal(reads,2);
 });
 await scenario('authorized save selects My Key, write-only settings and remove confirmation',async page=>{
  await open(page);const c=card(page,'GroqCloud');assert(await c.getByRole('button',{name:'My Key',exact:true}).isDisabled());
  await save(page,'GroqCloud');assert.equal(await c.getByRole('button',{name:'My Key',exact:true}).getAttribute('aria-pressed'),'true');assert.equal(await c.locator('input').inputValue(),'');
  if(process.env.KEYS_SCREENSHOT_DIR)await page.evaluate(()=>document.documentElement.dataset.theme='graphite');
  for(const width of [1280,390,320]){
   await page.setViewportSize({width,height:800});
   assert.deepEqual(await c.locator('.api-key-actions button').allTextContents(),['Replace key','Reauthorize','Remove']);
   assert.match(await c.locator('.api-key-authorization-status').innerText(),/Authorized using/);
   assert(await c.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   if(process.env.KEYS_SCREENSHOT_DIR)await page.screenshot({path:process.env.KEYS_SCREENSHOT_DIR+'/keys-saved-'+width+'.png'});
  }
  const publicState=await page.evaluate(async()=>{const r=await fetch('/account/api-keys');return {body:await r.text(),cache:r.headers.get('cache-control')};});assert(!publicState.body.includes(secret));assert(!publicState.body.includes('ciphertext'));assert.match(publicState.cache,/no-store/);
  await c.getByRole('button',{name:'Remove',exact:true}).click();await page.getByRole('button',{name:'Remove key',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');assert.equal(await c.getByRole('button',{name:'TARVX Key',exact:true}).getAttribute('aria-pressed'),'true');assert.match(await c.innerText(),/No personal key/);
 });
 await scenario('Authorize and Save bootstraps a personal key without app keys and protects last usable provider',async page=>{
  await open(page);
  try {
   await page.evaluate(async()=>fetch('/__test__/keys',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({missing_apps:['gemini','groq','openrouter']})}));await page.locator('#api-keys-close').click();await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.locator('.api-key-card').first().waitFor();
   const c=card(page,'GroqCloud');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');assert.equal(await c.getByRole('button',{name:'My Key',exact:true}).getAttribute('aria-pressed'),'true');assert(await c.getByRole('button',{name:'Disable',exact:true}).isDisabled());
  } finally {await reset(page);}
 });
 await scenario('Disable filters composer and backups, preserves draft, blocks third disabled',async page=>{
  await open(page);await page.evaluate(()=>document.getElementById('prompt-input').value='Preserve my draft');await mode(page,'GroqCloud','Disable');await mode(page,'OpenRouter','Disable');
  assert(await card(page,'Google Gemini').getByRole('button',{name:'Disable',exact:true}).isDisabled());await page.locator('#api-keys-close').click();
  for(const id of ['model-selector','fallback-first','fallback-second'])assert.equal(await page.locator('#'+id+' option').evaluateAll(nodes=>nodes.filter(n=>/^(groq|openrouter):/.test(n.value)).length),0);
  assert.equal(await page.locator('#prompt-input').inputValue(),'Preserve my draft');
 });
 await scenario('historical disabled primary remains visible as unavailable and cannot send',async page=>{
  await open(page);await page.locator('#api-keys-close').click();await page.locator('#model-selector').selectOption(Q);await page.waitForFunction(id=>!modelSaving&&chatPageConfig.globalRouting.primary===id,Q);assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
  await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.locator('.api-key-card').first().waitFor();await mode(page,'GroqCloud','Disable');await page.locator('#api-keys-close').click();await page.reload();
  assert.equal(await page.locator('#model-selector').inputValue(),Q);assert.match(await page.locator('#model-selector option:checked').innerText(),/Unavailable/);await page.locator('#prompt-input').fill('Blocked draft');assert(await page.locator('#send-button').isDisabled());
 });
 await scenario('Automatic recipients and sources stay visible before sending without closing workspace',async page=>{
  await open(page);await page.locator('#api-keys-close').click();await page.evaluate(()=>revealOpenFallbackPanel());await page.getByRole('radio',{name:'Automatic',exact:true}).check();await page.locator('#tools-close').click();await page.locator('#tools-window').waitFor({state:'hidden'});
  await page.evaluate(()=>revealOpenFallbackPanel());if(await page.locator('#tools-sidebar').isVisible())await page.locator('#tools-close').click();await page.locator('#route-details > summary').click();const summary=page.locator('#provider-note');assert(await summary.isVisible());const preview=await page.locator('#composer-route-order').innerText();assert(preview.indexOf('GPT-OSS 20B')<preview.indexOf('Nemotron'));assert.match(preview,/TARVX Key/);assert.match(await summary.innerText(),/Cross-provider/);await page.locator('#prompt-input').fill('Private draft');assert.equal(await page.locator('#prompt-input').inputValue(),'Private draft');
 });
 await scenario('confirmed Automatic send persists exactly one user prompt and reply',async page=>{
  await open(page);await page.locator('#api-keys-close').click();await page.evaluate(()=>revealOpenFallbackPanel());await page.getByRole('radio',{name:'Automatic',exact:true}).check();await page.locator('#tools-close').click();await page.locator('#tools-window').waitFor({state:'hidden'});
  if(await page.locator('#tools-sidebar').isVisible())await page.locator('#tools-close').click();await page.locator('#prompt-input').fill('Approved automatic send');await page.locator('#send-button').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);assert.equal(await page.locator('.ai-message').count(),2);
 });
 await scenario('other-tab key revision blocks stale send before provider call',async page=>{
  await open(page);await page.locator('#api-keys-close').click();await page.evaluate(async()=>{const state=await(await fetch('/account/api-keys')).json();await fetch('/account/api-keys',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({provider:'groq',action:'mode',mode:'disabled',revision:state.revision})});});
  const replies=await page.locator('.ai-message').count();
  await page.locator('#prompt-input').fill('Stale draft');await page.locator('#send-button').click();
  await page.locator('#model-status').getByText('API key settings changed.',{exact:false}).waitFor();
  assert.equal(await page.locator('#prompt-input').inputValue(),'Stale draft');
  assert.equal(await page.locator('.ai-message').count(),replies);
 });
 await scenario('Switching to My Key updates the displayed route before direct send',async page=>{
  await open(page);await page.locator('#api-keys-close').click();await page.evaluate(()=>revealOpenFallbackPanel());
  await page.getByRole('radio',{name:'Automatic',exact:true}).check();
  await page.locator('#tools-close').click();
  await page.locator('#tools-window').waitFor({state:'hidden'});
  const before=await page.evaluate(()=>effectiveOrder());
  await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
  await page.locator('.api-key-card').first().waitFor();await save(page,'GroqCloud');
  await page.locator('#api-keys-close').click();
  await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
  assert.deepEqual(await page.evaluate(()=>effectiveOrder()),before);
  const prompt=page.locator('#prompt-input');
  await page.locator('#route-details > summary').click();
  assert.match(await page.locator('#composer-route-order').innerText(),/GPT-OSS 20B \(My Key\)/);
  const replies=await page.locator('.ai-message').count();
  await prompt.fill('Use the displayed credential source');await page.locator('#send-button').click();
  await page.waitForFunction(()=>!window.tarvxChat.state().busy);
  assert.equal(await page.locator('#tools-window[open], #tarvx-confirm[open]').count(),0);
  assert.equal(await page.locator('.ai-message').count(),replies+1);
 });

 async function control(page,data){return page.evaluate(async data=>(await fetch('/__test__/keys',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(data)})).json(),data);}
 async function reopen(page){await page.locator('#api-keys-close').click();await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.locator('.api-key-card').first().waitFor();}
 await scenario('Cancel clears input; editor has exactly Cancel and Authorize & Save',async page=>{
  await open(page);const c=card(page,'Google Gemini');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);
  assert.deepEqual(await c.locator('form button').allTextContents(),['Cancel','Authorize & Save']);await c.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await c.locator('input').inputValue(),'');assert.equal((await control(page,{})).calls,0);
 });
 await scenario('invalid plausible key cannot save, replace or unlock My Key',async page=>{
  await open(page);await save(page,'Google Gemini');await mode(page,'GroqCloud','Disable');await mode(page,'OpenRouter','Disable');
  const before=await page.evaluate(async()=>(await fetch('/account/api-keys')).json());const c=card(page,'Google Gemini');await c.getByRole('button',{name:'Replace key',exact:true}).click();await c.locator('input').fill('plausible-but-invalid-key');await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('Key rejected'));
  assert.equal(await c.locator('input').inputValue(),'');assert.equal((await page.evaluate(async()=>(await fetch('/account/api-keys')).json())).revision,before.revision);assert.equal((await control(page,{})).calls,2);assert.equal(await popup(page).count(),1);assert.match(await popup(page).innerText(),/provider rejected authorization/);await dismiss(page);await page.waitForFunction(()=>document.activeElement?.matches('[data-key-provider=gemini] input'));assert.equal(await c.locator('input').evaluate(n=>n===document.activeElement),true);
 });
 await scenario('legacy selected key stays stored but unusable until explicit Reauthorize',async page=>{
  await open(page);await control(page,{legacy:'groq'});await reopen(page);const c=card(page,'GroqCloud');assert.match(await c.innerText(),/Verification needed/);assert(await c.getByRole('button',{name:'My Key',exact:true}).isDisabled());await c.getByRole('button',{name:'Reauthorize',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');assert.equal(await c.getByRole('button',{name:'My Key',exact:true}).getAttribute('aria-pressed'),'true');
 });
 await scenario('quota is inconclusive, no save or automatic retry',async page=>{
  await open(page);await control(page,{verification:'quota'});const c=card(page,'OpenRouter');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('quota'));assert.match(await c.innerText(),/No personal key/);assert.equal((await control(page,{})).calls,1);assert.match(await popup(page).innerText(),/rate or quota limit/);await dismiss(page);
 });
 await scenario('one in-flight authorization survives close without duplicate submit',async page=>{
  await open(page);await control(page,{verification:'slow'});const c=card(page,'GroqCloud');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();assert(await c.getByRole('button',{name:'Authorize & Save',exact:true}).isDisabled());await page.locator('#api-keys-close').click();await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');assert.equal((await control(page,{})).calls,1);
 });
 await scenario('authorization completed while closed retains verified receipt on reopening',async page=>{
  await open(page);
  let release, finished;
  const gate=new Promise(resolve=>{release=resolve;});
  const posted=new Promise(resolve=>{finished=resolve;});
  await page.route('**/account/api-keys',async route=>{
   if(route.request().method()!=='POST')return route.continue();
   const response=await route.fetch();
   finished();
   await gate;
   await route.fulfill({response});
  });
  const c=card(page,'GroqCloud');
  try{
   await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();
   await c.locator('input').fill(secret);
   await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();
   await posted;
   await page.locator('#api-keys-close').click();
   await page.evaluate(()=>{window.closedSaveFinished=false;document.addEventListener('tarvx-key-settings-changed',()=>{window.closedSaveFinished=true;},{once:true});});
   release();await page.waitForFunction(()=>window.closedSaveFinished);
   await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
   await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');
   assert.equal(await c.getByRole('button',{name:'My Key',exact:true}).getAttribute('aria-pressed'),'true');
   assert.equal((await control(page,{})).calls,1);
  }finally{release();}
 });
 await scenario('lost save acknowledgement reports unknown and reads state without resubmitting',async page=>{
  await open(page);let posts=0;
  await page.route('**/account/api-keys',async route=>{
   if(route.request().method()!=='POST')return route.continue();posts++;
   await route.fetch();await route.abort('failed');
  });
  const c=card(page,'GroqCloud');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('outcome could not be confirmed'));
  assert.match(await popup(page).innerText(),/save outcome could not be confirmed/);assert(!((await popup(page).innerText()).includes('did not save')));await page.keyboard.press('Escape');assert(await page.locator('#api-keys-dialog').isVisible());assert.equal(posts,1);assert.match(await c.innerText(),/Authorized using/);assert.equal(await c.getByRole('button',{name:'My Key',exact:true}).getAttribute('aria-pressed'),'true');assert.equal((await control(page,{})).calls,1);
 });

 for(const kind of ['provider','network','malformed','stale'])await scenario(kind+' authorization failure has safe truthful popup and never auto retries',async page=>{
  await open(page);let posts=0;const before=await page.evaluate(async()=>(await fetch('/account/api-keys')).json());
  await page.route('**/account/api-keys',route=>{
   if(route.request().method()!=='POST')return route.continue();posts++;
   if(kind==='network')return route.abort('failed');
   if(kind==='malformed')return route.fulfill({status:200,body:'PRIVATE '+secret});
   return route.fulfill({status:kind==='stale'?409:503,json:{error:'PRIVATE '+secret,...(kind==='provider'?{save_outcome:'not_saved'}:{})}});
  });
  const c=card(page,'GroqCloud');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await popup(page).waitFor();
  const text=await popup(page).innerText();assert(!text.includes('PRIVATE')&&!text.includes(secret));assert(!text.includes('provider rejected'));
  if(kind==='provider'){assert.match(text,/inconclusive/);assert.match(text,/did not save/);}else {assert.match(text,/save outcome could not be confirmed/);assert(!text.includes('did not save'));}
  await page.waitForFunction(()=>document.querySelector('#api-keys-status').getAttribute('aria-live')==='off');assert.equal(posts,1);const after=await page.evaluate(async()=>(await fetch('/account/api-keys')).json());assert.equal(after.revision,before.revision);await dismiss(page);
 });
 await scenario('popup appears before a held settings refresh and dismisses with keyboard only',async page=>{
  await open(page);let release;const held=new Promise(resolve=>release=resolve);let refreshing=false,posts=0;await page.route('**/account/api-keys',async route=>{
   if(route.request().method()==='POST'){posts++;refreshing=true;return route.fulfill({status:422,json:{save_outcome:'not_saved',error:'PRIVATE'}});}
   if(refreshing)await held;return route.continue();
  });
  const c=card(page,'Google Gemini');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await popup(page).waitFor();assert.equal(await page.evaluate(()=>document.activeElement.id),'api-key-error-dismiss');await page.keyboard.press('Tab');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'api-key-error-dismiss');await page.keyboard.press('Escape');assert(await page.locator('#api-keys-dialog').isVisible());release();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('Key rejected'));assert.equal(posts,1);
 });
 await scenario('failed reauthorization retains verified key and restores Reauthorize focus',async page=>{
  await open(page);await save(page,'GroqCloud');const before=await page.evaluate(async()=>(await fetch('/account/api-keys')).json());await control(page,{verification:'invalid'});const c=card(page,'GroqCloud');await c.getByRole('button',{name:'Reauthorize',exact:true}).click();await popup(page).waitFor();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('Key rejected'));await dismiss(page);await page.waitForFunction(()=>document.activeElement?.dataset.keyAction==='reauthorize');assert.equal(await c.getByRole('button',{name:'Reauthorize',exact:true}).evaluate(n=>n===document.activeElement),true);assert.equal((await page.evaluate(async()=>(await fetch('/account/api-keys')).json())).revision,before.revision);
 });
 await scenario('failure after closing is shown once on reopen without interrupting other UI',async page=>{
  await open(page);let held;const request=page.waitForRequest(r=>r.url().endsWith('/account/api-keys')&&r.method()==='POST');await page.route('**/account/api-keys',route=>{if(route.request().method()==='POST'){held=route;return;}return route.continue();});const c=card(page,'OpenRouter');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await request;await page.locator('#api-keys-close').click();const refresh=page.waitForResponse(r=>r.url().endsWith('/account/api-keys')&&r.request().method()==='GET');await held.fulfill({status:422,json:{save_outcome:'not_saved',error:'PRIVATE'}});await refresh;assert.equal(await popup(page).isVisible(),false);await page.locator('#account-trigger').click();await page.getByRole('button',{name:'My API Keys',exact:true}).click();await popup(page).waitFor();assert.equal(await page.locator('#api-key-error-dialog[open]').count(),1);await dismiss(page);await page.locator('#api-keys-close').click();await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());await page.locator('.api-key-card').first().waitFor();assert.equal(await popup(page).isVisible(),false);
 });
 for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1440,390,320])await scenario('authorization popup '+theme+' '+width+' stays visible above scrolled editor with focus',async page=>{
  await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);const c=card(page,'OpenRouter');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill('plausible-but-invalid-key');await c.getByRole('button',{name:'Authorize & Save',exact:true}).click();await popup(page).waitFor();await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent.includes('Key rejected'));
  assert.equal(await popup(page).getAttribute('aria-modal'),'true');assert.equal(await popup(page).getAttribute('aria-describedby'),'api-key-error-message');assert.equal(await page.locator('#api-keys-status').getAttribute('aria-live'),'off');
  for(const bottom of [false,true]){await page.locator('#api-keys-dialog').evaluate((n,bottom)=>n.scrollTop=bottom?n.scrollHeight:0,bottom);const box=await popup(page).boundingBox();const height=page.viewportSize().height;assert(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1);assert(await popup(page).evaluate(n=>n.scrollWidth<=n.clientWidth+1));assert.equal(await page.evaluate(()=>document.activeElement.id),'api-key-error-dismiss');}
  const colors=await popup(page).evaluate(n=>[getComputedStyle(n).color,getComputedStyle(n).backgroundColor]);assert.notEqual(colors[0],colors[1]);if(process.env.KEY_POPUP_SCREENSHOTS&&theme==='graphite')await page.screenshot({path:process.env.KEY_POPUP_SCREENSHOTS+'/popup-'+width+'.png'});await page.keyboard.press('Escape');assert.equal(await popup(page).isVisible(),false);assert(await page.locator('#api-keys-dialog').isVisible());await page.waitForFunction(()=>document.activeElement?.matches('[data-key-provider=openrouter] input'));assert.equal(await c.locator('input').evaluate(n=>n===document.activeElement),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#api-keys-dialog').isVisible(),false);
 },{viewport:{width,height:width===1440?900:600},...(width<700?{isMobile:true,hasTouch:true}:{})});
 for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [320,390,1440])await scenario('key manager '+theme+' '+width+' geometry, keyboard and theme colors',async page=>{
  await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);const d=page.locator('#api-keys-dialog');const box=await d.boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  const c=card(page,'Google Gemini');await c.getByRole('button',{name:'+ Add personal key',exact:true}).click();await c.locator('input').fill(secret);assert.equal(await c.locator('input').getAttribute('type'),'password');assert(await c.locator('form').evaluate(n=>n.scrollWidth<=n.clientWidth+1));await c.getByRole('button',{name:'Cancel',exact:true}).focus();await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Authorize & Save');
  const colors=await d.evaluate(n=>{const c=getComputedStyle(n);return[c.color,c.backgroundColor];});assert.notEqual(colors[0],colors[1]);if(process.env.KEYS_SCREENSHOT_DIR&&theme==='graphite')await page.screenshot({path:process.env.KEYS_SCREENSHOT_DIR+'/keys-'+width+'.png'});await page.keyboard.press('Escape');assert.equal(await d.isVisible(),false);
 },{viewport:{width,height:900}});
}}).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
