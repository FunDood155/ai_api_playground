/* Feature 7/8 browser scenarios, using the existing loopback-only harness. */
'use strict';
const assert = require('node:assert/strict');
const main = require('./regeneration.cjs');

main(async ({scenario, open, base}) => {
  const draft = 'My separate composer draft';
  const editName = 'Edit sent prompt';
  const deleteName = 'Delete sent prompt';
  const confirmDelete = page => page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true});
  await scenario('edit, paired navigation, edited regeneration and frozen historical preview', async (page, context) => {
    await open(page, context);
    const user = page.locator('#message-1'), reply = page.locator('#message-2');
    const edit = user.getByRole('button',{name:editName}), composer = page.locator('#prompt-input');
    const actions = user.locator('.user-message-actions');
    await actions.waitFor();
    await page.mouse.move(0,0);
    assert.equal(await actions.evaluate(e=>getComputedStyle(e).opacity),'0');
    await edit.focus();
    assert.equal(await actions.evaluate(e=>getComputedStyle(e).opacity),'1');
    await page.keyboard.press('Enter');
    const editor = user.getByRole('textbox',{name:editName});
    assert.equal(await editor.inputValue(),'Synthetic saved prompt');
    await composer.fill(draft);
    await editor.fill('Edited synthetic prompt');
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    await reply.locator('.ai-response strong').waitFor();
    assert.equal(await composer.inputValue(),draft);
    await page.reload();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    await user.getByRole('button',{name:'Previous exchange revision'}).click();
    await reply.getByText('Synthetic saved reply',{exact:true}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),'Synthetic saved prompt');
    await user.getByRole('button',{name:'Next exchange revision'}).click();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    await reply.hover();
    await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();
    await reply.getByText('2 / 2',{exact:true}).waitFor();
    await composer.fill('Follow-up that freezes the exchange');
    await composer.press('Enter');
    await page.getByText('Follow-up that freezes the exchange',{exact:true}).waitFor();
    await user.getByText('Exchange 2 / 2 · Preview',{exact:true}).waitFor();
    assert.equal(await edit.isVisible(),false);
    await user.getByRole('button',{name:'Previous exchange revision'}).click();
    await reply.getByText('Synthetic saved reply',{exact:true}).waitFor();
    await page.reload();
    await user.getByText('Exchange 2 / 2 · Preview',{exact:true}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),'Edited synthetic prompt');
    await composer.fill(draft);
    await user.hover();
    await user.getByRole('button',{name:deleteName}).click();
    await page.getByText(/Later messages may refer/).waitFor();
    await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
    assert.equal(await user.count(),1);
    await user.hover();
    await user.getByRole('button',{name:deleteName}).click();
    await confirmDelete(page).click();
    await user.waitFor({state:'detached'});
    assert.equal(await reply.count(),0);
    await page.getByText('Follow-up that freezes the exchange',{exact:true}).waitFor();
    assert.equal(await composer.inputValue(),draft);
  });

  await scenario('touch actions fit and an uncertain edit retains its draft without replay', async (page, context) => {
    await open(page, context);
    const user = page.locator('.user-message').last();
    const composer = page.locator('#prompt-input');
    const edit = user.getByRole('button',{name:editName});
    await edit.waitFor();
    assert.ok((await edit.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await edit.tap();
    const editor = user.getByRole('textbox',{name:editName});
    await editor.fill('Uncertain edit draft');
    await composer.fill(draft);
    let edits = 0;
    page.on('request',request=>{if(request.url().endsWith('/regeneration/edit')) edits++;});
    const csrf = await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control = async form => assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    await control({});
    await user.getByRole('button',{name:'Save & Resend'}).tap();
    await page.getByText(/The result is unclear/).waitFor();
    assert.equal(await editor.inputValue(),'Uncertain edit draft');
    assert.equal(await composer.inputValue(),draft);
    assert.equal(await user.getByRole('button',{name:deleteName}).isDisabled(),true);
    await control({advance:'1'});
    await page.getByRole('button',{name:'Check status',exact:true}).tap();
    await page.getByRole('button',{name:'Retry edit',exact:true}).waitFor();
    assert.equal(edits,1);
    await page.reload();
    await editor.waitFor();
    assert.equal(await editor.inputValue(),'Uncertain edit draft');
    await page.getByRole('button',{name:'Retry edit',exact:true}).tap();
    await page.getByText(/both requests may consume/).waitFor();
    await page.getByRole('dialog').getByRole('button',{name:'Retry edit',exact:true}).tap();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    assert.equal(edits,2);
    assert.equal(await composer.inputValue(),draft);
  }, {viewport:{width:320,height:720},hasTouch:true,isMobile:true});
  await scenario('icon-only actions and cancel with a lost reply preserve the selected pair', async (page, context) => {
    await open(page, context);
    const user = page.locator('.user-message').last(), reply = page.locator('.ai-message').last();
    const actions = user.locator('.user-message-actions');
    const composer = page.locator('#prompt-input');
    const csrf = await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control = async form => assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    const before = await user.locator(':scope > p').textContent();
    const previousReply = await reply.locator('.ai-response').textContent();
    await user.hover();
    const buttons = actions.locator('button');
    assert.deepEqual(await buttons.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),
      ['Copy user message','Edit sent prompt','Delete sent prompt']);
    for (const item of await buttons.all()) {
      assert.equal(await item.locator('svg').count(),1);
      assert.equal(await item.evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)');
      assert.equal(await item.evaluate(n=>n.textContent.trim()),'');
    }
    await buttons.nth(1).click();
    await user.getByRole('button',{name:'Cancel',exact:true}).click();
    await buttons.nth(1).click();
    await composer.fill(draft);
    await user.getByRole('textbox',{name:editName}).fill('This response must never publish');
    await control({delay:'1'});
    const route = '**/regeneration/edit/cancel';
    await page.route(route,async r=>{
      const response = await r.fetch();
      assert.equal((await response.json()).state,'discarded');
      await r.abort();
    });
    try {
      await user.getByRole('button',{name:'Save & Resend'}).click();
      await user.getByRole('button',{name:'Cancel generation',exact:true}).click();
      await page.getByText(/Canceling edit…/).waitFor();
      assert.equal(await user.getByRole('textbox',{name:editName}).count(),0);
      assert.equal(await user.locator(':scope > p').textContent(),before);
      assert.equal(await reply.locator('.ai-response').textContent(),previousReply);
      assert.equal(await composer.inputValue(),draft);
      const other = await context.newPage();
      await other.goto(base+'/?conversation_id=1');
      await other.getByText(/Canceling edit…/).waitFor();
      assert.equal(await other.locator('.user-message > p').last().textContent(),before);
      await other.close();
    } finally {
      await control({release:'1'});
      await page.unroute(route);
    }
    await page.getByText('Edit canceled.').waitFor();
    await page.reload();
    assert.equal(await user.locator(':scope > p').textContent(),before);
    assert.equal(await reply.locator('.ai-response').textContent(),previousReply);
    assert.equal(await composer.inputValue(),draft);
  });

  await scenario('verified actions fit six themes and an old RPC retains the empty conversation with a migration notice', async (page, context) => {
    await open(page, context);
    const csrf = await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const updateTheme = async appearance => {
      const response = await context.request.post(base+'/dashboard/profile',{
        form:{action:'appearance',appearance,csrf_token:csrf}
      });
      assert.ok(response.ok());
    };
    const archived = await context.request.post(base+'/conversation/1/state',{
      form:{action:'archive',csrf_token:csrf}
    });
    assert.ok(archived.ok());
    for (const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await updateTheme(theme);
      await page.goto(base+'/?conversation_id=1&view=archived');
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      const actions = page.locator('.user-message-actions');
      await actions.waitFor();
      assert.equal(await actions.evaluate(e=>getComputedStyle(e).opacity),'1');
      const box = await actions.boundingBox();
      assert.ok(box.x >= 0 && box.x+box.width <= 390);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    const composer = page.locator('#prompt-input');
    await composer.fill(draft);
    await page.getByRole('button',{name:deleteName}).tap();
    await confirmDelete(page).tap();
    await page.getByText(/Install the empty-conversation deletion migration/).waitFor();
    assert.equal(await page.locator('.message').count(),0);
    assert.match(page.url(),/conversation_id=1/);
    assert.match(page.url(),/view=archived/);
    assert.equal(await composer.inputValue(),draft);
  }, {viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await scenario('save-race cancellations disappear while legitimate revisions keep continuous numbering', async (page, context) => {
    await open(page, context);
    const composer=page.locator('#prompt-input');
    await composer.fill('Fresh exchange for canceled-history checks');
    await composer.press('Enter');
    await page.locator('.user-message').last().getByRole('button',{name:editName}).waitFor();
    await page.reload();
    const user=page.locator('.user-message').last(), reply=page.locator('.ai-message').last();
    const original=await user.locator(':scope > p').textContent();
    await composer.fill(draft);
    async function startEditor(text) {
      await user.hover();
      await user.getByRole('button',{name:editName}).click();
      await user.getByRole('textbox',{name:editName}).fill(text);
    }
    async function canceledSave(text) {
      await startEditor(text);
      let release, saved, rejectSaved, finish, routeError, previewTab;
      const gate=new Promise(resolve=>{release=resolve;});
      const reached=new Promise((resolve,reject)=>{saved=resolve;rejectSaved=reject;});
      const done=new Promise(resolve=>{finish=resolve;});
      const pattern='**/regeneration/edit';
      const route=async r=>{
        try {
          const response=await r.fetch();
          assert.equal((await response.json()).state,'saved');
          saved();
          await gate;
          await r.fulfill({response});
        } catch(error) { routeError=error;rejectSaved(error); }
        finally { finish(); }
      };
      await page.route(pattern,route);
      try {
        await user.getByRole('button',{name:'Save & Resend'}).click();
        await reached;
        previewTab=await context.newPage();
        await previewTab.goto(page.url());
        await previewTab.locator('.user-message').last().locator(':scope > p').getByText(text,{exact:true}).waitFor();
        await user.getByRole('button',{name:'Cancel generation',exact:true}).click();
        await page.getByText(/Edit canceled\./).waitFor();
        await previewTab.evaluate(()=>window.dispatchEvent(new Event('focus')));
        const previousText=await user.locator(':scope > p').textContent();
        await previewTab.locator('.user-message').last().locator(':scope > p').getByText(previousText,{exact:true}).waitFor();
      } finally {
        release();
        await done;
        await page.unroute(pattern,route);
        if(previewTab)await previewTab.close();
      }
      if (routeError) throw routeError;
      await user.getByRole('textbox',{name:editName}).waitFor({state:'detached'});
    }
    await canceledSave('Canceled revision must not count');
    assert.equal(await user.locator(':scope > p').textContent(),original);
    assert.equal(await user.locator('.exchange-revision-controls').isVisible(),false);
    await page.reload();
    await user.getByRole('button',{name:editName}).waitFor();
    assert.equal(await user.locator('.exchange-revision-controls').isVisible(),false);
    assert.equal(await composer.inputValue(),draft);
    await startEditor('Legitimate earlier edit');
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    await canceledSave('Another canceled revision');
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),'Legitimate earlier edit');
    await page.reload();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    await user.getByRole('button',{name:'Previous exchange revision'}).click();
    await user.locator(':scope > p').getByText(original,{exact:true}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),original);
    await user.getByRole('button',{name:'Next exchange revision'}).click();
    await user.locator(':scope > p').getByText('Legitimate earlier edit',{exact:true}).waitFor();
    await user.getByText('Exchange 2 / 2',{exact:true}).waitFor();
    const other=await context.newPage();
    await other.goto(page.url());
    await other.locator('.user-message').last().getByText('Exchange 2 / 2',{exact:true}).waitFor();
    assert.equal(await other.locator('.user-message > p').last().textContent(),'Legitimate earlier edit');
    await other.close();
    assert.equal(await composer.inputValue(),draft);
    assert.ok(await reply.locator('.ai-response').textContent());
  });


  await scenario('Cancel closes the editor before held status and provider requests finish', async (page, context) => {
    await open(page, context);
    const composer=page.locator('#prompt-input');
    await composer.fill('Immediate cancellation fixture');
    await composer.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.ai-message').length === 2 &&
      !window.tarvxConversationSendGuard.blocked('1'));
    const user=page.locator('.user-message').last(), reply=page.locator('.ai-message').last();
    await user.getByRole('button',{name:editName}).waitFor();
    const original=await user.locator(':scope > p').textContent();
    const answer=await reply.locator('.ai-response').textContent();
    const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    const probe=async()=> (await (await context.request.get(base+'/__test__/regeneration-state')).json()).provider_waiting;
    await composer.fill(draft);
    await user.hover();
    await user.getByRole('button',{name:editName}).click();
    await user.getByRole('textbox',{name:editName}).fill('Retain this edited text until cancel is confirmed');
    await control({delay:'1'});
    // Count the original Save as well, so driver event delivery timing can
    // never mistake it for a replay after cancellation.
    let editedPosts=0;
    page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/regeneration/edit'))editedPosts++;});
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=>{
      const response=await fetch('/__test__/regeneration-state');
      return (await response.json()).provider_waiting;
    });
    let releaseStatus, queuedStatus=false, cancellationPosts=0;
    const statusGate=new Promise(resolve=>{releaseStatus=resolve;});
    page.on('request',r=>{
      if(r.method()==='POST'&&r.url().endsWith('/edit/cancel'))cancellationPosts++;
    });
    const pattern='**/conversation/1/regeneration**';
    const handler=async r=>{
      try {
        if(r.request().method()==='GET') {queuedStatus=true;await statusGate;}
        await r.continue();
      } catch (_) { /* Reload can discard a queued request. */ }
    };
    await page.route(pattern,handler);
    await page.evaluate(()=>{
      const form=document.querySelector('.exchange-editor');
      const cancel=form.querySelector('button[type=button]');
      window.cancelTiming={};
      cancel.addEventListener('click',()=>{window.cancelTiming.clicked=performance.now();},{once:true,capture:true});
      const observer=new MutationObserver(()=>{
        if(!form.isConnected) {
          window.cancelTiming.closed=performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document.querySelector('.chat'),{childList:true,subtree:true});
    });
    try {
      await user.getByRole('button',{name:'Cancel generation',exact:true}).focus();
      await page.keyboard.press('Enter');
      await user.getByRole('textbox',{name:editName}).waitFor({state:'detached',timeout:1000});
      await page.getByText('Canceling edit…',{exact:true}).waitFor({timeout:1000});
      const elapsed=await page.evaluate(()=>window.cancelTiming.closed-window.cancelTiming.clicked);
      assert.ok(elapsed>=0 && elapsed<500,'editor must close without a server round trip');
      console.log('TIMING Cancel click to editor removal: '+elapsed.toFixed(1)+'ms');
      assert.equal(await probe(),true);
      assert.equal(await user.locator(':scope > p').textContent(),original);
      assert.equal(await reply.locator('.ai-response').textContent(),answer);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(await user.locator('.exchange-revision-controls').isVisible(),false);
      assert.equal(cancellationPosts,0,'status is still held, so no cancellation is confirmed');
      const aid=(await reply.getAttribute('id')).slice('message-'.length);
      const blocked=await context.request.post(base+'/conversation/1/regeneration',{
        headers:{'X-CSRF-Token':csrf},data:{answer_id:aid,request_id:require('node:crypto').randomUUID()}
      });
      assert.equal(blocked.status(),409,'the account slot must remain reserved');
      // Persisted pending state must survive navigation without sending again.
      await page.goto(base+'/');
      await page.goto(base+'/?conversation_id=1');
      await page.getByText('Canceling edit…',{exact:true}).waitFor({timeout:1000});
      assert.equal(await user.getByRole('textbox',{name:editName}).count(),0);
      assert.equal(await user.locator(':scope > p').textContent(),original);
      assert.equal(await composer.inputValue(),draft);
    } finally {
      releaseStatus();
      await page.unroute(pattern,handler);
    }
    // Navigation abandoned the first mutation, so status must not invent success.
    await page.getByText('Cancellation was not confirmed. Check status or restore the edited draft.',{exact:true}).waitFor();
    assert.equal(cancellationPosts,0);
    assert.equal(await probe(),true);
    const confirmedCancel=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/edit/cancel'));
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await confirmedCancel;
    await page.getByText(/Canceling edit…/).waitFor();
    assert.equal(await probe(),true);
    assert.equal(cancellationPosts,1);
    assert.equal(editedPosts,1,'exactly the original Save request; no replay after cancellation');
    await control({release:'1'});
    await page.waitForFunction(async token=>{
      const response=await fetch('/conversation/1/regeneration',{headers:{'X-CSRF-Token':token}});
      return (await response.json()).active===null;
    },csrf);
    await page.getByText('Edit canceled.',{exact:true}).waitFor();
    await page.reload();
    await user.getByRole('button',{name:editName}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),original);
    assert.equal(await reply.locator('.ai-response').textContent(),answer);
    assert.equal(await user.locator('.exchange-revision-controls').isVisible(),false);
    assert.equal(await composer.inputValue(),draft);
    assert.equal(queuedStatus,true);
  },{viewport:{width:390,height:844},hasTouch:true});

  await scenario('failed cancellation keeps the edited draft recoverable after the Save callback', async (page, context) => {
    await open(page, context);
    const user=page.locator('.user-message').last();
    const composer=page.locator('#prompt-input');
    const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    await composer.fill(draft);
    await user.hover();
    await user.getByRole('button',{name:editName}).click();
    await user.getByRole('textbox',{name:editName}).fill('Recovery draft after failed Cancel');
    await control({delay:'1'});
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    const pattern='**/regeneration/edit/cancel';
    await page.route(pattern,r=>r.abort());
    await user.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await user.getByRole('textbox',{name:editName}).waitFor({state:'detached',timeout:1000});
    await page.getByText('Cancellation was not confirmed. Check status or restore the edited draft.',{exact:true}).waitFor();
    await control({release:'1'});
    await page.unroute(pattern);
    const restore=page.getByRole('button',{name:'Restore edited draft',exact:true});
    await restore.waitFor();
    await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Restore edited draft')?.disabled);
    await restore.click();
    assert.equal(await user.getByRole('textbox',{name:editName}).inputValue(),'Recovery draft after failed Cancel');
    assert.equal(await composer.inputValue(),draft);
    await user.getByRole('button',{name:'Cancel',exact:true}).click();
  });


  await scenario('status failure keeps a pending local return without losing the edit or replaying it', async (page, context) => {
    await open(page, context);
    const user=page.locator('.user-message').last(), reply=page.locator('.ai-message').last();
    const composer=page.locator('#prompt-input');
    const before=await user.locator(':scope > p').textContent();
    const answer=await reply.locator('.ai-response').textContent();
    const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    await composer.fill(draft);
    await user.hover();
    await user.getByRole('button',{name:editName}).click();
    await user.getByRole('textbox',{name:editName}).fill('Preserve this edit after a status outage');
    await control({delay:'1'});
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    let cancels=0;
    page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/edit/cancel'))cancels++;});
    const pattern='**/conversation/1/regeneration**';
    const handler=r=>r.request().method()==='GET'?r.abort():r.continue();
    await page.route(pattern,handler);
    try {
      await user.getByRole('button',{name:'Cancel generation',exact:true}).click();
      await user.getByRole('textbox',{name:editName}).waitFor({state:'detached',timeout:1000});
      await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
      assert.equal(await user.locator(':scope > p').textContent(),before);
      assert.equal(await reply.locator('.ai-response').textContent(),answer);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(cancels,0);
      await page.reload();
      await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
      assert.equal(await user.getByRole('textbox',{name:editName}).count(),0);
      assert.equal(await user.locator(':scope > p').textContent(),before);
      assert.equal(await composer.inputValue(),draft);
    } finally {
      await page.unroute(pattern,handler);
    }
    await page.getByRole('button',{name:'Check status',exact:true}).click();
    await page.getByText('Cancellation was not confirmed. Check status or restore the edited draft.',{exact:true}).waitFor();
    const confirmedCancel=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/edit/cancel'));
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await confirmedCancel;
    await page.getByText(/Canceling edit…/).waitFor();
    assert.equal(cancels,1);
    await control({release:'1'});
    await page.waitForFunction(async token=>{
      const response=await fetch('/conversation/1/regeneration',{headers:{'X-CSRF-Token':token}});
      return (await response.json()).active===null;
    },csrf);
    await page.reload();
    await user.getByRole('button',{name:editName}).waitFor();
    assert.equal(await user.locator(':scope > p').textContent(),before);
    assert.equal(await composer.inputValue(),draft);
  },{viewport:{width:320,height:720},hasTouch:true});

  await scenario('cancellation gates Send and Retry until authoritative status, across reload and other chats', async (page, context) => {
    await open(page,context);
    const composer=page.locator('#prompt-input');
    const send=page.locator('#prompt-form button[type=submit]');
    const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{
      form:{...form,csrf_token:csrf}
    })).status(),204);
    await control({failed:'1'});
    await composer.fill('Synthetic confirmed failure for Retry');
    await composer.press('Enter');
    const retry=page.locator('.retry-button').last();
    await retry.waitFor();
    await composer.fill('Synthetic successful guard baseline');
    await composer.press('Enter');
    const user=page.locator('.user-message').last();
    await user.getByRole('button',{name:editName}).waitFor();
    await user.hover();
    await user.getByRole('button',{name:editName}).click();
    await user.getByRole('textbox',{name:editName}).fill('Synthetic guarded edit');
    await control({delay:'1'});
    await user.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    const pattern='**/conversation/1/regeneration**';
    const unavailable=r=>r.request().method()==='GET'?r.abort():r.continue();
    await page.route(pattern,unavailable);
    await user.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
    let sends=0;
    page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/')sends++;});
    async function assertBlocked() {
      await composer.fill(draft);
      assert.equal(await send.isDisabled(),true,"Send disabled: "+page.url());
      assert.equal(await retry.isDisabled(),true,"Retry disabled: "+page.url());
      const count=await page.locator('.message').count();
      const before=sends;
      await composer.press('Enter');
      await page.locator('#prompt-form').evaluate(f=>f.requestSubmit());
      await send.evaluate(b=>{b.disabled=false;b.click();});
      await retry.evaluate(b=>{b.disabled=false;b.click();});
      await page.waitForTimeout(75);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(await page.locator('dialog[open]').count(),0);
      assert.equal(await page.locator('.message').count(),count);
      assert.equal(sends,before);
      await composer.dispatchEvent('input');
      await page.evaluate(()=>document.dispatchEvent(new Event('tarvx-conversation-send-state')));
    }
    await assertBlocked();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
    await assertBlocked();
    await page.reload();
    await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
    await assertBlocked();
    await page.unroute(pattern,unavailable);
    await page.getByRole('button',{name:'Check status',exact:true}).click();
    await page.getByRole('button',{name:'Cancel generation',exact:true}).waitFor();
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await page.getByText(/Canceling edit…/).waitFor();
    await assertBlocked();
    await page.goto(base+'/');
    await composer.fill('Synthetic other conversation while cancellation settles');
    await composer.press('Enter');
    await page.locator('.user-message').getByText('Synthetic other conversation while cancellation settles',{exact:true}).waitFor();
    await page.waitForURL(url=>url.searchParams.has('conversation_id'));
    assert.notEqual(new URL(page.url()).searchParams.get('conversation_id'),'1');
    await page.goto(base+'/?conversation_id=1');
    await page.getByText(/Canceling edit…/).waitFor();
    await assertBlocked();
    await control({release:'1'});
    await page.waitForFunction(async()=> (await (await fetch('/conversation/1/regeneration')).json()).active===null);
    await page.waitForFunction(()=>!document.querySelector('#prompt-form button[type=submit]').disabled);
    assert.equal(await user.locator(':scope > p').textContent(),'Synthetic successful guard baseline');
    assert.equal(await user.getByText(/Preview/).count(),0);
    await composer.fill('');
    await retry.click();
    await page.locator('.user-message').last().getByText('Synthetic confirmed failure for Retry',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#prompt-input').value==='');
    await composer.fill('Synthetic Send after confirmed cancellation');
    await page.waitForFunction(()=>!document.querySelector('#prompt-form button[type=submit]').disabled);
    await composer.press('Enter');
    await page.getByText('Synthetic Send after confirmed cancellation',{exact:true}).waitFor();
  });

}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error.message);process.exitCode=1;});
