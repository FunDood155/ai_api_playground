/* Focused user-prompt navigation UI checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; no new dependencies required.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
async function main() {
  let chromium;
  try {({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'));}
  catch (_) {console.error('NOT RUN: existing Playwright module required.');return 2;}
  const server=spawn(process.env.TEST_PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization','--automation'],{stdio:['ignore','pipe','pipe']});
  let browser,timer,stderr='';let passed=0,failed=0;
  server.stderr.on('data',b=>{stderr+=b;});
  try {
    const base=await new Promise((resolve,reject)=>{
      let buffer='';timer=setTimeout(()=>reject(Error('Fake server timed out')),15000);
      server.once('error',reject);server.once('exit',()=>reject(Error('Fake server exited: '+stderr)));
      server.stdout.on('data',b=>{buffer+=b;const line=buffer.split('\n').find(s=>s.startsWith('{"url":'));
        if(line){clearTimeout(timer);resolve(JSON.parse(line).url);}});
    });
    assert.equal(new URL(base).hostname,'127.0.0.1');
    try {browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,
      args:process.env.CHROMIUM_ARGS_JSON?JSON.parse(process.env.CHROMIUM_ARGS_JSON):[]});}
    catch (_) {console.error('NOT RUN: existing Chromium binary required.');return 2;}
    async function scenario(name,run,options={}) {
      if(process.env.TOUR_CASE_FILTER&&!name.includes(process.env.TOUR_CASE_FILTER)) return;
      const context=await browser.newContext({viewport:{width:1366,height:768},...options});
      const errors=[];
      try {
        await context.route('**/*',route=>{
          const url=new URL(route.request().url());
          if(url.origin===base)return route.continue();
          const asset=process.env.BROWSER_ASSET_DIR;
          if(asset&&url.href==='https://cdn.jsdelivr.net/npm/marked@15.0.12/lib/marked.umd.js')
            return route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:fs.readFileSync(path.join(asset,'marked/lib/marked.umd.js'))});
          if(asset&&url.href==='https://cdn.jsdelivr.net/npm/dompurify@3.4.17/dist/purify.min.js')
            return route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:fs.readFileSync(path.join(asset,'dompurify/dist/purify.min.js'))});
          return route.abort();
        });
        const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
        await run(page,context);assert.deepEqual(errors,[]);passed++;console.log('PASS '+name);
      } catch(e) {failed++;console.error('FAIL '+name+': '+e.stack);
        if(process.env.TOUR_SCREENSHOT_DIR&&context.pages()[0]) await context.pages()[0].screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,'failure-'+name.replace(/[^a-z0-9]+/gi,'-')+'.png')});
      }
      finally {await context.close();}
    }
    let cookies;
    async function login(page,saved=true) {
      if(cookies) await page.context().addCookies(cookies);
      else { await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');await page.locator('[name=password]').fill('offline-browser-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies(); }
      await page.goto(base+(saved?'/?conversation_id=1':'/'));
      await page.waitForFunction(()=>window.tarvxChat && document.querySelector('#tools-settings-status').textContent!=='Loading settings…');
      if(saved) await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
    }
    async function config(page,{count=2,retry=false,prompt='Next',quick=[]}={}) {
      const response=await page.evaluate(async data=>(await fetch('/conversation/1/tools',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(data)})).status,
        {quick_prompts:quick,auto_repeat:{prompt,count,retry_once:retry}});
      assert.equal(response,200);await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
      await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('#tools-tab-tools-auto-section').click();
      await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);
    }
    async function openRepeat(page) {
      if(await page.locator('#tools-sidebar').isHidden()) await page.locator('#tools-toggle').click();
      await page.getByRole('tab',{name:'Auto Repeat'}).click();
    }
    async function setDraft(page,draft) {
      const opened=await page.locator('#tools-sidebar').isVisible();
      if(opened)await page.locator('#tools-close').click();
      await page.locator('#prompt-input').fill(draft);
      if(opened)await openRepeat(page);
    }
    async function manualThenRepeat(page,text) {
      await page.locator('#tools-close').click();
      await page.locator('#prompt-input').fill(text);
      await page.locator('#send-button').click();
      await openRepeat(page);
      await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);
    }
    async function saved(route,extra={}) {
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({outcome:'saved',conversation_id:1,user_message_id:String(Date.now()),ai_message:'Saved synthetic reply',...extra})});
    }
    async function failedReply(route,safe=true) {
      await route.fulfill({status:503,json:{outcome:'failed',conversation_id:1,user_message_id:String(Date.now()),
        user_message:'Next',retry_allowed:true,auto_retry_safe:safe,
        automation_retry_ticket:safe?'fixture-retry-ticket':null,error:'Temporary synthetic failure'}});
    }
    async function mockPosts(page,handler) {
      const posts=[];
      await page.route(base+'/',async route=>{
        if(route.request().method()!=='POST')return route.continue();
        posts.push(route.request());await handler(route,posts.length);
      });return posts;
    }
    async function statusIs(page,text) { await page.waitForFunction(s=>document.querySelector('#auto-repeat-status').textContent.startsWith(s),text); }
    await scenario('Compact Auto Repeat disclosure, quota and configured progress at desktop and mobile widths',async page=>{
      await login(page);await config(page,{count:5});
      const section=page.locator('#tools-auto-section');
      const details=page.locator('#auto-repeat-help');
      const summary=details.getByText('How Auto Repeat works',{exact:true});
      const quota=page.locator('#auto-repeat-quota');
      const autoHeading=page.getByRole('tab',{name:'Auto Repeat'});
      const countLabel=section.locator('label[for=auto-repeat-count]');
      await page.getByRole('tab',{name:'Quick Prompts'}).click();
      assert.equal(await autoHeading.innerText(),'Auto Repeat');
      assert.equal(await countLabel.isVisible(),false);
      await autoHeading.click();
      assert.equal(await autoHeading.innerText(),'Auto Repeat');
      assert.equal(await countLabel.innerText(),'Repetitions (1–15)');
      assert.equal(await quota.innerText(),'Runs in this tab. Each repeat may consume API quota.');
      assert.match(await page.locator('#auto-repeat-start').getAttribute('aria-describedby'),/\bauto-repeat-quota\b/);
      assert.equal(await page.locator('#auto-repeat-status').textContent(),'Stopped · 0/5 completed');
      assert.equal(await details.locator('ul').isVisible(),false);
      await summary.focus();await page.keyboard.press('Enter');
      const help=await details.locator('ul').innerText();
      for(const phrase of ['browser tab','leaving the page stops','Sleep or network','Tools panels keeps it running',
        'up to 15 repeats','composer draft','provider quota','multiple model attempts','30 seconds','unknown result','may still finish']){
        assert(help.includes(phrase),phrase);
      }
      await summary.click();
      assert.equal(await details.locator('ul').isVisible(),false);
      for(const width of [1366,390,320]){
        await page.setViewportSize({width,height:768});
        const boxes=await Promise.all(['save','start','stop'].map(action=>page.locator('#auto-repeat-'+action).boundingBox()));
        const notice=await quota.boundingBox();
        assert(boxes.every(box=>box&&box.x>=0&&box.x+box.width<=width+1));
        assert(boxes.every(box=>Math.abs(box.y-boxes[0].y)<=2));
        assert(notice.y+notice.height<=boxes[1].y);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      }
      await page.locator('#auto-repeat-count').fill('0');
      assert.equal(await page.locator('#auto-repeat-start').isDisabled(),true);
      await page.locator('#auto-repeat-save').click();
      assert.equal(await page.locator('#auto-repeat-start').isDisabled(),true);
      assert.match(await page.locator('#tools-settings-status').innerText(),/Choose 1–15 repetitions/);
    });
    await scenario('Auto Repeat close keeps staged edits until an explicit choice',async page=>{
      await login(page);await config(page,{prompt:'Saved Auto Repeat prompt'});
      const field=page.locator('#auto-repeat-prompt');
      await field.fill('Staged Auto Repeat prompt');
      await page.locator('#tools-close').click();
      const dialog=page.getByRole('dialog',{name:'Unsaved Auto Repeat settings'});
      await dialog.getByRole('button',{name:'Keep editing'}).click();
      assert.equal(await field.inputValue(),'Staged Auto Repeat prompt');
      await page.locator('#tools-close').click();
      await dialog.getByRole('button',{name:'Discard changes'}).click();
      await page.locator('#tools-sidebar').waitFor({state:'hidden'});
      assert.equal(await field.inputValue(),'Saved Auto Repeat prompt');
      await page.locator('#tools-toggle').click();
      await page.locator('#tools-tab-tools-auto-section').click();
      assert.equal(await page.locator('#auto-repeat-retry').isDisabled(),false);
    });
    await scenario('Quick Prompt CRUD persists five MCQ labels, sends once and preserves draft',async page=>{
      await login(page);await config(page,{quick:[]});
      await page.getByRole('tab',{name:'Quick Prompts'}).click();
      assert.equal(await page.locator('#tools-quick-section > .tools-hint').textContent(),
        'Up to 5 prompts per group. Each sends once without changing your draft.');
      for(const label of ['A','B','C','D','Next']) {
        await page.locator('#quick-prompt-add').click();await page.locator('#tools-label').fill(label);await page.locator('#tools-message').fill('Option '+label);await page.locator('#tools-editor-form [type=submit]').click();await page.waitForFunction(()=>!document.querySelector('#tools-prompt-editor').open);
      }
      assert.equal(await page.locator('#quick-prompt-add').isDisabled(),false);
      await page.locator('#quick-prompt-add').click();
      assert.equal(await page.locator('#tools-prompt-scope option[value=local]').isDisabled(),true);
      await page.locator('#tools-editor-cancel').click();
      await page.reload();await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('.quick-send').first().waitFor();
      assert.deepEqual(await page.locator('.quick-send').allTextContents(),['A','B','C','D','Next']);
      await page.locator('#tools-close').click();
      await page.locator('#prompt-input').fill('Unsent protected draft');
      await page.locator('#tools-toggle').click();
      let sends=0;page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')sends++;});
      await page.locator('.quick-send').first().click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);
      assert.equal(sends,1);assert.equal(await page.locator('#prompt-input').inputValue(),'Unsent protected draft');
      assert.equal(await page.locator('.chat > .user-message p').last().textContent(),'Option A');
      await page.locator('.quick-edit').first().click();await page.locator('#tools-label').fill('Edited');await page.locator('#tools-editor-form [type=submit]').click();await page.waitForFunction(()=>!document.querySelector('#tools-prompt-editor').open);
      await page.locator('.quick-delete').last().click();await page.waitForFunction(()=>document.querySelectorAll('.quick-send').length===4);
      await page.reload();await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('.quick-send').first().waitFor();assert.equal(await page.locator('.quick-send').first().textContent(),'Edited');
    });
    await scenario('Global prompts and selected saved Auto Repeat scope stay independent',async page=>{
      await login(page);await config(page,{count:2,prompt:'Only this chat',quick:[{label:'Local',prompt:'Local message'}]});
      const field=page.locator('#auto-repeat-prompt');
      const globalScope=page.locator('#auto-repeat-scope [data-scope=global]');
      const localScope=page.locator('#auto-repeat-scope [data-scope=local]');
      assert.equal(await localScope.getAttribute('aria-pressed'),'true');
      await page.getByRole('tab',{name:'Quick Prompts'}).click();
      await page.locator('#quick-prompt-add').click();
      await page.locator('#tools-prompt-scope').selectOption('global');
      await page.locator('#tools-label').fill('Global');
      await page.locator('#tools-message').fill('Global message');
      await page.locator('#tools-editor-form [type=submit]').click();
      await page.locator('#quick-global-list .quick-send').waitFor();
      assert.equal(await page.locator('#quick-local-list .quick-send').textContent(),'Local');
      await openRepeat(page);
      await globalScope.click();
      await field.fill('All chats');
      await localScope.click();
      assert.equal(await globalScope.getAttribute('aria-pressed'),'true');
      await page.locator('#auto-repeat-save').click();
      await page.waitForFunction(()=>document.querySelector('#tools-settings-status').textContent==='Saved globally.');
      await localScope.click();
      assert.equal(await field.inputValue(),'Only this chat');
      await globalScope.click();
      assert.equal(await field.inputValue(),'All chats');
      const posts=await mockPosts(page,route=>saved(route));
      await setDraft(page,'Keep draft');
      await page.locator('#auto-repeat-start').click();
      await statusIs(page,'Finished');
      assert.equal(posts.length,1);
      assert.match(posts[0].postData(),/All(?:\+|%20| )chats/);
      assert.equal(await page.locator('#conversation-id').inputValue(),'1');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft');
      await localScope.click();
      await page.locator('#auto-repeat-remove-override').click();
      await page.waitForFunction(()=>document.querySelector('#auto-repeat-scope [data-scope=global]').getAttribute('aria-pressed')==='true');
      assert.equal(await field.inputValue(),'All chats');
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#auto-repeat-prompt').value==='All chats');
      assert.equal(await localScope.getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('#quick-global-list .quick-send').count(),1);
      assert.equal(await page.locator('#quick-local-list .quick-send').count(),1);
      await page.locator('#tools-toggle').click();
      await page.locator('#tools-tab-tools-quick-section').click();
      await page.locator('#quick-global-list .quick-delete').click();
      await page.waitForFunction(()=>!document.querySelector('#quick-global-list .quick-send'));
      assert.equal(await page.locator('#quick-local-list .quick-send').count(),1);
    });
    for(const width of [1440,768,390,320]) {
      await scenario('Centered Tools, keyboard, backdrop and focus at '+width,async page=>{
        await login(page);
        const before=await page.locator('.chat-main').boundingBox();
        await page.locator('#tools-toggle').click();
        const panel=await page.locator('#tools-window').boundingBox();
        assert.equal(panel.width,width<=680?width:Math.min(800,width-48));
        assert(Math.abs(panel.x+panel.width/2-width/2)<1);
        assert.deepEqual(await page.locator('.chat-main').boundingBox(),before);
        assert.equal(await page.locator('#user-prompt-navigation').isVisible(),false);
        await page.keyboard.press('Shift+Tab');
        assert.equal(await page.locator('#tools-window').evaluate(n=>n.contains(document.activeElement)),true);
        await page.getByRole('tab',{name:'Auto Repeat'}).click();
        assert.equal(await page.getByRole('tabpanel').count(),1);
        assert.equal(await page.locator('#tools-auto-section').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
        if(width>680)await page.mouse.click(2,2);else await page.keyboard.press('Escape');
        await page.locator('#tools-window').waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>document.activeElement.id),'tools-toggle');
      },{viewport:{width,height:844}});
    }
    await scenario('idle Start performs exactly fifteen sequential saved replies, no draft mutation',async page=>{
      await login(page);await config(page,{count:15});await setDraft(page,'Keep this draft');
      let outstanding=0,max=0;const posts=await mockPosts(page,async route=>{outstanding++;max=Math.max(max,outstanding);await saved(route);outstanding--;});
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Finished');
      assert.equal(posts.length,15);assert.equal(max,1);assert.match(await page.locator('#auto-repeat-status').textContent(),/15\/15 completed/);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this draft');
      assert.equal(await page.locator('.chat > .ai-message').count()>=15,true);
    });
    await scenario('Smart Start arms for a manual reply and never sends until saved',async page=>{
      await login(page);await config(page,{count:2});let held;
      const posts=await mockPosts(page,async(route,n)=>{if(n===1){held=route;return;}await saved(route);});
      await manualThenRepeat(page,'Original manual');
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Armed');assert.equal(posts.length,1);
      await page.locator('#tools-close').click();await page.locator('#account-trigger').click();await page.locator('.workspace-launch').click();assert.equal(await page.evaluate(()=>window.tarvxAutomationActive),true);assert.match(await page.locator('#tools-run-summary').textContent(),/Armed/);await page.locator('#workspace-tools').click();assert.equal(await page.evaluate(()=>window.tarvxAutomationActive),true);
      await saved(held);await statusIs(page,'Finished');assert.equal(posts.length,3);
    });
    for(const outcome of ['failed','unknown']) await scenario('armed original '+outcome+' stops without automated send',async page=>{
      await login(page);await config(page);let held;const posts=await mockPosts(page,async route=>{held=route;});
      await manualThenRepeat(page,'Manual');
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Armed');
      if(outcome==='failed')await failedReply(held);else await held.fulfill({status:503,contentType:'application/json',body:JSON.stringify({outcome:'unknown',conversation_id:1,retry_allowed:false})});
      await statusIs(page,'Error');assert.equal(posts.length,1);
    });
    await scenario('Stop remains available outside Tools and waits honestly for in-flight completion',async page=>{
      await login(page);await config(page,{count:4});let held;const posts=await mockPosts(page,async route=>{held=route;});
      const request=page.waitForRequest(r=>r.method()==='POST'&&r.url()===base+'/');
      await page.locator('#auto-repeat-start').click();await request;await page.mouse.click(2,2);
      await page.locator('#tools-window').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.tarvxAutomationActive),true);
      await page.locator('#tools-stop-outside').click();await statusIs(page,'Stopping');assert.equal(posts.length,1);
      await saved(held);await statusIs(page,'Stopped');assert.match(await page.locator('#auto-repeat-status').textContent(),/1\/4/);assert.equal(posts.length,1);
    });
    for(const second of ['saved','failed']) await scenario('explicit transient failure retries once after thirty seconds then '+second,async page=>{
      await login(page);await config(page,{count:1,retry:true});await page.clock.install();
      const posts=await mockPosts(page,async(route,n)=>n===1||second==='failed'?failedReply(route):saved(route));
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Retrying');assert.equal(posts.length,1);
      await page.clock.fastForward(29000);assert.equal(posts.length,1);await page.clock.fastForward(1000);
      await statusIs(page,second==='saved'?'Finished':'Error');assert.equal(posts.length,2);
      assert.match(posts[0].postData(), /name="chat_dispatch_id"/);
      assert.match(posts[1].postData(), /name="automation_retry_ticket"\r\n\r\nfixture-retry-ticket/);
      assert.equal(await page.locator('.status-failed').count(),second==='saved'?1:2);
    });
    await scenario('Stop cancels retry countdown without another send',async page=>{
      await login(page);await config(page,{retry:true});await page.clock.install();const posts=await mockPosts(page,route=>failedReply(route));
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Retrying');await page.locator('#auto-repeat-stop').click();await statusIs(page,'Stopped');
      await page.clock.fastForward(60000);assert.equal(posts.length,1);
    });
    for(const failure of ['permanent','network','unknown','html','auth'])await scenario(failure+' failure never auto retries',async page=>{
      await login(page);await config(page,{retry:true});const posts=await mockPosts(page,async route=>{
        if(failure==='permanent')return failedReply(route,false);
        if(failure==='network')return route.abort();
        if(failure==='html')return route.fulfill({status:500,contentType:'text/html',body:'<html>failure</html>'});
        return route.fulfill({status:failure==='auth'?401:503,contentType:'application/json',body:JSON.stringify({outcome:failure==='auth'?'rejected':'unknown',retry_allowed:true})});
      });await page.locator('#auto-repeat-start').click();await statusIs(page,'Error');assert.equal(posts.length,1);
    });
    await scenario('run snapshots config and blocks manual, Quick Prompt, edit/regenerate interleaving',async page=>{
      await login(page);await config(page,{quick:[{label:'A',prompt:'Option A'}]});let held;
      const posts=await mockPosts(page,async route=>{held=route;});await page.locator('#auto-repeat-start').click();await page.waitForFunction(()=>window.tarvxChat.state().busy);
      assert.equal(await page.locator('#auto-repeat-prompt').isDisabled(),true);assert.equal(await page.locator('.quick-send').isDisabled(),true);
      await setDraft(page,'Editable draft');await page.locator('#prompt-form').evaluate(n=>n.requestSubmit());
      await page.locator('.quick-send').evaluate(n=>n.click());assert.equal(posts.length,1);
      await page.locator('#auto-repeat-stop').click();await saved(held);await statusIs(page,'Stopped');assert.equal(await page.locator('#prompt-input').inputValue(),'Editable draft');
    });
    await scenario('New Chat stages, binds only to confirmed saved first chat, then Smart Starts',async page=>{
      await login(page,false);await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('#tools-tab-tools-auto-section').click();
      await page.locator('#auto-repeat-scope [data-scope=local]').click();
      await page.locator('#auto-repeat-prompt').fill('Next');await page.locator('#auto-repeat-count').fill('1');await page.locator('#auto-repeat-save').click();
      await page.waitForFunction(()=>document.querySelector('#tools-settings-status').textContent.startsWith('Staged'));
      assert.equal(await page.locator('#auto-repeat-start').isDisabled(),true);
      let held;const posts=await mockPosts(page,async(route,n)=>{if(n===1){held=route;return;}await saved(route,{conversation_id:987654});});
      // Configuration must target only the new server-confirmed conversation.
      let bound=[];await page.route('**/conversation/987654/tools',async route=>{bound.push(route.request().method());await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({settings:{quick_prompts:[],auto_repeat:{prompt:'Next',count:1,retry_once:false}}})});});
      // The mocked first-send response represents a saved conversation that the fixture does not store.
      await page.route('**/conversation/987654/regeneration',route=>route.fulfill({status:503,
        json:{state:'unavailable',send_safe:true,error_code:'regeneration_schema_missing'}}));
      await manualThenRepeat(page,'First message');
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Armed');await saved(held,{conversation_id:987654,is_new_conversation:true,conversation_title:'New owned chat'});
      await statusIs(page,'Finished');assert.equal(posts.length,2);assert.deepEqual(bound,['POST']);assert.equal(await page.locator('#conversation-id').inputValue(),'987654');
    });
    await scenario('two tabs cannot start duplicate sequences for the same conversation',async(page,context)=>{
      await login(page);await config(page);const other=await context.newPage();await login(other);await config(other);
      let held;const posts=await mockPosts(page,async route=>{held=route;});let otherPosts=0;await mockPosts(other,async route=>{otherPosts++;await saved(route);});
      await page.locator('#auto-repeat-start').click();await page.waitForFunction(()=>window.tarvxChat.state().busy);
      await other.locator('#auto-repeat-start').click();await statusIs(other,'Error — Auto Repeat is active in another tab');assert.equal(otherPosts,0);
      await page.locator('#auto-repeat-stop').click();await saved(held);await statusIs(page,'Stopped');assert.equal(posts.length,1);
    });
    await scenario('reload clears execution and configuration alone persists',async page=>{
      await login(page);await config(page,{retry:true});const posts=await mockPosts(page,route=>failedReply(route));await page.locator('#auto-repeat-start').click();await statusIs(page,'Retrying');
      await page.reload();assert.equal(await page.locator('#tools-sidebar').isVisible(),false);await statusIs(page,'Stopped');assert.equal(posts.length,1);
      await page.locator('#tools-toggle').click();assert.equal(await page.locator('#auto-repeat-prompt').inputValue(),'Next');
    });
    await scenario('missing migration disables Tools with setup message while composer works',async page=>{
      await page.route('**/conversation/1/tools',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Tools migration unavailable'})}));
      await login(page);await page.locator('#tools-toggle').click();await page.waitForFunction(()=>document.querySelector('#tools-settings-status').textContent.includes('manual Tools migration'));
      await page.waitForFunction(()=>!document.querySelector('#quick-prompt-add').disabled);
      await page.locator('#tools-close').click();await page.locator('#prompt-input').fill('Normal draft');
      await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);
    });
    await scenario('external sends preserve exact draft and prompt-assistance Undo chain',async page=>{
      await login(page);await config(page,{count:1,quick:[{label:'Next',prompt:'Next'}]});await page.locator('#tools-close').click();
      await page.locator('#prompt-input').fill('  Original draft\n');
      await page.locator('#prompt-suggestions-toggle').click();await page.locator('[data-suggestion="0"]').click();
      const draft=await page.locator('#prompt-input').inputValue();assert.equal(await page.locator('#prompt-assistance-undo').isVisible(),true);
      await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();
      await mockPosts(page,route=>saved(route));await page.locator('.quick-send').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);
      assert.equal(await page.locator('#prompt-input').inputValue(),draft);
      await openRepeat(page);await page.locator('#auto-repeat-start').click();await statusIs(page,'Finished');
      assert.equal(await page.locator('#prompt-input').inputValue(),draft);
      await page.locator('#tools-close').click();await page.locator('#prompt-assistance-undo').click();assert.equal(await page.locator('#prompt-input').inputValue(),'  Original draft\n');
    });
    await scenario('unsaved config and model/fallback guards prevent Start',async page=>{
      await login(page);await config(page);await page.locator('#auto-repeat-count').fill('16');assert.equal(await page.locator('#auto-repeat-start').isDisabled(),true);
      await page.locator('#auto-repeat-save').click();assert.equal(await page.locator('#auto-repeat-start').isDisabled(),true);
      await page.locator('#auto-repeat-count').fill('3');await page.locator('#auto-repeat-save').click();await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);
      await page.evaluate(()=>window.tarvxConversationSendGuard.update('1',true));await page.waitForFunction(()=>document.querySelector('#auto-repeat-start').disabled);
      await page.evaluate(()=>window.tarvxConversationSendGuard.update('1',false));await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);
      await page.evaluate(()=>{fallbackDirty=true;document.dispatchEvent(new Event('tarvx-chat-updated'));});await page.waitForFunction(()=>document.querySelector('#auto-repeat-start').disabled);
    });
    await scenario('late manual completion after Stop cannot revive an armed run',async page=>{
      await login(page);await config(page);let held;const posts=await mockPosts(page,async route=>{held=route;});
      await manualThenRepeat(page,'Manual');
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Armed');await page.locator('#auto-repeat-stop').click();await statusIs(page,'Stopped');
      await saved(held);await page.waitForFunction(()=>!window.tarvxChat.state().busy);assert.equal(posts.length,1);await statusIs(page,'Stopped');
    });
    await scenario('retry off never retries even an explicitly transient failed reply',async page=>{
      await login(page);await config(page,{retry:false});await page.clock.install();const posts=await mockPosts(page,route=>failedReply(route));
      await page.locator('#auto-repeat-start').click();await statusIs(page,'Error');await page.clock.fastForward(60000);assert.equal(posts.length,1);
    });
    await scenario('navigation away cancels retry and never resumes on return',async page=>{
      await login(page);await config(page,{retry:true});const posts=await mockPosts(page,route=>failedReply(route));await page.locator('#auto-repeat-start').click();await statusIs(page,'Retrying');
      await page.goto(base+'/dashboard');await page.goBack();await statusIs(page,'Stopped');assert.equal(posts.length,1);
    });
    await scenario('logout cancels retry without a second send',async page=>{
      await login(page);await config(page,{retry:true});const posts=await mockPosts(page,route=>failedReply(route));await page.locator('#auto-repeat-start').click();await statusIs(page,'Retrying');
      await page.locator('form[action="/logout"]').evaluate(n=>n.requestSubmit());await page.waitForURL(base+'/login');assert.equal(posts.length,1);
      cookies=null;
    });
    await scenario('New Chat config save failure after original reply prevents automated sends',async page=>{
      await login(page,false);await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('#tools-tab-tools-auto-section').click();
      await page.locator('#auto-repeat-scope [data-scope=local]').click();
      await page.locator('#auto-repeat-prompt').fill('Next');await page.locator('#auto-repeat-save').click();await page.waitForFunction(()=>document.querySelector('#tools-settings-status').textContent.startsWith('Staged'));
      let held;const posts=await mockPosts(page,async route=>{held=route;});await page.route('**/conversation/987653/tools',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"Setup required"}'}));
      await manualThenRepeat(page,'First');
      await page.locator('#auto-repeat-start').click();await saved(held,{conversation_id:987653,is_new_conversation:true});await statusIs(page,'Error');assert.equal(posts.length,1);
    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  }finally{clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
