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
    ['-u',path.join(__dirname,'server.py'),'--walkthrough'],{stdio:['ignore','pipe','pipe']});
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
      } catch(e) {failed++;console.error('FAIL '+name+': '+e.message);}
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
    await scenario('Escape opens confirmation, Escape cancels it, backdrop never silently abandons',async(page)=>{
      await invite(page);await page.keyboard.press('Escape');
      assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      await page.keyboard.press('Escape');assert.equal(await dialog(page).getAttribute('data-mode'),'invite');
      await dialog(page).click({position:{x:2,y:2}});assert.equal(await dialog(page).getAttribute('data-mode'),'confirm');
      await action(page,'Cancel').click();await action(page,'Start Tour').click();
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
    await scenario('missing schema and failed status writes remain truthful and leave chat usable',async(page)=>{
      await login(page);await control(page,{schema:'missing'});await page.goto(base+'/?tour=1');
      await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.ok((await page.locator('#walkthrough-error').textContent()).includes('migration'));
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
    await scenario('expired session never claims persistence and notifications can be dismissed',async(page)=>{
      await login(page);await control(page);await page.reload();
      await page.route(base+'/walkthrough',route=>route.request().method()==='POST'
        ?route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'Please log in again.'})})
        :route.continue());
      await page.goto(base+'/?tour=1');await page.locator('#walkthrough-progress').filter({hasText:'Step 1'}).waitFor();
      assert.ok((await page.locator('#walkthrough-error').textContent()).includes('session expired'));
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
          await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('#walkthrough-dialog')),true);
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
