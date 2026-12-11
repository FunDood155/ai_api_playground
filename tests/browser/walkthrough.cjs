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
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization',...(process.env.TOUR_ASSISTANT==='1'?['--assistant','--workspaces']:[])],{stdio:['ignore','pipe','pipe']});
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
      if(process.env.TOUR_ASSISTANT==='1' && !name.startsWith('assistant portfolio ')) return;
      if(process.env.TOUR_ASSISTANT!=='1' && name.startsWith('assistant portfolio ')) return;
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
    async function finish(page, count=9) {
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
      assert.match(await page.locator('#walkthrough-text').textContent(),/Discover smarter prompting/);
      assert.equal((await state(page)).status,'pending');
      await action(page,'Skip for now').click();await action(page,'Cancel').click();
      assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Skip for now').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});assert.equal((await state(page)).status,'skipped');
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
      assert.equal(await page.locator('.conversation-row').count(),0);
      await page.goto(base+'/?tour=1');
      await action(page,'Next').click();await action(page,'Next').click();
      await page.locator('#walkthrough-tools #tools-sidebar').waitFor();
      assert.equal(await page.locator('#walkthrough-tools #tools-sidebar > details > summary:visible').count(),5);
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'skipped');
    });
    await scenario('historical zero-chat accounts never auto-invite and manual tours keep exemption',async(page)=>{
      await login(page);await control(page);await page.reload();
      assert.equal(await dialog(page).isVisible(),false);
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await finish(page);assert.equal((await state(page)).status,null);
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('Start consumes automatic invitation, middle Skip Cancel preserves the step, Done persists',async(page)=>{
      await invite(page);await action(page,'Explore TARVX').click();
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 9'}).waitFor();
      assert.equal((await state(page)).status,'started');
      await action(page,'Next').click();await action(page,'Next').click();
      await action(page,'Skip tour').click();await action(page,'Cancel').click();
      assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 3 of 9');
      await action(page,'Back').click();assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 2 of 9');
      for(let i=2;i<9;i++)await action(page,'Next').click();
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'completed');
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('outside clicks are ignored and Escape opens or cancels confirmation',async(page)=>{
      await invite(page);await page.keyboard.press('Escape');
      assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      await page.keyboard.press('Escape');assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await dialog(page).click({position:{x:2,y:2}});assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Explore TARVX').click();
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
          await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 9'}).waitFor();
          assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['showModal'],'manual launch must never open a modal invitation');
          assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false,'invite mode must never be rendered');
          assert.equal(await page.locator('#walkthrough-title').textContent(),'Your AI, Your Rules');
          assert.equal(await page.locator('#help-about-dialog').isVisible(),false);
          assert.equal(await page.locator('#prompt-input').inputValue(),'Saved manual tour draft');
          if(source==='help') await finish(page);
          else {await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});}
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
      assert.equal(await page.locator('#walkthrough-title').textContent(),'Make AI work your way.');
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['showModal']);
      assert.equal((await state(page)).status,'pending');
      await action(page,'Skip for now').click();await action(page,'Cancel').click();
      assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      assert.equal((await state(page)).status,'pending');
      await action(page,'Explore TARVX').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal((await state(page)).status,'started');
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal((await state(page)).status,'skipped');
    });
    await scenario('missing schema and failed status writes remain truthful and leave chat usable',async(page,context)=>{
      await trackTourDisplays(context);await login(page);await control(page,{schema:'missing'});await page.goto(base+'/?tour=1');
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await page.locator('#walkthrough-error').filter({hasText:'first_time_walkthrough.sql'}).waitFor();
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['showModal']);
      assert.equal(await page.evaluate(()=>window.tourModes.includes('invite')),false);
      await finish(page);assert.equal(await page.locator('#walkthrough-feedback').isVisible(),true);
      await control(page,{status:'pending',fail:'1'});await page.reload();await dialog(page).waitFor();
      await action(page,'Skip for now').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});assert.equal((await state(page)).status,'pending');
      assert.ok((await page.locator('#walkthrough-feedback').textContent()).includes('could not be confirmed'));
      await page.locator('#prompt-input').fill('Chat still works');assert.equal(await page.locator('#send-button').isEnabled(),true);
      await control(page);
    });
    await scenario('two tabs and reload cannot reset started/skipped lifecycle',async(page,context)=>{
      await invite(page);const second=await context.newPage();await second.goto(base+'/');await dialog(second).waitFor();
      await action(page,'Explore TARVX').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await second.reload();assert.equal(await dialog(second).isVisible(),false);
      await page.reload();assert.equal(await dialog(page).isVisible(),false);
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      await second.reload();assert.equal(await dialog(second).isVisible(),false);assert.equal((await state(second)).status,'skipped');
    });
    await scenario('progress and navigation follow a tenth test-only step without engine changes',async(page,context)=>{
      await context.route('**/static/walkthrough_steps.js',route=>route.fulfill({contentType:'text/javascript',body:
        fs.readFileSync(path.join(__dirname,'../../static/walkthrough_steps.js'),'utf8')+"\nwindow.tarvxTourSteps.push({title:'Extra test step',text:'A test-only card.',target:'#prompt-input'});"}));
      await manual(page);assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 1 of 10');
      for(let i=1;i<10;i++)await action(page,'Next').click();
      assert.equal(await page.locator('#walkthrough-title').textContent(),'Extra test step');
      await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('absent target and viewport resize do not freeze navigation',async(page)=>{
      await manual(page);
      await page.locator('.prompt-assistance').evaluate(node=>{node.hidden=true;});
      await action(page,'Next').click();
      assert.equal(await page.locator('#walkthrough-spotlight').isVisible(),false);
      assert.equal(await page.locator('#walkthrough-preview').isVisible(),true);
      await page.setViewportSize({width:320,height:300});await action(page,'Next').click();
      await action(page,'Skip tour').click();await action(page,'Cancel').click();
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('new invitation defers to drafts and uncertain recovery',async(page)=>{
      await login(page);await control(page,{status:'pending'});
      await page.locator('#prompt-input').fill('Existing draft');await page.reload();
      assert.equal(await dialog(page).isVisible(),false);assert.equal(await page.locator('#prompt-input').inputValue(),'Existing draft');
      await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:new',JSON.stringify({id:'',text:'Unknown draft',submitted:'Unknown draft',unknown:true,refreshToken:''})));
      await page.reload();await page.locator('.recovery-notice').waitFor();assert.equal(await dialog(page).isVisible(),false);
    });
    await scenario('tour requires no chat mutations and leaves a collapsed desktop sidebar unchanged',async(page)=>{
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
      await action(page,'Explore TARVX').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.equal(await page.locator('body').evaluate(node=>node.classList.contains('sidebar-collapsed')),true);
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
      assert.deepEqual(await page.evaluate(()=>window.tourDisplays),['showModal']);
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
      assert.equal(await page.locator('#conversation-id').inputValue(),'1');
      await nextTo(page,6);
      assert.equal(await page.locator('.ai-message-actions.walkthrough-response-anchor').count(),1);
      await nextTo(page,9);await action(page,'Done').click();
      await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('.walkthrough-response-anchor').count(),0);
      assert.equal(page.url(),base+'/?conversation_id=1');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Saved-chat draft');
    });
    await scenario('navigation and browser Back release an unfinished modal without replaying invitation',async(page)=>{
      await invite(page);await action(page,'Explore TARVX').click();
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
        if(url.pathname==='/models/availability' && url.searchParams.get('quota_only')!=='1') requests.push(url.pathname);
      });
      return requests;
    }
    await scenario('only explicit Skip or Escape opens confirmation; outside clicks are ignored in every mode',async(page)=>{
      await invite(page);
      await page.mouse.click(2,2);assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await action(page,'Explore TARVX').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await page.mouse.click(1200,600);assert.equal(await dialog(page).getAttribute('data-mode'),'step');
      await action(page,'Skip tour').click();await page.mouse.click(2,2);
      assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      assert.equal((await state(page)).status,'started');
      await action(page,'Cancel').click();assert.equal(await page.locator('#walkthrough-progress').textContent(),'Step 1 of 9');
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
    });
    const titles = [
      'Your AI, Your Rules', 'Turn Ideas Into Better Prompts', 'Let TARVX Handle Repetition',
      'Give Conversations Memory', 'Work With Your Files', 'Stay in Control of Responses',
      'Navigate Without Losing Context', 'Speak, Listen, Continue', 'Make TARVX Yours'
    ];
    async function screenshot(page, name) {
      if(process.env.TOUR_SCREENSHOT_DIR)
        await page.screenshot({path:path.join(process.env.TOUR_SCREENSHOT_DIR,name+'.png')});
    }
    async function geometry(page) {
      const bounds=await dialog(page).evaluate(node=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect().toJSON();
        return {card:rect('walkthrough-card'),nav:rect('walkthrough-actions'),
          spotlight:document.getElementById('walkthrough-spotlight').hidden?null:rect('walkthrough-spotlight'),
          modal:node.matches(':modal'),w:innerWidth,h:innerHeight};
      });
      const {card,nav,spotlight,modal,w,h}=bounds;
      assert(modal);
      assert(card.left>=0 && card.right<=w+1 && card.top>=0 && card.bottom<=h+1);
      assert(nav.bottom<=card.bottom && nav.height>=40);
      if(spotlight)assert(card.right<=spotlight.left || card.left>=spotlight.right ||
        card.bottom<=spotlight.top || card.top>=spotlight.bottom);
      return spotlight;
    }
    for(const [width,height] of [[1366,768],[390,720],[320,280],[384,260]]) {
      await scenario('nine stages, read-only controls and exit protections at '+width+'×'+height,async(page)=>{
        await invite(page);
        const requests=watchMutations(page), startURL=page.url();
        const tourActions=[];
        page.on('request',request=>{
          if(request.method()==='POST'&&request.url()===base+'/walkthrough')tourActions.push(request.postDataJSON().action);
        });
        await screenshot(page,'invite-'+width);
        await page.keyboard.press('Escape');await screenshot(page,'skip-'+width);
        assert(await action(page,'Cancel').evaluate(n=>n===document.activeElement));
        await page.keyboard.press('Escape');
        const snapshot=()=>page.evaluate(()=>{
          const get=id=>document.getElementById(id);
          return [get('prompt-input').value,get('model-selector').value,get('conversation-search').value,
            get('account-menu').hidden, get('tools-sidebar').hidden, get('workspace-dialog').hidden,
            get('fallback-settings').open, document.body.className,document.querySelector('.conversation-list').scrollTop];
        });
        const expected=await snapshot();
        await action(page,'Explore TARVX').click();
        await page.locator("#walkthrough-dialog[data-mode=step]").waitFor();
        for(const [index,title] of titles.entries()){
          assert.equal(await page.locator('#walkthrough-title').textContent(),title);
          assert.equal(await page.locator('#walkthrough-counter').textContent(),String(index+1).padStart(2,'0')+' / 09');
          assert.equal(await page.locator('#walkthrough-meter [data-reached=true]').count(),index+1);
          const spotlight=await geometry(page);
          if(index===2){
            assert(await page.locator('#walkthrough-tools #tools-sidebar').isVisible());
            assert.equal(await page.locator('#tools-sidebar > details > summary:visible').count(),5);
            const toolsBox=await page.locator('#tools-sidebar').boundingBox(), cardBox=await page.locator('#walkthrough-card').boundingBox();
            assert(cardBox.x+cardBox.width<=toolsBox.x||cardBox.y+cardBox.height<=toolsBox.y+1);
          }
          if(index===5)assert.equal(spotlight,null);
          assert(await dialog(page).getByText('Preview — no changes saved',{exact:true}).count());
          await screenshot(page,'stage-'+(index+1)+'-'+width);
          await page.mouse.click(2,2);
          await page.keyboard.press('Escape');
          assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
          await page.mouse.click(2,2);
          assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
          await action(page,'Cancel').click();
          assert.equal(await page.locator('#walkthrough-title').textContent(),title);
          if(index<8)await action(page,'Next').click();
        }
        for(let index=8;index>0;index--){
          await action(page,'Back').click();
          assert.equal(await page.locator('#walkthrough-title').textContent(),titles[index-1]);
        }
        await page.evaluate(()=>{
          for(const node of document.querySelectorAll('#send-button, .new-chat, #improve-prompt, #tools-toggle, #voice-start, #account-trigger, #sidebar-project-new, #account-menu a'))node.click();
          document.querySelector('#prompt-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
          document.querySelector('#model-selector').dispatchEvent(new Event('change',{bubbles:true}));
        });
        await page.keyboard.press('Alt+n');
        for(let i=0;i<8;i++)await action(page,'Next').click();
        await action(page,'Done').click();
        await dialog(page).waitFor({state:'hidden'});
        const after=await snapshot();
        assert.deepEqual(after,expected);assert.deepEqual(requests,[]);assert.equal(page.url(),startURL);
        assert.deepEqual(tourActions,['start','complete']);
        assert.equal((await state(page)).status,'completed');
      },{viewport:{width,height},reducedMotion:'reduce'});
    }
    await scenario('all nine interactive features and the five real Tools headings make no business requests',async(page)=>{
      await invite(page);
      const calls=[];
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===base&&url.pathname==='/walkthrough')return route.continue();
        calls.push(url.pathname);
        return route.abort();
      });
      const guarded=await page.evaluate(()=>{
        window.previewMediaCalls=0;
        if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{
          window.previewMediaCalls++;
          return Promise.reject(new Error('Tour microphone request'));
        };
        HTMLMediaElement.prototype.play=()=>{window.previewMediaCalls++; return Promise.resolve();};
        HTMLInputElement.prototype.showPicker=()=>{window.previewMediaCalls++;};
        return [document.documentElement.dataset.theme,document.getElementById('model-selector').value];
      });
      const select=(name,value)=>dialog(page).getByLabel(name,{exact:true}).selectOption({label:value});
      const click=name=>action(page,name).click();
      const result=async text=>dialog(page).getByRole('status').filter({hasText:text}).first().waitFor();
      const tool=async name=>{
        const heading=page.locator('#walkthrough-tools #tools-sidebar > details > summary').filter({hasText:name});
        await heading.click();await heading.evaluate(node=>{if(!node.parentElement.open)throw Error('Drawer section failed to expand');});
      };
      await click('Explore TARVX');
      await select('Sample routing mode','Custom');await click('Swap sample backups');
      await result(/Gemini model → OpenRouter model → GroqCloud model/);
      await select('Sample routing mode','Off');await result(/^Gemini model$/);
      await click('Show read-only model controls');
      assert(await page.locator('#fallback-save').evaluate(node=>!!node.closest('[inert]')));
      await page.evaluate(()=>{
        for(const id of ['fallback-save','model-availability-check','global-routing-reload']){
          const control=document.getElementById(id);
          control.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
        }
        document.getElementById('fallback-primary').dispatchEvent(new Event('change',{bubbles:true,cancelable:true}));
      });
      await click('Next');
      await select('Sample suggestion','Add an example');await click('Preview improvement');await result(/Add an example/);
      await click('Undo preview');await result(/^Explain rain\.$/);
      await click('Next');
      await screenshot(page,'tools-models');
      await tool('Quick Prompts');await click('Summarize');await result(/three bullets/);await screenshot(page,'tools-quick');
      await tool('Auto Repeat');await select('Sample repetitions','3');await click('Simulate next repetition');await result(/1 \/ 3/);await screenshot(page,'tools-repeat');
      await tool('Export Conversation');await select('Sample format','Markdown');await select('Sample content','Selected');await result(/Markdown preview · One selected exchange/);
      await screenshot(page,'tools-export');
      const keyboard=page.locator('#keyboard-shortcuts-guide > summary');
      await keyboard.focus();await page.keyboard.press('Enter');await page.locator('#walkthrough-tools .keyboard-shortcuts-list').first().waitFor();await screenshot(page,'tools-shortcuts');
      await page.keyboard.press('Alt+n');
      await page.evaluate(()=>{
        const forged=document.createElement('button');
        forged.dataset.tourAllowed='true';
        forged.onclick=()=>{window.previewMediaCalls++;};
        document.getElementById('walkthrough-card').append(forged);
        forged.click();forged.remove();
        for(const id of ['quick-prompt-add','auto-repeat-start','voice-start','workspace-launch','settings-launcher','improve-prompt','send-button']){
          document.getElementById(id)?.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
        }
        document.querySelector('.new-chat').click();
        document.querySelector('form[action="/logout"]').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        document.getElementById('prompt-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        if(document.getElementById('prompt-input').dispatchEvent(new Event('drop',{bubbles:true,cancelable:true})))throw Error('Drop was not blocked');
      });
      await click('Next');assert(await page.locator('#tools-sidebar').isHidden());
      await select('Sample memory scope','Project Memory');await click('Open sample project: Study notes');await result(/Study notes → Week 1/);
      await click('Next');
      await select('Sample Dropbox','Project Dropbox');await click('Select project-outline.txt');await click('Review sample consent');await result(/one send only/);
      await click('Next');
      await click('Switch sample version');await result(/Version 2/);await click('Preview regeneration');await result(/Version 3/);
      await click('Preview edit');await result(/edited prompt/);await click('Preview Copy');await result(/Would copy sample/);
      await click('Preview deletion');await page.keyboard.press('Escape');
      assert.equal(await dialog(page).getAttribute('data-mode'),'step');
      assert(await action(page,'Cancel sample deletion').isHidden());
      await click('Preview deletion');await click('Cancel sample deletion');
      await click('Preview deletion');await click('Delete sample exchange');await result(/Sample exchange removed/);
      await click('Next');
      await dialog(page).getByLabel('Search sample conversations').fill('exam');await click('Study plan · exam practice');
      await dialog(page).locator('mark').waitFor();await page.locator('#walkthrough-tools .keyboard-shortcuts-list').first().waitFor();
      await click('Next');
      await click('Simulate record');await click('Pause sample recording');await click('Resume sample recording');
      await click('Stop sample recording');await result(/Editable transcript/);
      await dialog(page).getByLabel('Sample transcript').fill('An edited sample transcript');
      await click('Simulate Read Aloud');await click('Pause sample playback');await click('Resume sample playback');await click('Stop sample playback');
      await click('Next');
      for(const theme of ['Graphite','Porcelain','Midnight Dark','Espresso','Forest','Plum'])
        await select('Sample theme',theme);
      await select('Sample tone','Concise');await result(/Concise/);
      await click('Edit sample greeting');await dialog(page).getByLabel('Edit sample greeting',{exact:true}).fill('Sample edit');
      await click('Cancel sample greeting edit');await result(/Welcome back/);
      await click('Back');await click('Next');
      assert.equal(await dialog(page).getByLabel('Sample tone').inputValue(),'Balanced');
      await click('Done');await dialog(page).waitFor({state:'hidden'});
      assert.deepEqual(calls,[]);
      assert.equal(await page.evaluate(()=>window.previewMediaCalls),0);
      assert.deepEqual(await page.evaluate(()=>[document.documentElement.dataset.theme,document.getElementById('model-selector').value]),guarded);
    });
    await scenario('busy Tools drawer falls back to isolated interactive controls',async(page)=>{
      await invite(page);
      await page.evaluate(()=>{window.tarvxTools.canPreview=()=>false;});
      await action(page,'Explore TARVX').click();
      await dialog(page).getByLabel('Sample routing mode').selectOption({label:'Custom'});
      await action(page,'Next').click();await action(page,'Next').click();
      assert(await page.locator('#tools-sidebar').isHidden());
      await action(page,'Quick Prompts').click();
      await action(page,'Compare').click();
      await dialog(page).getByRole('status').filter({hasText:'Compare the two approaches'}).waitFor();
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();
      await dialog(page).waitFor({state:'hidden'});
    });
    await scenario('automatic tour defers to the open Tools modal and leaves the active tab intact',async page=>{
      await login(page);await control(page,{status:'pending'});
      let release;
      const held=new Promise(resolve=>{release=resolve;});
      await page.route(base+'/walkthrough',async route=>{
        if(route.request().method()==='GET')await held;
        return route.continue();
      });
      await page.reload();
      await page.locator('#tools-toggle').click();
      const quick=page.getByRole('tab',{name:'Quick Prompts'});
      await quick.click();
      const response=page.waitForResponse(r=>r.url()===base+'/walkthrough'&&r.request().method()==='GET');
      release();await response;
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await dialog(page).isHidden(),true);
      assert.equal(await quick.getAttribute('aria-selected'),'true');
      assert.equal((await state(page)).status,'pending');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#tools-window').isHidden(),true);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'tools-toggle');
    });
    await scenario('a hidden tab exits the preview and keeps a typed draft intact',async(page)=>{
      await login(page);await control(page);await page.reload();
      await page.locator('#prompt-input').fill('Keep this draft');
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.locator('#guided-tour-launcher').click();
      await action(page,'Next').click();await action(page,'Next').click();
      await page.locator('#walkthrough-tools #tools-sidebar').waitFor();
      await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      });
      await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this draft');
      assert.equal(await page.evaluate(()=>window.tarvxTourActive),false);
      assert(await page.locator('#tools-sidebar').isHidden());
    });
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
      await page.locator('#response-tone-picker [role=combobox]').click();
      await page.getByRole('option',{name:/Concise/}).click();
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='Saved');
      assert.equal((await state(page)).status,null);
      await page.locator('#profile-guided-tour a').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      const config=await page.locator('#chat-page-config').evaluate(node=>JSON.parse(node.textContent));
      assert.deepEqual(config.welcomeMessages,['Combined hello']);assert.equal(config.tour.ready,true);
      assert.equal(await page.locator('#welcome-heading').textContent(),'Combined hello');
      const model=await page.locator('#model-selector').inputValue(),requests=watchMutations(page);
      const draft=await page.locator('#prompt-input').inputValue();
      await nextTo(page,9);await action(page,'Done').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#prompt-input').inputValue(),draft);
      assert.equal(await page.locator('#welcome-heading').textContent(),'Combined hello');
      assert.equal(await page.locator('#model-selector').inputValue(),model);assert.deepEqual(requests,[]);
      assert.equal((await state(page)).status,null);
      await page.goto(base+'/dashboard?tab=profile');assert.equal(await page.locator('#response-tone').inputValue(),'concise');
      await page.locator('#greeting-editor').fill('Second combined welcome');await page.locator('#greeting-apply').click();
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='Saved');
      assert.equal((await state(page)).status,null);
      await page.locator('#profile-guided-tour a').click();await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();await dialog(page).waitFor({state:'hidden'});
      assert.equal(await page.locator('#prompt-input').inputValue(),draft);
      assert.equal((await state(page)).status,null);
    });
    for(const [width,height] of [[1366,768],[390,720],[320,300]]) {
      await scenario('assistant portfolio tour and help at '+width+'×'+height,async(page)=>{
        await login(page);await control(page,{status:'pending'});await page.reload();
        await action(page,'Explore TARVX').click();
        await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 14'}).waitFor();
        const expected=[
          ['Plan Your Day','#sidebar-today'],
          ['Manage Tasks & Approvals','#sidebar-tasks'],
          ['Choose Assistant Permissions','#account-dashboard'],
          ['Remember What Matters','#workspace-launch'],
          ['Find Answers in Your Knowledge','#workspace-launch']
        ];
        const requests=watchMutations(page);
        const initialURL=page.url();
        await nextTo(page,10);
        for(let i=0;i<expected.length;i++){
          const [title,target]=expected[i];
          assert.equal(await page.locator('#walkthrough-title').textContent(),title);
          assert.equal(await page.locator(target).count(),1);
          assert(await page.locator(target).isVisible());
          await geometry(page);
          // Live anchors must remain non-interactive in the native modal.
          await page.evaluate(target=>document.querySelector(target).click(),target);
          assert.equal(page.url(),initialURL);
          await action(page,'Skip tour').click();await action(page,'Cancel').click();
          assert.equal(await page.locator('#walkthrough-title').textContent(),title);
          if(i<expected.length-1)await action(page,'Next').click();
        }
        await action(page,'Back').click();
        assert.equal(await page.locator('#walkthrough-title').textContent(),expected[3][0]);
        await action(page,'Next').click();await action(page,'Done').click();
        await dialog(page).waitFor({state:'hidden'});
        assert.equal((await state(page)).status,'completed');
        assert.deepEqual(requests,[]);
        if(await page.locator('#conversation-sidebar').evaluate(n=>n.inert))await page.locator('#sidebar-toggle').click();
        await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
        const help=page.locator('#help-about-dialog');await help.waitFor();
        for(const [label,example] of [
          ['Today, Tasks & Assistant','Show my tasks'],
          ['Assistant Settings & Approvals','Always request approval'],
          ['Personal & Project Memory','Remember that I prefer concise explanations'],
          ['Knowledge & Document Retrieval','Search my documents']
        ]){
          const topic=help.locator('.help-topic').filter({has:page.getByText(label,{exact:true})});
          await topic.locator('summary').click();
          assert((await topic.innerText()).includes(example));
          assert(await topic.evaluate(n=>n.open));
        }
        await help.getByRole('button',{name:'About',exact:true}).click();
        assert.match(await help.locator('#about-section').innerText(),/v2\.0\.0/);
        assert.match(await help.locator('#about-section').innerText(),/pgvector/);
        assert(await help.locator('.help-about-content').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
        await help.getByRole('button',{name:'Close'}).click();
        await page.goto(base+'/dashboard?tab=profile');
        assert.equal(await page.locator('#assistant-settings').count(),1);
        await page.locator('#profile-guided-tour a').click();
        await page.locator('#walkthrough-progress').filter({hasText:'Step 1 of 14'}).waitFor();
        await action(page,'Skip tour').click();await action(page,'Proceed with Skip').click();
        await dialog(page).waitFor({state:'hidden'});
        assert.equal((await state(page)).status,'completed');
      },{viewport:{width,height},reducedMotion:'reduce'});
    }
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await scenario(theme+' mobile spotlight, keyboard focus, short viewport and sidebar cleanup',async(page)=>{
        await login(page);await control(page);
        const csrf=await page.locator('[name=csrf_token]').first().inputValue();
        await page.request.post(base+'/dashboard/profile',{form:{csrf_token:csrf,action:'appearance',appearance:theme}});
        await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
        for(let i=0;i<9;i++) {
          const box=await page.locator('#walkthrough-card').boundingBox();
          assert.ok(box.x>=0&&box.x+box.width<=320&&box.y>=0&&box.y+box.height<=300,'card clipped');
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
          await geometry(page);
          if(i===2&&['graphite','porcelain'].includes(theme)){
            await screenshot(page,'tools-'+theme+'-320');
            const heading=page.locator('#tools-quick-section > summary');
            await heading.tap();
            await action(page,'Summarize').tap();
            assert.match(await page.locator('#tools-quick-section [role=status]').textContent(),/three bullets/);
          }
          await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#walkthrough-dialog')),true);
          if(i<8)await action(page,'Next').click();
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
