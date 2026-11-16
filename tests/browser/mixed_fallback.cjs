/* Explicit Custom plans with deterministic synthetic provider/DB responses. */
'use strict';
const assert=require('node:assert/strict');
const G='gemini-3.6-flash',Q='groq:openai/gpt-oss-20b',O='openrouter:baidu/ernie-5.5-flash-preview:free';
require('./groq_provider.cjs')({openrouter:true,mixed:true,run:async({scenario,login,choose,send,base})=>{
  async function control(page,data={}) {
    return page.evaluate(async data=>(await fetch('/__test__/mixed',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(data)})).json(),data);
  }
  async function open(page) {await login(page);await page.evaluate(()=>fetch('/__test__/groq',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'reset'})}));await control(page,{reset:true});await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>!window.tarvxChat.state().blocked);}
  async function configure(page,order) {
    await choose(page,order[0]);
    if(!await page.locator('#fallback-settings').isVisible())await page.locator('#fallback-settings-toggle').click();
    await page.locator('#fallback-mode').selectOption('custom');
    await page.locator('#fallback-first').selectOption(order[1]);
    await page.locator('#fallback-second').selectOption(order[2]||'');
    await page.locator('#fallback-save').click();await page.waitForFunction(()=>!fallbackSaving&&!fallbackDirty&&!customReviewRequired());
    assert((await page.locator('#fallback-order-preview').textContent()).includes(' → '));
  }
  await scenario('recipient disclosure matches the selected chain, keeps policy warning and exposes ordered key sources',async page=>{
    await open(page);await configure(page,[G,Q,O]);
    assert.equal((await page.locator('#route-summary').innerText()).trim(),'3 model recipients');
    assert.equal(await page.locator('#route-details').getAttribute('open'),null);
    await page.locator('#route-risk').waitFor();assert.match(await page.locator('#route-risk').innerText(),/Cross-provider context sharing.*OpenRouter data policies/s);
    assert.equal(await page.locator('#route-risk button, #route-risk a, #route-risk-details').count(),0);
    assert.equal(await page.locator('#route-details > summary').count(),1);
    await page.locator('#route-details > summary').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#route-details').getAttribute('open'),'');
    const full=await page.locator('#provider-note').innerText();assert.match(full,/Recipients:.*TARVX Key.*→.*quota/s);
    assert.match(full,/OpenRouter upstream data policies apply, including NVIDIA logging/);
    await page.locator('#fallback-mode').selectOption('off');assert.equal((await page.locator('#route-summary').innerText()).trim(),'1 model recipient');assert.equal(await page.locator('#route-risk').isVisible(),false);
    await page.locator('#fallback-mode').selectOption('auto');const count=await page.evaluate(()=>effectiveOrder().length);
    assert.equal((await page.locator('#route-summary').innerText()).trim(),count+' model recipients');
    assert.equal(await page.locator('#route-risk button, #route-risk a').count(),0);
    assert.equal(await page.locator('#route-details > summary').count(),1);
  });
  const models=[G,'gemini-3.8-flash','gemini-3.5-flash-lite',Q,'groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b',O,'openrouter:nvidia/nemotron-3.5-lightning:free','openrouter:particle-ai/particle-1:free'];
  for(let i=0;i<models.length;i++)await scenario('Custom dropdown accepts all providers and excludes primary/duplicates '+models[i],async page=>{
    await open(page);const order=[models[i],models[(i+3)%9],models[(i+6)%9]];await configure(page,order);
    assert.equal(await page.locator('#fallback-first option').count(),10);
    assert.equal(await page.locator('#fallback-first').evaluate((el,id)=>[...el.options].find(o=>o.value===id).disabled,order[0]),true);
    assert.equal(await page.locator('#fallback-second').evaluate((el,id)=>[...el.options].find(o=>o.value===id).disabled,order[1]),true);
    assert.match(await page.locator('#fallback-settings').innerText(),/owned conversation context.*each selected provider/s);
    await page.locator('#prompt-input').fill('Keep draft');await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
    assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');assert.equal(await page.locator('#fallback-first').inputValue(),order[1]);assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft');
  });
  for(const order of [[G,Q,O],[G,O,Q],[Q,G,O],[Q,O,G],[O,G,Q],[O,Q,G]])await scenario('ordered failover persists actual producer '+order.join(' → '),async page=>{
    await open(page);await configure(page,order);await control(page,{failures:{[order[0]]:429,[order[1]]:503}});
    await send(page,'One explicit prompt');const state=await control(page);
    assert.deepEqual(state.calls.map(c=>c.model),order);assert.equal(await page.locator('.message.user-message').count(),2);assert.equal(await page.locator('.message.ai-message').count(),2);
    const label=await page.evaluate(id=>modelCatalog[id].label,order[2]);assert.equal((await page.locator('.ai-model-label').last().innerText()).trim(),label);
    await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);assert.equal((await page.locator('.ai-model-label').last().innerText()).trim(),label);
  });
  for(const primary of [G,Q,O])await scenario('success never sends the configured backups '+primary,async page=>{
    await open(page);await configure(page,[primary,...[G,Q,O].filter(m=>m!==primary)]);await send(page,'Primary succeeds');assert.deepEqual((await control(page)).calls.map(c=>c.model),[primary]);
  });
  await scenario('legacy suspended Custom requires review and keeps reviewed order across refresh',async page=>{
    await open(page);await choose(page,Q);
    await page.evaluate(async({G,O})=>fetch('/conversation/1/fallback',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams([['fallback_mode','custom'],['backup_models',G],['backup_models',O]])}),{G,O});
    await page.reload();assert.equal(await page.evaluate(()=>customReviewRequired()),true);
    await page.locator('#prompt-input').fill('Preserve draft');await page.locator('#prompt-form').evaluate(el=>el.requestSubmit());assert.equal((await control(page)).calls.length,0);
    if(!await page.locator('#fallback-settings').isVisible())await page.locator('#fallback-settings-toggle').click();await page.locator('#fallback-save').click();await page.waitForFunction(()=>!fallbackSaving&&!customReviewRequired());
    await page.reload();assert.equal(await page.evaluate(()=>customReviewRequired()),false);assert.equal(await page.locator('#prompt-input').inputValue(),'Preserve draft');
  });
  for(const primary of [Q,O])await scenario('Automatic uses eligible static priority for non-Gemini '+primary,async page=>{
    await open(page);await choose(page,primary);await page.locator('#fallback-settings-toggle').click();await page.locator('#fallback-mode').selectOption('auto');await page.locator('#fallback-save').click();await page.waitForFunction(()=>!fallbackSaving&&!fallbackDirty);
    const order=primary===Q?[Q,'openrouter:nvidia/nemotron-3.5-lightning:free','groq:openai/gpt-oss-120b']:[O,Q,'openrouter:nvidia/nemotron-3.5-lightning:free'];assert.match(await page.locator('#fallback-order-preview').innerText(),/maximum 3/);await control(page,{failures:{[order[0]]:429,[order[1]]:503}});await send(page,'Automatic priority');assert.deepEqual((await control(page)).calls.map(c=>c.model),order);
  });
  for(const code of [400,401,402,403,422,'empty','unknown'])await scenario('unsafe or uncertain outcome never advances '+code,async page=>{
    await open(page);await configure(page,[O,Q,G]);await control(page,{failures:{[O]:code}});await send(page,'Safe stop');assert.deepEqual((await control(page)).calls.map(c=>c.model),[O]);assert.equal(await page.locator('#prompt-input').inputValue(),'Safe stop');
  });
  await scenario('missing backup config blocks save and later unavailable attempt stops before transport',async page=>{
    await open(page);await configure(page,[G,Q,O]);
    await page.evaluate(()=>fetch('/__test__/groq',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'missing'})}));
    await page.reload();if(!await page.locator('#fallback-settings').isVisible())await page.locator('#fallback-settings-toggle').click();await page.locator('#fallback-save').click();await page.waitForFunction(()=>/Review fallback|not configured|unavailable/.test(document.querySelector('#fallback-status').textContent));
    await page.locator('#prompt-input').fill('Missing backup');assert(await page.locator('#send-button').isDisabled());assert.deepEqual((await control(page)).calls,[]);assert.equal(await page.locator('#prompt-input').inputValue(),'Missing backup');
    await page.evaluate(()=>fetch('/__test__/groq',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'reset'})}));
  });
  await scenario('mixed plan permits prompt improvement while preserving Gemini-only revisions and retry restrictions',async page=>{
    await open(page);await configure(page,[G,Q,O]);await page.locator('#prompt-input').fill('Draft');assert.equal(await page.locator('#improve-prompt').isDisabled(),false);
    await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='true');assert.equal(await page.getByRole('button',{name:'Edit sent prompt'}).isDisabled(),true);
    await page.locator('#tools-toggle').click();await page.locator('#tools-sidebar details').nth(1).locator('summary').click();assert.equal(await page.locator('#auto-repeat-retry').isDisabled(),true);
  });
  for(const primary of [Q,O])await scenario('profile persists mixed defaults and new-chat exact order '+primary,async page=>{
    await open(page);await page.goto(base+'/dashboard?tab=profile');await page.locator('#default-model').selectOption(primary);await page.locator('#default-fallback-mode').selectOption('custom');await page.locator('#backup-1').selectOption(G);await page.locator('#backup-2').selectOption(primary===Q?O:Q);
    assert.match(await page.locator('#default-fallback-order').innerText(),/ → /);await page.getByRole('button',{name:'Save preferences',exact:true}).click();await page.waitForURL(/tab=profile/);await page.goto(base+'/');assert.equal(await page.locator('#model-selector').inputValue(),primary);assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');
  });
  for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [320,1366])await scenario(theme+' mixed Custom fits '+width,async page=>{
    await open(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await configure(page,[O,Q,G]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const input=await page.locator('#prompt-input').boundingBox();assert(input.width>120);assert.equal(await page.locator('#fallback-mode').isEnabled(),true);
    const order=await page.locator('.composer-control-row').evaluate(n=>[...n.children].map(c=>c.className));assert.deepEqual(order,['model-picker','prompt-assistance','composer-actions']);
    for(const id of ['model-selector','fallback-settings-toggle','improve-prompt','prompt-suggestions-toggle','send-button']){const b=await page.locator('#'+id).boundingBox();assert(b&&b.x>=0&&b.x+b.width<=width+1);}
    const row=await page.locator('.composer-control-row').boundingBox(),send=await page.locator('#send-button').boundingBox();assert(Math.abs(row.x+row.width-send.x-send.width)<=2);
    if(process.env.MIX_SCREENSHOT_DIR&&theme==='light')await page.screenshot({path:process.env.MIX_SCREENSHOT_DIR+'/light-'+width+'.png',fullPage:true});
  },{viewport:{width,height:844}});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
