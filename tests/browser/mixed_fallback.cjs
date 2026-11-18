/* MODEL_02: real page/CAS endpoints, synthetic providers, accounts and database. */
'use strict';
const assert=require('node:assert/strict');
const G='gemini-3.6-flash',Q='groq:openai/gpt-oss-20b',O='openrouter:baidu/ernie-5.5-flash-preview:free';
const AUTO=[Q,'openrouter:nvidia/nemotron-3.5-lightning:free','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b',O,'openrouter:particle-ai/particle-1:free'];
const slots=['first','second','third','fourth','fifth'];
require('./groq_provider.cjs')({openrouter:true,mixed:true,run:async({scenario,login,choose,send,base})=>{
  const control=(page,data={})=>page.evaluate(async data=>(await fetch('/__test__/mixed',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(data)})).json(),data);
  const mode=(page,value)=>page.getByRole('radio',{name:{auto:'Automatic',custom:'Custom',off:'Off'}[value],exact:true}).check();
  async function open(page){await login(page);await control(page,{reset:true});await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>!window.tarvxChat.state().blocked);}
  async function tools(page){await page.evaluate(()=>revealOpenFallbackPanel());await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor();}
  async function save(page){
    await page.locator('#fallback-save').click();
    await page.waitForFunction(()=>!fallbackSaving || document.querySelector('#tarvx-confirm[open]'));
    const confirm=page.getByRole('button',{name:'Save these recipients',exact:true});if(await confirm.isVisible())await confirm.click();
    await page.waitForFunction(()=>!fallbackSaving&&!fallbackDirty&&!customReviewRequired());
    if(!await page.locator('#tools-sidebar').isVisible())await tools(page);
  }
  async function configure(page,order,limit=3,target='custom'){
    await tools(page);await mode(page,'auto');await page.locator('#fallback-max-attempts').selectOption(String(limit));await mode(page,target);
    if(target!=='auto')await page.locator('#fallback-primary').selectOption(order[0]);
    if(target==='custom'){
      while(await page.locator('[data-backup-row]:visible').count()>Math.max(1,order.length-1))await page.locator('[data-backup-row]:visible [data-backup-remove]').last().click();
      for(let i=0;i<order.length-1;i++){
        if(i>=await page.locator('[data-backup-row]:visible').count())await page.locator('#fallback-add-backup').click();
        await page.locator('#fallback-'+slots[i]).selectOption(order[i+1]);
      }
    }
    await save(page);if(await page.locator('#tools-sidebar').isVisible())await page.locator('#tools-close').click();
  }
  await scenario('one unified Custom list, six exact recipients and one completion',async page=>{
    await open(page);const order=[G,...AUTO.slice(0,5)];await configure(page,order,6);
    assert.equal(await page.locator('#route-summary').innerText(),'6 model recipients');
    assert.equal(await page.locator('#prompt-form #fallback-settings, #fallback-settings-toggle').count(),0);
    await page.locator('#route-details > summary').click();assert.match(await page.locator('#provider-note').innerText(),/TARVX Key.*quota/s);
    await control(page,{failures:Object.fromEntries(order.slice(0,-1).map(id=>[id,429]))});await send(page,'One six-model prompt');
    assert.deepEqual((await control(page)).calls.map(c=>c.model),order);
    assert.equal(await page.locator('.message.user-message').count(),2);assert.equal(await page.locator('.message.ai-message').count(),2);
  });
  await scenario('progressive backups, reorder, remove and explicit six to three reduction',async page=>{
    await open(page);await tools(page);await mode(page,'custom');
    assert.equal(await page.locator('#fallback-primary:visible,[data-fallback-slot]:visible').count(),2);
    assert(await page.locator('#fallback-save').isDisabled());
    await page.locator('#fallback-first').selectOption(Q);await page.locator('#fallback-add-backup').click();await page.locator('#fallback-second').selectOption(O);
    await page.locator('[data-backup-up="1"]').click();assert.deepEqual(await page.evaluate(()=>displayedBackups()),[O,Q]);
    await page.locator('[data-backup-remove="0"]').click();assert.deepEqual(await page.evaluate(()=>displayedBackups()),[Q]);
    assert(await page.locator('#fallback-first option[value="'+G+'"]').isDisabled());
    await save(page);await configure(page,AUTO,6);await page.locator('#prompt-input').fill('Protected draft');await tools(page);
    await page.locator('#fallback-max-attempts').selectOption('3');assert(await page.locator('#fallback-save').isDisabled());
    assert.match(await page.locator('#fallback-status').innerText(),/Remove extra backups/);
    assert.equal(await page.locator('#fallback-fifth').inputValue(),AUTO[5]);
    for(let i=0;i<3;i++)await page.locator('[data-backup-row]:visible [data-backup-remove]').last().click();
    await save(page);assert.deepEqual(await page.evaluate(()=>effectiveOrder()),AUTO.slice(0,3));
    await mode(page,'off');await save(page);assert.equal(await page.locator('#route-summary').innerText(),'1 model recipient');
    await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),'Protected draft');assert.equal(await page.locator('#fallback-mode').inputValue(),'off');
  });
  for(const cap of [3,6])await scenario('Automatic chooses exact non-Gemini primary and '+cap+' attempts',async page=>{
    await open(page);await configure(page,[],cap,'auto');
    assert.deepEqual(await page.evaluate(()=>effectiveOrder()),AUTO.slice(0,cap));
    assert.equal(await page.locator('#model-selector').inputValue(),Q);
    const server=await page.evaluate(async()=>(await fetch('/models/settings')).json());
    assert.equal(server.primary,G);assert.equal(server.effective_primary,Q);assert.deepEqual(server.order,AUTO.slice(0,cap));
    await tools(page);assert.equal(await page.locator('#fallback-primary').isVisible(),false);
    assert.deepEqual(await page.locator('#fallback-order-preview strong').allTextContents(),await page.evaluate(()=>effectiveOrder().map(modelName)));
    await page.locator('#tools-close').click();await control(page,{failures:Object.fromEntries(AUTO.slice(0,cap-1).map(id=>[id,503]))});
    await send(page,'Bounded Automatic route');assert.deepEqual((await control(page)).calls.map(c=>c.model),AUTO.slice(0,cap));
    await page.reload();assert.equal(await page.locator('#model-selector').inputValue(),Q);
  });
  await scenario('composer only stages primary; one exact global Save and no second confirmation',async page=>{
    await open(page);await configure(page,[],3,'auto');await page.locator('#prompt-input').fill('Keep this draft');
    const posts=[];page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/models/settings')posts.push(r.postDataJSON());});
    await page.locator('#model-selector').selectOption(G);
    assert.equal(await page.getByRole('dialog',{name:'Save global primary model?'}).count(),0);
    assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');assert.equal(await page.locator('#fallback-primary').inputValue(),G);
    assert.equal(await page.locator('#model-selector').inputValue(),Q);assert.equal(posts.length,0);assert(await page.locator('#send-button').isDisabled());
    await page.locator('#tools-close').click();assert.equal(posts.length,0);await tools(page);
    await page.locator('#fallback-first').selectOption(Q);await save(page);assert.equal(posts.length,1);
    assert.deepEqual(posts[0].confirmed_models,[G,Q]);assert.equal(posts[0].primary,G);assert.equal(posts[0].mode,'custom');
    assert.equal(await page.locator('#model-selector').inputValue(),G);assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this draft');
  });
  await scenario('pending send locks all new editor mutations and uncertainty never unlocks Send',async page=>{
    await open(page);await configure(page,[G,Q]);let arrived,release,posts=0;
    const started=new Promise(r=>{arrived=r;}),gate=new Promise(r=>{release=r;});
    await page.route(base+'/',async r=>{if(r.request().method()!=='POST')return r.continue();posts++;arrived();await gate;return r.abort();});
    try {
      await page.locator('#prompt-input').fill('Protected pending draft');await page.locator('#prompt-input').press('Enter');await started;
      for(const selector of ['#fallback-primary','#fallback-add-backup','[name="fallback-mode-choice"]','#fallback-first','[data-backup-remove="0"]'])assert.equal(await page.locator(selector).first().isDisabled(),true,selector);
      release();await page.waitForFunction(()=>!isRequestInProgress&&outcomeUnknown);
      assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(posts,1);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Protected pending draft');
    } finally {release();}
  });
  await scenario('stale tab cannot send/save; reload keeps message draft',async(page,context)=>{
    await open(page);await page.locator('#prompt-input').fill('Keep across stale reload');const other=await context.newPage();await other.goto(base+'/');await choose(other,Q);
    await page.waitForFunction(()=>window.tarvxChat.state().blocked);assert(await page.locator('#send-button').isDisabled());assert.equal((await control(page)).calls.length,0);
    await tools(page);await page.locator('.fallback-advanced > summary').click();await page.locator('#global-routing-reload').click();await page.waitForLoadState('domcontentloaded');
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep across stale reload');assert.equal(await page.locator('#model-selector').inputValue(),Q);await other.close();
  });
  for(const code of [400,401,403,422,'unknown','empty'])await scenario('unsafe result stops six-model chain '+code,async page=>{
    await open(page);await configure(page,AUTO,6);await control(page,{failures:{[Q]:code}});await send(page,'Never replay uncertain outcomes');assert.deepEqual((await control(page)).calls.map(c=>c.model),[Q]);
  });
  await scenario('Off never dispatches a backup even on a safe HTTP rejection',async page=>{
    await open(page);await configure(page,[G],6,'off');await control(page,{failures:{[G]:429}});await send(page,'Off is one attempt');assert.deepEqual((await control(page)).calls.map(c=>c.model),[G]);
  });
  await scenario('profile points to shared editor; historical chat overrides are rejected',async page=>{
    await open(page);await configure(page,[Q,O,G]);await page.goto(base+'/dashboard?tab=profile');assert.equal(await page.locator('#default-model,#default-fallback-mode').count(),0);
    await page.getByRole('link',{name:/Models & Fallback/}).click();await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor();assert.equal(await page.locator('#model-selector').inputValue(),Q);
    const rejected=await page.evaluate(async()=>{const r=await fetch('/conversation/1/model',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({model_id:'gemini-3.8-flash'})});return r.status;});assert.equal(rejected,409);
  });
  for(const theme of ['dark','light','espresso','aqua','forest','plum','tarvx'])for(const width of [320,390,1366,1648])await scenario(theme+' compact Tools '+width,async page=>{
    await open(page);await configure(page,[],6,'auto');await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.keyboard.press('Alt+r');
    assert.equal(await page.getByRole('radio',{name:'Automatic',exact:true}).evaluate(n=>n===document.activeElement),true);
    assert.equal(await page.locator('#fallback-order-preview li').count(),6);assert.equal(await page.locator('#fallback-primary').isVisible(),false);
    assert.equal(await page.locator('#fallback-save').count(),1);assert.equal(await page.locator('#fallback-provider-details').evaluate(n=>n.open),false);
    assert.equal(await page.locator('#model-availability-check').isVisible(),false);
    await page.locator('#fallback-provider-details > summary').click();assert.match(await page.locator('#fallback-provider-details').innerText(),/NVIDIA logging/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const box=await page.locator('#tools-sidebar').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
    await page.keyboard.press('Escape');assert.equal(await page.locator('#tools-sidebar').isVisible(),false);
  },{viewport:{width,height:844}});
}}).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
