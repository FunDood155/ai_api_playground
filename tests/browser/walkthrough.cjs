/* Optional new-chat UI checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization'],{stdio:['ignore','pipe','pipe']});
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
    const dialog = page => page.locator('#walkthrough-dialog');
    const action = (page, name) => dialog(page).getByRole('button',{name,exact:true});
    async function login(page) {
      if(cookies) {await page.context().addCookies(cookies);await page.goto(base+'/');return;}
      await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies();
    }
    async function control(page, values={}) {
      const csrf=await page.locator('[name=csrf_token]').first().inputValue();
      assert.equal((await page.request.post(base+'/__test__/tour',{form:{csrf_token:csrf,...values}})).status(),204);
    }
    async function state(page) {return (await page.request.get(base+'/walkthrough')).json();}
    async function invite(page) {
      await login(page);await control(page,{status:'pending'});await page.goto(base+'/');
      await dialog(page).waitFor();assert.equal(await page.locator('#walkthrough-dialog').getAttribute('data-mode'),'invite');
    }
    async function manual(page) {
      await login(page);await control(page);await page.goto(base+'/?tour=1');
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
    }
    async function finish(page, count=7) {
      for(let i=1;i<count;i++) await action(page,'Next').click();
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
    }
    await scenario('new registration redirects to login then invites without inventing chats or calling Gemini',async(page)=>{
      await page.goto(base+'/register');await page.locator('[name=username]').fill('New tour user');
      await page.locator('[name=password]').fill('offline-register-password');await page.locator('.auth-submit').click();
      await page.waitForURL(base+'/login');
      await page.locator('[name=username]').fill('New tour user');await page.locator('[name=password]').fill('offline-register-password');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      await dialog(page).waitFor();assert.equal(await page.locator('.conversation-row').count(),0);
      assert.equal(await page.locator('#walkthrough-text').textContent(),"Would you like a guided tour of TARVX's features?");
      assert.equal((await state(page)).status,'pending');
      await action(page,'Skip').click();await action(page,'Cancel').click();
      assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});assert.equal((await state(page)).status,'skipped');
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
      assert.equal(await page.locator('.conversation-row').count(),0);
    });
    await scenario('historical zero-chat accounts never auto-invite and manual tours keep exemption',async(page)=>{
      await login(page);await control(page);await page.reload();
      assert.equal(await dialog(page).isVisible(),false);
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await finish(page);assert.equal((await state(page)).status,null);
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('Start consumes automatic invitation, middle Skip Cancel preserves the step, Done persists',async(page)=>{
      await invite(page);await action(page,'Start Tour').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 7'}).waitFor();
      assert.equal((await state(page)).status,'started');
      await action(page,'Next').click();await action(page,'Next').click();
      await action(page,'Skip').click();await action(page,'Cancel').click();
      assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 3 of 7');
      await action(page,'Back').click();assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 2 of 7');
      for(let i=2;i<7;i++)await action(page,'Next').click();
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'completed');
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('outside clicks are ignored and Escape opens or cancels confirmation',async(page)=>{
      await invite(page);await page.keyboard.press('Escape');
      assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      await page.keyboard.press('Escape');assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await dialog(page).click({position:{x:2,y:2}});assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Start Tour').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();await page.keyboard.press('Escape');
      await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'skipped');
    });
    await scenario('manual Help and Profile relaunch preserve skipped/completed history and drafts',async(page)=>{
      await login(page);await control(page,{status:'skipped'});await page.reload();
      await page.locator('#prompt-input').fill('Keep this unsent draft');
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal(await page.locator('dialog[open]').count(),1);
      await finish(page);assert.equal((await state(page)).status,'skipped');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this unsent draft');
      await control(page,{status:'completed'});await page.goto(base+'/dashboard?tab=profile');
      await page.getByRole('link',{name:'Start guided tour',exact:true}).click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();await finish(page);
      assert.equal((await state(page)).status,'completed');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this unsent draft');
    });
    async function trackTourDisplays(context) {
      await context.addInitScript(()=>{
        window.tourDisplays=[];window.tourModes=[];
        for(const method of ['show','showModal']) {
          const original=HTMLDialogElement.prototype[method];
          HTMLDialogElement.prototype[method]=function(...args) {
            if(this.id==='walkthrough-dialog') window.tourDisplays.push(method);
            return original.apply(this,args);
          };
        }
        new MutationObserver(records=>{
          for(const record of records) if(record.target.id==='walkthrough-dialog'&&record.attributeName==='data-mode') {
            window.tourModes.push(record.oldValue,record.target.dataset.mode);
          }
        }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-mode'],attributeOldValue:true});
      });
    }
    await scenario('manual Help and Profile never display invitation, including repeated launches with drafts and delayed Start',async(page,context)=>{
      await trackTourDisplays(context);await login(page);
      await page.route(base+'/walkthrough',async route=>{
        if(route.request().method()==='POST'&&route.request().postDataJSON().action==='start')
          await new Promise(resolve=>setTimeout(resolve,180));
        await route.continue();
      });
      const requests=watchMutations(page);
      for(const status of ['', 'skipped', 'completed']) {
        await control(page,{status});await page.goto(base+'/');
        await page.locator('#prompt-input').fill('Saved manual tour draft');
        for(const source of ['help','profile']) {
          if(source==='help') {
            await page.evaluate(()=>{window.tourDisplays=[];window.tourModes=[];});
            await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
            await page.locator('#guided-tour-launcher').click();
          } else {
            await page.goto(base+'/dashboard?tab=profile');
            await page.locator('#profile-guided-tour a').click();
          }
          await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 7'}).waitFor();
          assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['show'],'manual launch must never open a modal invitation');
          assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false,'invite mode must never be rendered');
          assert.equal(await page.locator('#walkthrough-title').textContent(),'Your conversations');
          assert.equal(await page.locator('#help-about-dialog').isVisible(),false);
          assert.equal(await page.locator('#prompt-input').inputValue(),'Saved manual tour draft');
          if(source==='help') await finish(page);
          else {await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});}
          assert.equal((await state(page)).status,status||null);
          assert.equal(await page.locator('#prompt-input').inputValue(),'Saved manual tour draft');
          assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false);
        }
      }
      assert.deepEqual(requests,[]);
    });
    await scenario('automatic first-time invitation remains modal until Start or explicit Skip',async(page,context)=>{
      await trackTourDisplays(context);await invite(page);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      assert.equal(await page.locator('#walkthrough-title').textContent(),'Welcome to TARVX');
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['showModal']);
      assert.equal((await state(page)).status,'pending');
      await action(page,'Skip').click();await action(page,'Cancel').click();
      assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      assert.equal((await state(page)).status,'pending');
      await action(page,'Start Tour').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal((await state(page)).status,'started');
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'skipped');
    });
    await scenario('missing schema and failed status writes remain truthful and leave chat usable',async(page,context)=>{
      await trackTourDisplays(context);await login(page);await control(page,{schema:'missing'});await page.goto(base+'/?tour=1');
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.ok((await page.locator('#walkthrough-error').textContent()).includes('migration'));
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['show']);
      assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false);
      await finish(page);assert.equal(await page.locator('#walkthrough-feedback').isVisible(),true);
      await control(page,{status:'pending',fail:'1'});await page.reload();await dialog(page).waitFor();
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});assert.equal((await state(page)).status,'pending');
      assert.ok((await page.locator('#walkthrough-feedback').textContent()).includes('could not be confirmed'));
      await page.locator('#prompt-input').fill('Chat still works');assert.equal(await page.locator('#send-button').isEnabled(),true);
      await control(page);
    });
    await scenario('two tabs and reload cannot reset started/skipped lifecycle',async(page,context)=>{
      await invite(page);const second=await context.newPage();await second.goto(base+'/');await dialog(second).waitFor();
      await action(page,'Start Tour').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await second.reload();assert.equal(await dialog(second).isVisible(),false);
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      await second.reload();assert.equal(await dialog(second).isVisible(),false);assert.equal((await state(second)).status,'skipped');
    });
    await scenario('progress and navigation follow an eighth test-only step without engine changes',async(page,context)=>{
      await context.route('**/static/walkthrough_steps.js',route=>route.fulfill({contentType:'text/javascript',body:
        fs.readFileSync(path.join(__dirname,'../../static/walkthrough_steps.js'),'utf8')+"\nwindow.tarvxTourSteps.push({title:'Extra test step',text:'A test-only card.',target:'#prompt-input'});"}));
      await manual(page);assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 1 of 8');
      for(let i=1;i<8;i++)await action(page,'Next').click();
      assert.equal(await page.locator('#walkthrough-title').textContent(),'Extra test step');
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('absent target and viewport resize do not freeze navigation',async(page)=>{
      await manual(page);await action(page,'Next').click();
      await page.locator('#conversation-search').evaluate(node=>{node.hidden=true;});
      await action(page,'Next').click();assert.ok((await page.locator('#walkthrough-text').textContent()).includes("isn't visible"));
      await page.setViewportSize({width:320,height:300});await action(page,'Next').click();
      await action(page,'Skip').click();await action(page,'Cancel').click();
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('new invitation defers to drafts and uncertain recovery',async(page)=>{
      await login(page);await control(page,{status:'pending'});
      await page.locator('#prompt-input').fill('Existing draft');await page.reload();
      assert.equal(await dialog(page).isVisible(),false);assert.equal(await page.locator('#prompt-input').inputValue(),'Existing draft');
      await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:new',JSON.stringify({id:'',text:'Unknown draft',submitted:'Unknown draft',unknown:true,refreshToken:''})));
      await page.reload();await page.locator('.recovery-notice').waitFor();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('tour requires no chat mutations and restores a temporarily revealed desktop sidebar',async(page)=>{
      await login(page);await control(page);await page.reload();
      let release;
      const held = new Promise(resolve=>{release=resolve;});
      await page.route(base+'/walkthrough',async route=>{
        if(route.request().method()==='GET')await held;
        return route.continue();
      });
      await control(page,{status:'pending'});await page.reload();
      await page.locator('#sidebar-toggle').click();
      assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-collapsed')),true);
      release();await dialog(page).waitFor();
      let mutations=0;
      page.on('request',request=>{if(request.method()==='POST'&&!request.url().endsWith('/walkthrough'))mutations++;});
      await action(page,'Start Tour').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-collapsed')),false);
      await finish(page);assert.equal(mutations,0);
      assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-collapsed')),true);
      assert.equal(await page.locator('#sidebar-toggle').evaluate(node=>node===document.activeElement),true,'focus should return to the initiating control');
    });
    await scenario('expired session never claims persistence and notifications can be dismissed',async(page,context)=>{
      await trackTourDisplays(context);await login(page);await control(page);await page.reload();
      await page.route(base+'/walkthrough',route=>route.request().method()==='POST'
        ?route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'Please log in again.'})})
        :route.continue());
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.ok((await page.locator('#walkthrough-error').textContent()).includes('session expired'));
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['show']);
      assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false);
      await finish(page);assert.ok((await page.locator('#walkthrough-feedback').textContent()).includes('session expired'));
      await page.getByRole('button',{name:'Dismiss tour notification'}).click();
      assert.equal(await page.locator('#walkthrough-feedback').isVisible(),false);
    });
    await scenario('mobile Help launch restores the initially open sidebar on exit',async(page)=>{
      await login(page);await control(page);await page.reload();
      await page.locator('#sidebar-toggle').click();await page.locator('#account-trigger').click();
      await page.locator('#help-about-launcher').click();await page.locator('#guided-tour-launcher').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();await finish(page);
      assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-open')),true);
      assert.equal(await page.locator('#conversation-sidebar').evaluate(node=>node.inert),false);
    },{viewport:{width:390,height:844},hasTouch:true});
    await scenario('manual launch defers to an existing edit or recovery instead of navigating away',async(page)=>{
      await login(page);await control(page);await page.reload();
      await page.locator('#prompt-input').fill('Preserved composer draft');
      await page.evaluate(()=>{
        const form=document.createElement('form');form.className='exchange-editor';
        document.querySelector('.chat').append(form);
      });
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();
      assert.equal(await dialog(page).isVisible(),false);
      assert.equal(await page.locator('#help-about-dialog').isVisible(),true);
      assert.ok((await page.locator('#guided-tour-launch-feedback').textContent()).includes('resolve'));
      assert.equal(await page.locator('#prompt-input').inputValue(),'Preserved composer draft');
    });
    await scenario('manual tour from a saved chat preserves its separate composer draft',async(page)=>{
      await login(page);await control(page);await page.goto(base+'/?conversation_id=1');
      await page.locator('#prompt-input').fill('Saved-chat draft');
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal(await page.locator('#conversation-id').inputValue(),'');
      await finish(page);await page.goto(base+'/?conversation_id=1');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Saved-chat draft');
    });
    await scenario('navigation and browser Back release an unfinished modal without replaying invitation',async(page)=>{
      await invite(page);await action(page,'Start Tour').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await page.goto(base+'/dashboard?tab=profile');await page.goBack();
      assert.equal(await dialog(page).isVisible(),false);
      assert.equal((await state(page)).status,'started');
      await page.locator('#prompt-input').fill('After returning');
      assert.equal(await page.locator('#send-button').isEnabled(),true);
    });
    async function nextTo(page, number) {
      while(Number((await page.locator('#walkthrough-progress').textContent()).match(/Step (\d+)/)[1])<number) await action(page,'Next').click();
    }
    function watchMutations(page) {
      const requests=[];
      page.on('request',request=>{
        const url=new URL(request.url());
        if(request.method()!=='GET'&&url.pathname!=='/walkthrough') requests.push(url.pathname);
        if(url.pathname==='/models/availability') requests.push(url.pathname);
      });
      return requests;
    }
    await scenario('only explicit Skip or Escape opens confirmation; outside clicks are ignored in every mode',async(page)=>{
      await invite(page);
      await page.mouse.click(2,2);assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Start Tour').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await page.mouse.click(1200,600);assert.equal(await dialog(page).getAttribute('data-mode'),'step');
      await action(page,'Skip').click();await page.mouse.click(2,2);
      assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      assert.equal((await state(page)).status,'started');
      await action(page,'Cancel').click();assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 1 of 7');
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('real sidebar wheel and keyboard scroll work while nested links and actions stay blocked',async(page)=>{
      await login(page);await control(page);await page.reload();
      const csrf=await page.locator('[name=csrf_token]').first().inputValue();
      await page.request.post(base+'/__test__/long-sidebar',{form:{csrf_token:csrf}});
      await page.reload();const list=page.locator('.conversation-list');
      await list.evaluate(node=>{node.scrollTop=60;});
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      const mutations=watchMutations(page), url=page.url();
      const box=await list.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+40);await page.mouse.wheel(0,450);
      await page.waitForFunction(()=>document.querySelector('.conversation-list').scrollTop>100);
      await list.focus();const before=await list.evaluate(node=>node.scrollTop);
      await page.keyboard.press('PageDown');await page.waitForFunction(value=>document.querySelector('.conversation-list').scrollTop>value,before);
      await list.evaluate(node=>new Promise(resolve=>{
        let last=node.scrollTop,stable=0;
        function settled(){const top=node.scrollTop;stable=top===last?stable+1:0;last=top;if(stable>=10)resolve();else requestAnimationFrame(settled);}
        requestAnimationFrame(settled);
      }));
      await page.locator('.conversation-row > a').first().evaluate(node=>node.click());
      await page.keyboard.press('Alt+n');assert.equal(page.url(),url);assert.deepEqual(mutations,[]);
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.ok(Math.abs((await list.evaluate(node=>node.scrollTop))-60)<2);
    });
    await scenario('New Chat demo is focusable but cannot navigate, submit or erase a draft',async(page)=>{
      await manual(page);const mutations=watchMutations(page);await nextTo(page,2);
      const url=page.url();await page.locator('.new-chat').focus();await page.keyboard.press('Enter');
      assert.equal(page.url(),url);assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 2 of 7');
      assert.ok((await page.locator('#walkthrough-error').textContent()).includes('Tour preview'));
      await page.locator('.new-chat').click();assert.deepEqual(mutations,[]);
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();
    });
    await scenario('actual search accepts typing and feedback, blocks results and restores original query and cache',async(page)=>{
      await login(page);await control(page);await page.reload();
      await page.locator('#conversation-search').fill('Synthetic');
      await page.waitForFunction(()=>sessionStorage.getItem('ai-playground-search-1')==='Synthetic');
      await page.locator('[data-search-role="user"]').click();
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await nextTo(page,3);const mutations=watchMutations(page),url=page.url();
      await page.locator('#conversation-search').click();await page.locator('#conversation-search').fill('No matching tour query');
      await page.waitForFunction(()=>document.querySelector('#search-empty').textContent.includes('No matching'));
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('ai-playground-search-1')),'Synthetic');
      await page.keyboard.press('Enter');await page.keyboard.press('Alt+j');
      assert.equal(page.url(),url);assert.deepEqual(mutations,[]);
      await action(page,'Next').click();assert.equal(await page.locator('#conversation-search').inputValue(),'Synthetic');
      assert.equal(await page.locator('[data-search-role="user"]').getAttribute('aria-pressed'),'true');
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('ai-playground-search-1')),'Synthetic');
    });
    await scenario('real composer typing persists but Enter, Send, submits and shortcuts cannot generate',async(page)=>{
      await manual(page);await nextTo(page,4);const mutations=watchMutations(page);
      await page.locator('#prompt-input').click();await page.locator('#prompt-input').fill('Tour draft');
      await page.keyboard.press('Enter');assert.equal(await page.locator('#prompt-input').inputValue(),'Tour draft');
      await page.keyboard.press('Shift+Enter');await page.keyboard.type('Second line');
      const draft=await page.locator('#prompt-input').inputValue();assert.ok(draft.includes('\n'));
      await page.locator('#send-button').click();await page.keyboard.press('Alt+n');await page.keyboard.press('Control+Enter');
      await page.evaluate(()=>document.querySelector('#prompt-form').requestSubmit());
      assert.deepEqual(mutations,[]);assert.equal(await page.locator('#conversation-id').inputValue(),'');
      await action(page,'Skip').click();await action(page,'Cancel').click();assert.equal(await page.locator('#prompt-input').inputValue(),draft);
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),draft);
    });
    await scenario('real model and fallback inspection restores temporary values without any settings/provider request',async(page)=>{
      await manual(page);const original=await page.locator('#model-selector').inputValue();const fallback=await page.locator('#fallback-mode').inputValue();
      const mutations=watchMutations(page);await nextTo(page,5);
      await page.locator('#model-selector').focus();await page.keyboard.press('ArrowDown');
      const options=await page.locator('#model-selector option').evaluateAll(nodes=>nodes.map(node=>node.value));
      await page.locator('#model-selector').selectOption(options.find(value=>value!==original));
      await action(page,'Next').click();assert.equal(await page.locator('#model-selector').inputValue(),original);
      await page.locator('#fallback-settings-toggle').click();assert.equal(await page.locator('#fallback-settings').isVisible(),true);
      await page.locator('#fallback-mode').selectOption('custom');
      await page.locator('#fallback-save').evaluate(node=>node.click());
      await page.locator('#model-availability-check').evaluate(node=>node.click());
      await page.locator('#fallback-settings-toggle').click();assert.equal(await page.locator('#fallback-settings').isVisible(),false);
      await action(page,'Next').click();assert.equal(await page.locator('#fallback-mode').inputValue(),fallback);
      assert.deepEqual(mutations,[]);
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
      await page.locator('#prompt-input').fill('Normal use restored');assert.equal(await page.locator('#send-button').isEnabled(),true);
    });
    await scenario('actual account menu opens for inspection but navigation, Help and logout stay inactive',async(page)=>{
      await manual(page);await nextTo(page,7);const mutations=watchMutations(page),url=page.url();
      await page.locator('#account-trigger').click();assert.equal(await page.locator('#account-menu').isVisible(),true);
      for(const selector of ['#account-menu a','#help-about-launcher','.logout-option']) await page.locator(selector).first().evaluate(node=>node.click());
      await page.locator('.logout-form').evaluate(node=>node.requestSubmit());
      assert.equal(page.url(),url);assert.equal(await page.locator('#help-about-dialog').isVisible(),false);assert.deepEqual(mutations,[]);
      await page.mouse.click(1200,400);assert.equal(await page.locator('#account-menu').isVisible(),true);
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});assert.equal(await page.locator('#account-menu').isVisible(),false);
    });
    await scenario('keyboard focus stays with card and allowed input; unrelated dimmed controls stay inert',async(page)=>{
      await manual(page);await nextTo(page,4);
      for(let i=0;i<8;i++) {
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#walkthrough-card')||document.activeElement.matches('#prompt-input,#send-button')),true);
      }
      await page.locator('#conversation-search').evaluate(node=>node.focus());
      assert.equal(await page.locator('#conversation-search').evaluate(node=>node===document.activeElement),false);
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#conversation-search').evaluate(node=>!!node.closest('[inert]')),false);
    });
    for(const viewport of [{width:390,height:844},{width:320,height:300}]) {
      await scenario('real target remains clickable on mobile '+viewport.width+'x'+viewport.height,async(page)=>{
        await manual(page);await nextTo(page,2);const mutations=watchMutations(page);
        await page.locator('.new-chat').tap();await action(page,'Next').click();
        await page.locator('#conversation-search').tap();await page.locator('#conversation-search').fill('Tour query');
        await action(page,'Next').click();await page.locator('#prompt-input').click();
        await page.locator('#prompt-input').fill('Mobile tour draft');await page.keyboard.press('Enter');
        await action(page,'Next').click();await page.locator('#model-selector').focus();await page.keyboard.press('ArrowDown');
        await action(page,'Next').click();await page.locator('#fallback-settings-toggle').click();
        await page.locator('#fallback-mode').selectOption('off');
        await action(page,'Next').click();await page.locator('#account-trigger').click();
        assert.equal(await page.locator('#account-menu').isVisible(),true);
        assert.deepEqual(mutations,[]);await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
        assert.equal(await page.locator('#prompt-input').inputValue(),'Mobile tour draft');
      },{viewport,hasTouch:true,reducedMotion:'reduce'});
    }
    await scenario('mobile touch scroll reaches the real list while outside taps leave the tour unchanged',async(page,context)=>{
      await login(page);await control(page);await page.reload();
      const csrf=await page.locator('[name=csrf_token]').first().inputValue();
      await page.request.post(base+'/__test__/long-sidebar',{form:{csrf_token:csrf}});await page.reload();
      await page.locator('#sidebar-toggle').tap();await page.locator('#account-trigger').tap();
      await page.locator('#help-about-launcher').tap();await page.locator('#guided-tour-launcher').tap();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      const list=page.locator('.conversation-list'),box=await list.boundingBox();
      const before=await list.evaluate(node=>node.scrollTop);
      const session=await context.newCDPSession(page);
      const x=box.x+box.width/2,start=box.y+box.height-35;
      await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start}]});
      for(let i=1;i<=6;i++) {
        await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:start-i*30}]});
        await page.evaluate(()=>new Promise(requestAnimationFrame));
      }
      await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.waitForFunction(value=>document.querySelector('.conversation-list').scrollTop>value,before);
      await session.detach();await page.touchscreen.tap(380,30);
      assert.equal(await dialog(page).getAttribute('data-mode'),'step');
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
    },{viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    async function searchHighlight(page) {
      await page.waitForFunction(()=>{
        const spot=document.querySelector('#walkthrough-spotlight').getBoundingClientRect();
        const list=document.querySelector('.conversation-list').getBoundingClientRect();
        const input=document.querySelector('#conversation-search').getBoundingClientRect();
        const results=[...document.querySelectorAll('.conversation-item,#search-empty')].filter(node=>
          !node.closest('[hidden]')&&node.getBoundingClientRect().bottom>list.top&&node.getBoundingClientRect().top<list.bottom);
        return results.length&&spot.top<=input.top&&spot.left<=list.left&&spot.right>=list.right&&
          results.every(node=>Math.min(node.getBoundingClientRect().bottom,list.bottom)<=spot.bottom+1);
      });
      assert.equal(await page.locator('.conversation-list').evaluate(node=>!!node.closest('[inert]')),false);
      assert.equal(await page.locator('.chat-main').evaluate(node=>!!node.closest('[inert]')),true);
      const hole=await page.locator('#walkthrough-spotlight').boundingBox();
      assert.ok(hole.width<320,'search hole must stay within the sidebar');
      const shadow=await page.locator('#walkthrough-spotlight').evaluate(node=>getComputedStyle(node).boxShadow);
      assert.ok(shadow.includes('0.65'),'outside dimming remains active');
    }
    for(const viewport of [{width:1366,height:768},{width:390,height:844}]) {
      await scenario('search spotlight includes async previews and empty feedback at '+viewport.width,async(page)=>{
        await manual(page);
        if(!await page.locator('[data-conversation-id="100"]').count()) {
          const csrf=await page.locator('[name=csrf_token]').first().inputValue();
          await page.request.post(base+'/__test__/long-sidebar',{form:{csrf_token:csrf}});
          await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
        }
        await nextTo(page,3);
        const requests=watchMutations(page),url=page.url();let reads=0;
        await page.route(base+'/search-messages?*',async route=>{
          reads++;await new Promise(resolve=>setTimeout(resolve,120));
          const q=new URL(route.request().url()).searchParams.get('q');
          const ids=q==='needle'?Array.from({length:20},(_,i)=>100+i):[];
          await route.fulfill({json:{conversation_ids:ids,matches:ids.map(id=>({conversation_id:id,message_id:id,
            role:'user',preview:'A needle matching preview for the guided search'}))}});
        });
        await page.locator('#conversation-search').fill('needle');
        await page.locator('.search-match-preview:not([hidden])').first().waitFor();
        await searchHighlight(page);
        const list=page.locator('.conversation-list');await list.evaluate(node=>{node.scrollTop=0;});
        await page.evaluate(()=>new Promise(requestAnimationFrame));
        const preview=page.locator('.search-match-preview:not([hidden])').first();
        assert.equal(await preview.getAttribute('tabindex'),'-1');
        const p=await preview.boundingBox(),area=await list.boundingBox();
        await page.mouse.click(p.x+20,Math.min(p.y+8,area.y+area.height-4));
        await preview.evaluate(node=>node.click());
        await page.locator('.conversation-row > a').first().evaluate(node=>node.click());
        assert.equal(page.url(),url);assert.deepEqual(requests,[]);
        await page.mouse.move(area.x+30,area.y+25);await page.mouse.wheel(0,160);
        await page.waitForFunction(()=>document.querySelector('.conversation-list').scrollTop>0);
        await searchHighlight(page);
        if(process.env.TOUR_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,'search-'+viewport.width+'.png')});
        await page.locator('#conversation-search').fill('zero matches');
        await page.waitForFunction(()=>document.querySelector('#search-empty').textContent.includes('No matching'));
        await searchHighlight(page);assert.ok(reads>=2);
        const original=await page.evaluate(()=>sessionStorage.getItem('ai-playground-search-1')||'');
        await action(page,'Next').click();assert.equal(await page.locator('#conversation-search').inputValue(),original);
        assert.equal(await list.evaluate(node=>node.classList.contains('tour-search-results')),false);
        await action(page,'Back').click();await page.locator('#conversation-search').fill('needle');
        await page.locator('.search-match-preview:not([hidden])').first().waitFor();await searchHighlight(page);
        await page.setViewportSize({width:320,height:300});await searchHighlight(page);
        if(process.env.TOUR_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,'search-short-'+viewport.width+'.png')});
        await action(page,'Skip').click();await action(page,'Cancel').click();await searchHighlight(page);
        await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
        assert.equal(await page.locator('#conversation-search').inputValue(),original);
        assert.equal(await list.evaluate(node=>node.classList.contains('tour-search-results')),false);
        assert.equal(page.url(),url);assert.deepEqual(requests,[]);
      },{viewport,reducedMotion:'reduce'});
    }
    for(const theme of ['tarvx','light']) {
      await scenario(theme+' native model options retain contrast in ordinary chat and tour',async(page)=>{
        await login(page);await control(page);await page.reload();
        await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
        const model=page.locator('#model-selector'),fallback=page.locator('#fallback-mode');
        const fallbackStyle=await fallback.evaluate(node=>({color:getComputedStyle(node).color,background:getComputedStyle(node).backgroundColor}));
        const catalog=await model.locator('option').evaluateAll(nodes=>nodes.map(node=>({value:node.value,text:node.textContent})));
        async function contrast() {
          const styles=await model.evaluate(node=>({scheme:getComputedStyle(node).colorScheme,
            color:getComputedStyle(node).color,background:getComputedStyle(node.closest(".model-selector-group")).backgroundColor,
            options:[...node.options].map(option=>({color:getComputedStyle(option).color,background:getComputedStyle(option).backgroundColor}))}));
          assert.equal(styles.scheme,theme==='light'?'light':'dark');
          function luminance(rgb) {return rgb.match(/\d+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);}
          for(const option of styles.options) {
            assert.equal(option.color,styles.color);assert.equal(option.background,styles.background);
            const values=[luminance(option.color),luminance(option.background)].sort((a,b)=>b-a);
            assert.ok((values[0]+.05)/(values[1]+.05)>=4.5,'option contrast below 4.5:1');
          }
        }
        await contrast();await model.click();
        if(process.env.TOUR_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,'model-normal-'+theme+'.png')});
        await page.keyboard.press('Escape');
        const initial=await model.inputValue();const chosen=catalog.find(option=>option.value!==initial);
        await model.selectOption(chosen.value);
        assert.equal(await page.locator('#model-status').textContent(),'Model set for new chat.');
        await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
        await page.locator('#guided-tour-launcher').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
        await nextTo(page,5);const requests=watchMutations(page);await contrast();await model.click();
        if(process.env.TOUR_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,'model-tour-'+theme+'.png')});
        // Escape in the tour opens the unchanged Skip confirmation.
        await page.keyboard.press('Escape');
        if(await dialog(page).getAttribute('data-mode')==='confirm') await action(page,'Cancel').click();
        await model.selectOption(initial);await action(page,'Next').click();
        assert.equal(await model.inputValue(),chosen.value);
        await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
        assert.deepEqual(requests,[]);await model.selectOption(initial);
        assert.equal(await page.locator('#model-status').textContent(),'Model set for new chat.');
        await page.locator('#prompt-input').fill('Normal send remains available');assert.equal(await page.locator('#send-button').isEnabled(),true);
        assert.deepEqual(await model.locator('option').evaluateAll(nodes=>nodes.map(node=>({value:node.value,text:node.textContent}))),catalog);
        assert.deepEqual(await fallback.evaluate(node=>({color:getComputedStyle(node).color,background:getComputedStyle(node).backgroundColor})),fallbackStyle);
      });
    }

    await scenario('combined Profile personalization and tour relaunch preserve independent state and greeting drafts',async(page)=>{
      await login(page);await control(page);await page.reload();
      const csrf=await page.locator('[name=csrf_token]').first().inputValue();
      for(const data of [{action:'greetings',greetings:['Combined hello']},{action:'tone',tone:'friendly'}]) {
        const response=await page.request.post(base+'/dashboard/personalization',{headers:{'X-CSRF-Token':csrf},data});
        assert.equal(response.status(),200);
      }
      await page.goto(base+'/dashboard?tab=profile');
      assert.equal(await page.locator('#profile-personalization').count(),1);
      assert.equal(await page.locator('#profile-guided-tour').count(),1);
      await page.locator('#response-tone').selectOption('concise');
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='Saved');
      assert.equal((await state(page)).status,null);
      await page.locator('#profile-guided-tour a').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      const config=await page.locator('#chat-page-config').evaluate(node=>JSON.parse(node.textContent));
      assert.deepEqual(config.welcomeMessages,['Combined hello']);assert.equal(config.tour.ready,true);
      assert.equal(await page.locator('#welcome-heading').textContent(),'Combined hello');
      const model=await page.locator('#model-selector').inputValue(),requests=watchMutations(page);
      await nextTo(page,4);await page.locator('#prompt-input').fill('Combined tour draft');
      await nextTo(page,7);await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#prompt-input').inputValue(),'Combined tour draft');
      assert.equal(await page.locator('#welcome-heading').textContent(),'Combined hello');
      assert.equal(await page.locator('#model-selector').inputValue(),model);assert.deepEqual(requests,[]);
      assert.equal((await state(page)).status,null);
      await page.goto(base+'/dashboard?tab=profile');assert.equal(await page.locator('#response-tone').inputValue(),'concise');
      await page.locator('#greeting-editor').fill('Second combined welcome');await page.locator('#greeting-apply').click();
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='Saved');
      assert.equal((await state(page)).status,null);
      await page.locator('#profile-guided-tour a').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await action(page,'Skip').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#prompt-input').inputValue(),'Combined tour draft');
      assert.equal((await state(page)).status,null);
    });
    for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum']) {
      await scenario(theme+' mobile spotlight, keyboard focus, short viewport and sidebar cleanup',async(page)=>{
        await login(page);await control(page);
        const csrf=await page.locator('[name=csrf_token]').first().inputValue();
        await page.request.post(base+'/dashboard/profile',{form:{csrf_token:csrf,action:'appearance',appearance:theme}});
        await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
        for(let i=0;i<7;i++) {
          const box=await page.locator('#walkthrough-card').boundingBox();
          assert.ok(box.x>=0&&box.x+box.width<=320&&box.y>=0&&box.y+box.height<=300,'card clipped');
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
          assert.equal(await page.locator('#walkthrough-spotlight').isVisible(),true);
          await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#walkthrough-dialog')||document.activeElement.matches('.conversation-list,.new-chat,#conversation-search,#prompt-input,#send-button,#model-selector,#fallback-settings-toggle,#fallback-settings select,#account-trigger')),true);
          if(i<6)await action(page,'Next').click();
        }
        await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
        assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-open')),false);
        assert.equal(await page.locator('#conversation-sidebar').evaluate(node=>node.inert),true);
        assert.equal(await page.locator('#sidebar-backdrop').isVisible(),false);
      },{viewport:{width:320,height:300},reducedMotion:'reduce',hasTouch:true});
    }
    console.log(JSON.stringify({passed,failed,skipped:0}));return failed?1:0;
  } finally {clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
