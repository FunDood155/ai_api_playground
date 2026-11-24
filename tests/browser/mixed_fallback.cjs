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
    if(await page.locator('#fallback-save').getAttribute('data-state')==='saved')return;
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
  await scenario('Tools close choices preserve drafts, discard locally and distinguish recipient review',async page=>{
    await open(page);await configure(page,[G,Q]);await page.locator('#prompt-input').fill('Tools draft');
    await page.evaluate(()=>sessionStorage.removeItem('tarvx-custom-fallback:'+chatPageConfig.userId));
    await page.reload();await tools(page);
    await page.locator('#tools-close').click();
    const review=page.getByRole('dialog',{name:'Review model recipients',exact:true});
    await review.getByRole('button',{name:'Close anyway',exact:true}).click();
    await page.locator('#tools-sidebar').waitFor({state:'hidden'});
    const composer=page.locator('#composer-model-gate');
    assert.match(await composer.innerText(),/Review model recipients before sending/);
    let posts=0;page.on('request',request=>{if(request.method()==='POST')posts++;});
    await page.locator('#prompt-input').press('Enter');assert.equal(posts,0);
    await composer.getByRole('button',{name:'Review settings'}).click();
    await mode(page,'off');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog',{name:'Unsaved model settings'}).getByRole('button',{name:'Discard changes'}).click();
    await page.locator('#tools-sidebar').waitFor({state:'hidden'});
    assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');
    assert.equal(await page.locator('#prompt-input').inputValue(),'Tools draft');
    assert.equal(posts,0);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
  });
  await scenario('Save on close requires consent and a confirmed global save',async page=>{
    await open(page);await page.locator('#prompt-input').fill('Keep through save failure');await tools(page);
    await mode(page,'custom');await page.locator('#fallback-first').selectOption(Q);
    let posts=0;
    await page.route('**/models/settings',route=>{
      if(route.request().method()!=='POST')return route.continue();
      posts++;
      return route.fulfill({status:503,json:{error:'Synthetic save unavailable'}});
    });
    const warning=page.getByRole('dialog',{name:'Unsaved model settings'});
    const consent=page.getByRole('dialog',{name:'Review model recipients',exact:true});
    await page.locator('#tools-close').click();
    await warning.getByRole('button',{name:'Save changes'}).click();
    await consent.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(posts,0);
    await page.locator('#tools-close').click();
    await warning.getByRole('button',{name:'Save changes'}).click();
    await consent.getByRole('button',{name:'Save these recipients'}).click();
    await page.getByText(/Synthetic save unavailable/).waitFor();
    assert.equal(posts,1);
    assert.equal(await page.locator('#tools-sidebar').isVisible(),true);
    assert.equal(await page.locator('#fallback-first').inputValue(),Q);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep through save failure');
    assert.equal(await page.locator('#send-button').isDisabled(),true);
  });
  await scenario('Auto Repeat retry eligibility follows the verified saved provider plan',async page=>{
    await page.route('**/conversation/1/tools',route=>route.fulfill({json:{
      settings:{quick_prompts:[],auto_repeat:{prompt:'Next',count:1,retry_once:false}}
    }}));
    await open(page);
    for(const [order,limit,target,eligible] of [
      [[G],3,'off',true], [[Q],6,'off',false], [[O],3,'off',false],
      [[G,Q],3,'custom',false], [[],3,'auto',false], [[],6,'auto',false]
    ]){
      await configure(page,order,limit,target);
      await page.locator('#tools-toggle').click();
      await page.locator('#tools-auto-section > summary').click();
      await page.waitForFunction(expected=>document.getElementById('auto-repeat-retry').disabled===expected,!eligible);
      await page.locator('#tools-close').click();
    }
  });
  for(const edit of [false,true])for(const cap of [3,6])await scenario('UI_12 '+(edit?'Save & Resend':'Regenerate')+' Automatic '+cap+' uses exact saved route',async page=>{
    await open(page);await configure(page,[],cap,'auto');
    await control(page,{failures:Object.fromEntries(AUTO.slice(0,cap-1).map(id=>[id,429]))});
    const posts=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/regeneration')&&!r.url().endsWith('/selection'))posts.push(r.postDataJSON());});
    const reply=page.locator('#message-2'),user=page.locator('#message-1');
    if(edit){await user.hover();await user.getByRole('button',{name:'Edit sent prompt',exact:true}).click();await user.getByRole('textbox',{name:'Edit sent prompt',exact:true}).fill('Edited using current saved Automatic');await user.getByRole('button',{name:'Save & Resend',exact:true}).click();await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();}
    else{await reply.hover();await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();await reply.getByText('2 / 2',{exact:true}).waitFor();}
    const calls=(await control(page)).calls;assert.deepEqual(calls.map(c=>c.model),AUTO.slice(0,cap));assert.equal(posts.length,1);assert.deepEqual(posts[0].confirmed_models,AUTO);
    assert(calls.every(c=>!c.history.includes('Synthetic saved reply')));assert(calls.every(c=>c.prompt===(edit?'Edited using current saved Automatic':'Synthetic saved prompt')));
    assert.equal(await page.locator('.message.user-message').count(),1);assert.equal(await page.locator('.message.ai-message').count(),1);
  });
  await scenario('UI_12 Custom ordering, Off provider change, and unknown outcome block replay',async page=>{
    await open(page);await configure(page,[O,G,Q]);await control(page,{failures:{[O]:503,[G]:429}});
    const reply=page.locator('#message-2');await reply.hover();await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();await reply.getByText('2 / 2',{exact:true}).waitFor();assert.deepEqual((await control(page)).calls.map(c=>c.model),[O,G,Q]);
    await configure(page,[Q],6,'off');await control(page,{clear_calls:true,failures:{[Q]:'unknown'}});await reply.hover();await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();await page.getByText(/The result is unclear/).first().waitFor();
    assert.equal((await control(page)).calls.length,1);assert.equal(await reply.getByRole('button',{name:'Regenerate Response',exact:true}).getAttribute('aria-disabled'),'true');assert.equal(await page.locator('#send-button').isDisabled(),true);
    await page.reload();assert.equal((await control(page)).calls.length,1);await reply.getByText('2 / 2',{exact:true}).waitFor();
  });
  await scenario('one unified Custom list, six exact recipients and one completion',async page=>{
    await open(page);const order=[G,...AUTO.slice(0,5)];await configure(page,order,6);
    assert.equal(await page.locator('#route-summary').innerText(),'6 model recipients');
    assert.equal(await page.locator('#prompt-form #fallback-settings, #fallback-settings-toggle').count(),0);
    const summary=page.locator('#route-details > summary');
    assert.match(await summary.locator('#route-risk').innerText(),/Cross-provider.*OpenRouter/);
    await summary.click();
    assert.match(await page.locator('#provider-note').innerText(),/TARVX Key.*quota.*OpenRouter/s);
    await control(page,{failures:Object.fromEntries(order.slice(0,-1).map(id=>[id,429]))});await send(page,'One six-model prompt');
    assert.deepEqual((await control(page)).calls.map(c=>c.model),order);
    assert.equal(await page.locator('.message.user-message').count(),2);assert.equal(await page.locator('.message.ai-message').count(),2);
  });
  await scenario('progressive backups, reorder, remove and explicit six to three reduction',async page=>{
    await open(page);await tools(page);await mode(page,'custom');
    assert.equal(await page.locator('#fallback-primary:visible,[data-fallback-slot]:visible').count(),2);
    assert(await page.locator('#fallback-save').isDisabled());
    await page.locator('#fallback-first').selectOption(Q);await page.locator('#fallback-add-backup').click();await page.locator('#fallback-second').selectOption(O);
    await page.locator('[data-backup-handle="1"]').focus();await page.keyboard.press('Alt+ArrowUp');assert.deepEqual(await page.evaluate(()=>displayedBackups()),[O,Q]);
    await page.locator('[data-backup-remove="0"]','[data-backup-handle="0"]').click();assert.deepEqual(await page.evaluate(()=>displayedBackups()),[Q]);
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
    assert.deepEqual(await page.evaluate(()=>effectiveOrder()),AUTO);
    assert.equal(await page.locator('#model-selector').inputValue(),Q);
    const server=await page.evaluate(async()=>(await fetch('/models/settings')).json());
    assert.equal(server.primary,G);assert.equal(server.effective_primary,Q);assert.deepEqual(server.order,AUTO);
    await tools(page);assert.equal(await page.locator('#fallback-primary').isVisible(),false);
    assert.deepEqual(await page.locator('#fallback-order-preview strong').allTextContents(),await page.evaluate(()=>effectiveOrder().map(modelName)));
    await page.locator('#tools-close').click();await control(page,{failures:Object.fromEntries(AUTO.slice(0,cap-1).map(id=>[id,503]))});
    await send(page,'Bounded Automatic route');assert.deepEqual((await control(page)).calls.map(c=>c.model),AUTO.slice(0,cap));
    await page.reload();assert.equal(await page.locator('#model-selector').inputValue(),Q);
  });
  await scenario('shared OpenRouter options recover without rewriting the saved ladder', async page => {
    await open(page);
    const routerModels = AUTO.filter(id => id.startsWith('openrouter:'));
    await configure(page, [routerModels[0], Q, routerModels[1]]);
    await control(page, {quota: Object.fromEntries(routerModels.map(id => [id, 'openrouter_user']))});
    await page.evaluate(() => refreshQuotaAvailability());
    await tools(page);
    const help = page.locator('#quota-availability-help summary');
    await help.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#quota-availability-list li').count(), 3);
    assert.match(await page.locator('#quota-availability-list').innerText(), /daily quota.*OpenRouter/);
    assert.equal(await page.locator('#fallback-primary').inputValue(), routerModels[0]);
    assert.equal(await page.locator('#fallback-primary option[value="' + routerModels[0] + '"]').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => effectiveOrder()), [routerModels[0], Q, routerModels[1]]);
    await page.locator('#tools-close').click();
    await send(page, 'Use the eligible backup');
    assert.deepEqual((await control(page)).calls.map(c => c.model), [Q]);
    await control(page, {quota: {}});
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => !document.querySelector('#model-selector option:checked').disabled);
    assert.equal(await page.locator('#model-selector').inputValue(), routerModels[0]);
  });
  await scenario('stale availability preserves the first-send draft on server quota rejection', async page => {
    await open(page);
    const routerModels = AUTO.filter(id => id.startsWith('openrouter:'));
    await configure(page, routerModels);
    await page.route('**/models/availability?quota_only=1', async route => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({response, json: {...data, availability: {}}});
    });
    await control(page, {quota: Object.fromEntries(routerModels.map(id => [id, 'openrouter_app']))});
    await page.goto(base+'/');
    const draft = 'Keep this quota-blocked first send';
    await page.locator('#prompt-input').fill(draft);
    const rejected = page.waitForResponse(response => response.url() === base+'/' && response.request().method() === 'POST');
    await page.locator('#send-button').click();
    const response = await rejected;
    assert.equal(response.status(), 429);
    assert.equal((await response.json()).quota.reason, 'openrouter_app');
    await page.locator('.error-message').filter({hasText: /app-wide daily quota/}).waitFor();
    assert.equal(await page.locator('#prompt-input').inputValue(), draft);
    assert.equal(await page.locator('#conversation-id').inputValue(), '');
    assert.equal(await page.locator('.ai-message, .retry-button, .recovery-notice').count(), 0);
    assert.deepEqual((await control(page)).calls, []);
  });
  await scenario('composer only stages primary; one exact global Save and no second confirmation',async page=>{
    await open(page);await configure(page,[],3,'auto');await page.locator('#prompt-input').fill('Keep this draft');
    const posts=[];page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/models/settings')posts.push(r.postDataJSON());});
    await page.locator('#model-selector').selectOption(G);
    assert.equal(await page.getByRole('dialog',{name:'Save global primary model?'}).count(),0);
    assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');assert.equal(await page.locator('#fallback-primary').inputValue(),G);
    assert.equal(await page.locator('#model-selector').inputValue(),Q);assert.equal(posts.length,0);assert(await page.locator('#send-button').isDisabled());
    await page.locator('#tools-close').click();
    await page.getByRole('dialog',{name:'Unsaved model settings'}).getByRole('button',{name:'Keep editing'}).click();
    assert.equal(posts.length,0);await tools(page);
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
      for(const selector of ['#fallback-primary','#fallback-add-backup','[name="fallback-mode-choice"]','#fallback-first','[data-backup-remove="0"]','[data-backup-handle="0"]'])assert.equal(await page.locator(selector).first().isDisabled(),true,selector);
      release();await page.waitForFunction(()=>!isRequestInProgress&&outcomeUnknown);
      assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(posts,1);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Protected pending draft');
    } finally {release();}
  });
  async function pointerMoveBackup(page,from,to,type='mouse',hold=true){
    const handle=page.locator('[data-backup-handle="'+from+'"]');await handle.scrollIntoViewIfNeeded();
    const start=await handle.boundingBox();const target=await page.locator('[data-backup-row="'+to+'"]').boundingBox();
    if(type==='mouse'){
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2);await page.mouse.down();
      await page.mouse.move(start.x+start.width/2,target.y+target.height/2,{steps:8});await page.mouse.up();
    }else{
      await handle.evaluate((node,args)=>{window.touchDragX=args.x;window.touchDragY=args.y;node.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',pointerId:78,isPrimary:true,button:0,clientX:args.x,clientY:args.y}));},{x:start.x+start.width/2,y:start.y+start.height/2});
      if(hold)await page.waitForTimeout(260);
      await handle.evaluate((node,y)=>{
        const params={bubbles:true,cancelable:true,pointerType:'touch',pointerId:78,isPrimary:true,button:0,clientX:window.touchDragX,clientY:y};
        node.dispatchEvent(new PointerEvent('pointermove',params));node.dispatchEvent(new PointerEvent('pointerup',params));
      },target.y+target.height/2);
    }
  }
  for(const touch of [false,true])await scenario((touch?'touch-handle':'desktop-handle')+' reorders staged values in both directions, never saves on drop',async page=>{
    await open(page);await configure(page,[G,Q,O,'gemini-3.8-flash'],6);await tools(page);
    const initial=[Q,O,'gemini-3.8-flash'];let posts=0;
    page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/models/settings')posts++;});
    assert.equal(await page.locator('[data-backup-up],[data-backup-down]').count(),0);
    assert.equal(await page.locator('#fallback-save').innerText(),'Saved globally');assert(await page.locator('#fallback-save').isDisabled());
    await pointerMoveBackup(page,0,2,touch?'touch':'mouse');assert.deepEqual(await page.evaluate(()=>displayedBackups()),[O,'gemini-3.8-flash',Q]);
    assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'dirty');assert.equal(await page.locator('#fallback-save').innerText(),'Save global settings');assert.equal(posts,0);
    await pointerMoveBackup(page,2,0,touch?'touch':'mouse');assert.deepEqual(await page.evaluate(()=>displayedBackups()),initial);assert.equal(posts,0);
    if(touch){await pointerMoveBackup(page,0,2,'touch',false);assert.deepEqual(await page.evaluate(()=>displayedBackups()),initial);}
    // A drag beginning on the native selector is not a reorder gesture.
    const select=page.locator('#fallback-first');
    await select.dispatchEvent('pointerdown',{pointerId:90,pointerType:'mouse',button:0,clientX:50,clientY:60});
    await select.dispatchEvent('pointermove',{pointerId:90,pointerType:'mouse',button:0,clientX:50,clientY:180});
    await select.dispatchEvent('pointerup',{pointerId:90,pointerType:'mouse',button:0,clientX:50,clientY:180});
    assert.deepEqual(await page.evaluate(()=>displayedBackups()),initial);
    await tools(page);await page.locator('[data-backup-handle="2"]').focus();await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual(await page.evaluate(()=>displayedBackups()),[Q,'gemini-3.8-flash',O]);assert.equal(posts,0);
    await save(page);assert.equal(posts,1);assert.equal(await page.locator('#fallback-save').innerText(),'Saved globally');
    await page.reload();assert.deepEqual(await page.evaluate(()=>displayedBackups()),[Q,'gemini-3.8-flash',O]);
  },{viewport:{width:touch?390:1366,height:844},hasTouch:touch,isMobile:touch});
  await scenario('cancelled and stale drag never mutates values; failed save is never Saved globally',async page=>{
    await open(page);await configure(page,[G,Q,O]);await tools(page);
    const before=await page.evaluate(()=>displayedBackups());const handle=page.locator('[data-backup-handle="0"]');
    await handle.dispatchEvent('pointerdown',{pointerId:51,pointerType:'mouse',button:0,clientX:50,clientY:60});await handle.dispatchEvent('pointercancel',{pointerId:51});
    assert.deepEqual(await page.evaluate(()=>displayedBackups()),before);
    await handle.focus();await page.keyboard.press('Alt+ArrowDown');assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'dirty');
    await page.route(base+'/models/settings',route=>route.request().method()==='POST'?route.fulfill({status:503,json:{error:'Synthetic unconfirmed save'}}):route.continue());
    await page.locator('#fallback-save').click();const confirm=page.getByRole('button',{name:'Save these recipients',exact:true});await confirm.click();
    await page.waitForFunction(()=>!fallbackSaving);assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'error');assert.notEqual(await page.locator('#fallback-save').innerText(),'Saved globally');assert(await page.locator('#send-button').isDisabled());
  });
  await scenario('reorder and removal preserve an unavailable saved selection instead of silently dropping it',async page=>{
    await open(page);await configure(page,[G,Q,O]);await tools(page);
    const unavailable='gemini-3.5-flash-lite';
    await page.evaluate(id=>{
      const position=automaticBackupOrder.indexOf(id);if(position>=0)automaticBackupOrder.splice(position,1);
      fallbackSecond.value=id;
      [...fallbackFirst.options].filter(option=>option.value===id).forEach(option=>option.remove());
      editorChanged();
    },unavailable);
    await page.locator('[data-backup-handle="1"]').focus();await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual(await page.evaluate(()=>displayedBackups()),[unavailable,Q]);assert(await page.locator('#fallback-first option:checked').isDisabled());assert(await page.locator('#fallback-save').isDisabled());
    await page.keyboard.press('Alt+ArrowDown');await page.locator('[data-backup-remove="0"]').click();
    assert.deepEqual(await page.evaluate(()=>displayedBackups()),[unavailable]);assert(await page.locator('#fallback-save').isDisabled());
  });
  await scenario('unreviewed clean Custom still requests review instead of claiming Saved globally',async(page,context)=>{
    await open(page);await configure(page,[G,Q]);const another=await context.newPage();await another.goto(base+'/?conversation_id=1');await tools(another);
    assert.equal(await another.locator('#fallback-save').getAttribute('data-state'),'review');assert.equal(await another.locator('#fallback-save').innerText(),'Review & save settings');await another.close();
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
  await scenario('policy warning is accurate for single-provider and upstream-only plans',async page=>{
    await open(page);await configure(page,[G],3,'off');await tools(page);assert.equal(await page.locator('#fallback-risk').isVisible(),false);
    await configure(page,[O],3,'off');await tools(page);assert.equal(await page.locator('#fallback-risk-summary').innerText(),'OpenRouter upstream policies');assert(!(await page.locator('#fallback-risk-summary').innerText()).includes('Cross-provider'));
    await page.locator('#fallback-provider-details > summary').click();assert.equal(await page.locator('#fallback-policy-open').count(),0);assert.match(await page.locator('#fallback-provider-details').innerText(),/NVIDIA logging/);
    await configure(page,[Q,'groq:openai/gpt-oss-120b']);await tools(page);assert.equal(await page.locator('#fallback-risk').isVisible(),false);
  });
  for(const theme of ['dark','light','espresso','aqua','forest','plum','tarvx'])for(const width of [320,390,1366,1648])await scenario(theme+' compact Tools '+width,async page=>{
    await open(page);await configure(page,[],6,'auto');await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    const launcher=page.getByRole('button',{name:'Tools',exact:true});assert.equal(await launcher.innerText(),'');assert.equal(await launcher.getAttribute('title'),'Tools');assert.equal(await launcher.locator('svg').count(),1);
    await page.mouse.move(1,840);
    const idle=await launcher.evaluate(n=>{const s=getComputedStyle(n);return {bg:s.backgroundColor,border:s.borderWidth,width:n.offsetWidth,height:n.offsetHeight};});
    assert.equal(idle.bg,'rgba(0, 0, 0, 0)');assert.equal(idle.border,'0px');assert(idle.width>=40&&idle.height>=40);
    if(width>=700){await launcher.hover();assert.notEqual(await launcher.evaluate(n=>getComputedStyle(n).backgroundColor),idle.bg);}
    await launcher.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');
    assert.equal(await launcher.evaluate(n=>n===document.activeElement&&parseFloat(getComputedStyle(n).outlineWidth)>=2),true);
    await page.keyboard.press('Alt+r');
    assert.notEqual(await launcher.evaluate(n=>getComputedStyle(n).backgroundColor),idle.bg);
    const headers=await page.locator('#tools-sidebar > details > summary').evaluateAll(nodes=>nodes.map(node=>{const s=getComputedStyle(node),b=node.getBoundingClientRect(),a=getComputedStyle(node,'::before');return {x:b.x,padding:s.paddingLeft,height:b.height,font:s.fontSize,arrow:a.width};}));
    assert.equal(headers.length,5);assert(headers.every(h=>Math.abs(h.x-headers[0].x)<1&&h.padding===headers[0].padding&&h.height===headers[0].height&&h.font===headers[0].font&&h.arrow===headers[0].arrow));
    assert.equal(await page.getByRole('radio',{name:'Automatic',exact:true}).evaluate(n=>n===document.activeElement),true);
    assert.equal(await page.locator('#fallback-order-preview li').count(),6);assert.equal(await page.locator('#fallback-primary').isVisible(),false);
    assert.equal(await page.locator('#fallback-save').count(),1);assert.equal(await page.locator('#fallback-provider-details').evaluate(n=>n.open),false);
    assert.equal(await page.locator('#model-availability-check').isVisible(),false);
    assert.match(await page.locator('#fallback-risk-summary').innerText(),/Cross-provider sharing/);
    assert.equal(await page.locator('#fallback-policy-open').count(),0);
    await page.locator('#fallback-provider-details > summary').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('#fallback-provider-details').evaluate(n=>n.open),true);
    const policy=await page.locator('#fallback-provider-details').innerText();
    for(const text of ['Recipients:','TARVX Key','owned chat context','quota','upstream','NVIDIA logging','Avoid confidential','Six attempts','Provider capacity can differ from TARVX availability'])assert(policy.includes(text),text);
    assert.equal((policy.match(/NVIDIA logging/g)||[]).length,1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const box=await page.locator('#tools-sidebar').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
    assert.equal(box.width,Math.min(380,width-20));
    if(width>=1200)assert.equal(await page.locator('.chat-main').evaluate(n=>parseFloat(getComputedStyle(n).marginRight)),box.width);
    await page.locator('#fallback-provider-details > summary').click();
    await mode(page,'custom');await page.locator('#fallback-primary').selectOption(G);
    await page.locator('#fallback-max-attempts').selectOption('6');
    for(let i=0;i<5;i++){
      if(i)await page.locator('#fallback-add-backup').click();
      const row=page.locator('[data-backup-row="'+i+'"]');await row.locator('select').selectOption(AUTO[i]);
      const remove=row.locator('[data-backup-remove]');assert.equal(await remove.innerText(),'');
      assert.equal(await remove.getAttribute('title'),'Remove Backup '+(i+1));assert.equal(await remove.getAttribute('aria-label'),'Remove Backup '+(i+1));assert.equal(await remove.locator('svg[aria-hidden=true]').count(),1);
      await row.scrollIntoViewIfNeeded();
      const bounds=await row.evaluate(n=>[n,n.querySelector('[data-backup-handle]'),n.querySelector('label'),n.querySelector('select'),n.querySelector('[data-backup-remove]')].map(x=>x.getBoundingClientRect().toJSON()));
      assert(bounds.slice(1).every(b=>b.x>=bounds[0].x&&b.right<=bounds[0].right+1));
      if(width>=1200){assert(bounds.slice(1).every(b=>Math.abs(b.y+b.height/2-bounds[1].y-bounds[1].height/2)<2));assert(bounds[3].width>=140);}
      else {assert(bounds[3].y>=bounds[2].bottom);assert(bounds[4].width>=44&&bounds[4].height>=44);}
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog',{name:'Unsaved model settings'})
      .getByRole('button',{name:'Discard changes',exact:true}).click();
    await page.locator('#tools-sidebar').waitFor({state:'hidden'});
  },{viewport:{width,height:844}});
}}).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e);process.exitCode=1;});
