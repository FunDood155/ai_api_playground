/* MODEL_01: real page/global endpoints, synthetic providers/storage/database only. */
'use strict';
const assert=require('node:assert/strict');
const G='gemini-3.6-flash',Q='groq:openai/gpt-oss-20b',O='openrouter:baidu/ernie-5.5-flash-preview:free';
const slots=['first','second','third','fourth','fifth'];
require('./groq_provider.cjs')({openrouter:true,mixed:true,run:async({scenario,login,choose,send,base})=>{
  const control=(page,data={})=>page.evaluate(async data=>(await fetch('/__test__/mixed',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(data)})).json(),data);
  async function open(page){await login(page);await control(page,{reset:true});await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>!window.tarvxChat.state().blocked);}
  async function tools(page){await page.evaluate(()=>revealOpenFallbackPanel());await page.locator('#fallback-mode').waitFor({state:'visible'});}
  async function save(page){await page.locator('#fallback-save').click();await page.waitForFunction(()=>!fallbackSaving&&!fallbackDirty);}
  async function configure(page,order,limit=3,mode='custom'){
    await tools(page);await page.locator('#fallback-mode').selectOption('off');await save(page);
    await choose(page,order[0]);await tools(page);await page.locator('#fallback-max-attempts').selectOption(String(limit));await page.locator('#fallback-mode').selectOption(mode);
    if(mode==='custom')for(let i=0;i<limit-1;i++)await page.locator('#fallback-'+slots[i]).selectOption(order[i+1]||'');
    await save(page);await page.locator('#tools-close').click();
  }
  await scenario('one global route, exact six recipients, ordered sequential attempts and one completion',async page=>{
    await open(page);const order=await page.evaluate(()=>['gemini-3.6-flash',...automaticBackupOrder.filter(id=>id!=='gemini-3.6-flash').slice(0,5)]);
    await configure(page,order,6);assert.equal(await page.locator('#route-summary').innerText(),'6 model recipients');
    assert.equal(await page.locator('#prompt-form #fallback-settings, #fallback-settings-toggle').count(),0);
    assert.equal(await page.locator('#route-details > summary').count(),1);await page.locator('#route-details > summary').click();
    assert.match(await page.locator('#provider-note').innerText(),/TARVX Key.*quota/s);assert.match(await page.locator('#route-risk').innerText(),/Cross-provider/);
    await control(page,{failures:Object.fromEntries(order.slice(0,-1).map(id=>[id,429]))});await send(page,'One six-model prompt');
    assert.deepEqual((await control(page)).calls.map(c=>c.model),order);
    assert.equal(await page.locator('.message.user-message').count(),2);assert.equal(await page.locator('.message.ai-message').count(),2);
  });
  await scenario('6 to 3 requires explicit cleanup, Off remains one and drafts survive',async page=>{
    await open(page);const order=await page.evaluate(()=>automaticBackupOrder.slice(0,6));await configure(page,order,6);
    await page.locator('#prompt-input').fill('Unsent protected draft');await tools(page);await page.locator('#fallback-max-attempts').selectOption('3');await page.locator('#fallback-save').click();
    assert.match(await page.locator('#fallback-status').innerText(),/Too many/);assert.equal(await page.locator('#fallback-fifth').inputValue(),order[5]);
    for(const slot of slots.slice(2))await page.locator('#fallback-'+slot).selectOption('');await save(page);
    await page.locator('#fallback-mode').selectOption('off');await page.locator('#fallback-max-attempts').selectOption('6');await save(page);
    assert.equal(await page.locator('#route-summary').innerText(),'1 model recipient');assert.equal(await page.locator('#prompt-input').inputValue(),'Unsent protected draft');
    await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),'Unsent protected draft');assert.equal(await page.locator('#fallback-mode').inputValue(),'off');
  });
  await scenario('stale tab cannot send or save, deliberate reload preserves draft',async(page,context)=>{
    await open(page);await page.locator('#prompt-input').fill('Keep across stale reload');const other=await context.newPage();await other.goto(base+'/');await choose(other,Q);
    await page.waitForFunction(()=>window.tarvxChat.state().blocked);assert(await page.locator('#send-button').isDisabled());assert.equal((await control(page)).calls.length,0);
    await tools(page);await page.locator('#global-routing-reload').click();await page.waitForLoadState('domcontentloaded');
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep across stale reload');assert.equal(await page.locator('#model-selector').inputValue(),Q);
    await other.close();
  });
  for(const primary of [G,Q,O])for(const limit of [3,6])await scenario('Automatic exact eligible order '+primary+' / '+limit,async page=>{
    await open(page);await configure(page,[primary],limit,'auto');const order=await page.evaluate(()=>effectiveOrder());assert.equal(order.length,limit);assert.equal(order[0],primary);
    assert.equal(new Set(order).size,limit);await control(page,{failures:Object.fromEntries(order.slice(0,-1).map(id=>[id,503]))});await send(page,'Automatic bounded chain');assert.deepEqual((await control(page)).calls.map(c=>c.model),order);
  });
  for(const code of [400,401,403,422,'unknown','empty'])await scenario('unsafe result stops a six chain '+code,async page=>{
    await open(page);const order=await page.evaluate(()=>automaticBackupOrder.slice(0,6));await configure(page,order,6);await control(page,{failures:{[order[0]]:code}});await send(page,'Never replay uncertain outcomes');assert.deepEqual((await control(page)).calls.map(c=>c.model),[order[0]]);
  });
  await scenario('profile links to shared global editor; archived chat cannot override routing',async page=>{
    await open(page);await configure(page,[Q,O,G]);await page.goto(base+'/dashboard?tab=profile');assert.equal(await page.locator('#default-model,#default-fallback-mode').count(),0);
    await page.getByRole('link',{name:/Models & Fallback/}).click();await page.locator('#fallback-mode').waitFor({state:'visible'});assert.equal(await page.locator('#model-selector').inputValue(),Q);
    const rejected=await page.evaluate(async()=>{const r=await fetch('/conversation/1/model',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({model_id:'gemini-3.8-flash'})});return r.status;});assert.equal(rejected,409);
  });
  for(const theme of ['dark','light','espresso','aqua','forest','plum','tarvx'])for(const width of [320,390,1366,1648])await scenario(theme+' Tools global settings '+width,async page=>{
    await open(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.keyboard.press('Alt+r');await page.locator('#fallback-mode').waitFor({state:'visible'});
    assert.equal(await page.locator('#fallback-mode').evaluate(n=>n===document.activeElement),true);
    assert.equal(await page.locator('#tools-sidebar #fallback-settings').count(),1);assert.equal(await page.locator('#fallback-settings [data-fallback-slot]').count(),5);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.keyboard.press('Escape');assert.equal(await page.locator('#tools-sidebar').isVisible(),false);assert.equal(await page.locator('#prompt-form #fallback-settings').count(),0);
  },{viewport:{width,height:844}});
}}).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
