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
    await reply.getByRole('button',{name:'Regenerate',exact:true}).click();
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
      await page.getByText(/Edit canceled.*Gemini may still be running/).waitFor();
      assert.equal(await user.getByRole('textbox',{name:editName}).count(),0);
      assert.equal(await user.locator(':scope > p').textContent(),before);
      assert.equal(await reply.locator('.ai-response').textContent(),previousReply);
      assert.equal(await composer.inputValue(),draft);
      const other = await context.newPage();
      await other.goto(base+'/?conversation_id=1');
      await other.getByText(/Edit canceled.*Gemini may still be running/).waitFor();
      assert.equal(await other.locator('.user-message > p').last().textContent(),before);
      await other.close();
    } finally {
      await control({release:'1'});
      await page.unroute(route);
    }
    await page.getByText('Edit canceled. The previous exchange is unchanged.').waitFor();
    await page.reload();
    assert.equal(await user.locator(':scope > p').textContent(),before);
    assert.equal(await reply.locator('.ai-response').textContent(),previousReply);
    assert.equal(await composer.inputValue(),draft);
  });

  await scenario('verified actions fit seven themes in archived chats and retain the empty conversation', async (page, context) => {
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
    for (const theme of ['dark','light','espresso','aqua','forest','plum','tarvx']) {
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
    await page.locator('.empty-state').waitFor();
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
        await page.getByText(/canceled edit is excluded from history/).waitFor();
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

}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error.message);process.exitCode=1;});
