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
    ['-u',path.join(__dirname,'server.py'),'--personalization'],{stdio:['ignore','pipe','pipe']});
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
    const sessions = new Map();
    async function login(page, uid = 1) {
      if (sessions.has(uid)) {
        await page.context().addCookies(sessions.get(uid));
        await page.goto(base+'/');
        return;
      }
      await page.goto(base+'/login');
      await page.locator('[name=username]').fill('Account '+uid);
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      sessions.set(uid,await page.context().cookies());
    }
    async function save(page, data) {
      const token=await page.locator('[name=csrf_token]').first().inputValue();
      const response=await page.request.post(base+'/dashboard/personalization',{
        headers:{'X-CSRF-Token':token},data});
      assert.equal(response.status(),200,await response.text());
    }
    async function fresh(page) {await page.goto(base+'/new-chat');await page.waitForURL(base+'/');}
    const heading = page => page.locator('#welcome-heading').textContent();
    await scenario('default, one greeting and HTML-safe display survive refresh',async(page)=>{
      await login(page);
      await save(page,{action:'restore_greetings'});await fresh(page);
      assert.equal(await heading(page),'What can I help you with?');
      const text='<b>Hi 😀</b>';
      await save(page,{action:'greetings',greetings:[text]});await fresh(page);
      assert.equal(await heading(page),text);
      assert.equal(await page.locator('#welcome-heading b').count(),0);
      await page.reload();assert.equal(await heading(page),text);
      assert.equal(await page.locator('[data-starter-prompt]').count(),4);
    });
    await scenario('shuffle consumes each message once and never repeats at cycle boundary',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['One','Two','Three']});
      const seen=[];
      for(let i=0;i<9;i++) {await fresh(page);seen.push(await heading(page));}
      for(let i=0;i<9;i+=3) assert.equal(new Set(seen.slice(i,i+3)).size,3);
      for(let i=1;i<seen.length;i++) assert.notEqual(seen[i],seen[i-1]);
      const last=await heading(page);await page.reload();assert.equal(await heading(page),last);
    });
    await scenario('typing, draft return and intentional New Chat keep the existing draft greeting',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Alpha','Beta','Gamma']});await fresh(page);
      const selected=await heading(page);
      await page.locator('#prompt-input').fill('My unsent draft');
      await page.reload();assert.equal(await heading(page),selected);
      await page.goto(base+'/?conversation_id=1');
      await fresh(page);assert.equal(await heading(page),selected);
      assert.equal(await page.locator('#prompt-input').inputValue(),'My unsent draft');
      await page.locator('#prompt-input').fill('');await fresh(page);assert.notEqual(await heading(page),selected);
    });
    await scenario('unknown first-send recovery retains greeting and draft',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Recovery A','Recovery B']});await fresh(page);
      const selected=await heading(page);
      await page.route(base+'/',route=>route.request().method()==='POST'?route.abort('failed'):route.continue());
      await page.locator('#prompt-input').fill('Uncertain draft');await page.locator('#send-button').click();
      await page.locator('.recovery-notice').waitFor();
      await page.reload();await page.locator('.recovery-notice').waitFor();
      assert.equal(await heading(page),selected);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Uncertain draft');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
    });
    await scenario('removed greetings disappear and independent accounts use separate cycles',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Account One']});await fresh(page);
      await save(page,{action:'greetings',greetings:['Replacement']});await page.reload();
      assert.equal(await heading(page),'Replacement');
      // Authenticated account change in the same tab, keeping tab storage intact.
      const token=await page.locator('[name=csrf_token]').first().inputValue();
      await page.request.post(base+'/logout',{form:{csrf_token:token}});
      await login(page,2);await save(page,{action:'greetings',greetings:['Account Two']});await fresh(page);
      assert.equal(await heading(page),'Account Two');
      assert.equal(await page.locator('#prompt-input').inputValue(),'');
    });
    await scenario('Profile editing, closed local preview, explicit saves and independent restores',async(page)=>{
      await login(page);await save(page,{action:'restore_greetings'});await save(page,{action:'restore_tone'});
      await page.goto(base+'/dashboard?tab=profile');
      assert.equal(await page.locator('.personalization-preview').getAttribute('open'),null);
      let providerRequests=0;
      page.on('request',request=>{if(request.method()==='POST'&&!request.url().endsWith('/dashboard/personalization'))providerRequests++;});
      await page.locator('#greeting-editor').fill('A custom hello');
      await page.locator('#response-tone').selectOption('professional');
      await page.locator('.personalization-preview summary').click();
      assert.equal(await page.locator('#welcome-preview').textContent(),'A custom hello');
      assert.ok((await page.locator('#tone-preview').textContent()).includes('agreed interface'));
      await page.getByRole('button',{name:'Save tone',exact:true}).click();
      await page.locator('#tone-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      assert.equal(await page.locator('#greeting-editor').inputValue(),'A custom hello');
      await page.getByRole('button',{name:'Save welcome messages',exact:true}).click();
      await page.locator('#welcome-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      await page.reload();assert.equal(await page.locator('#greeting-list option').textContent(),'A custom hello');
      assert.equal(await page.locator('#response-tone').inputValue(),'professional');
      await page.locator('#tone-restore').click();await page.locator('#tone-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      assert.equal(await page.locator('#greeting-list option').textContent(),'A custom hello');
      await page.locator('#greeting-restore').click();await page.locator('[data-confirm-accept]').click();
      await page.locator('#welcome-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      assert.equal(await page.locator('#greeting-list option').count(),0);
      assert.equal(await page.locator('#response-tone').inputValue(),'balanced');
      assert.equal(providerRequests,0);
    });
    await scenario('keyboard editing and removal save the complete list with accurate counters',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['First','Second']});
      await page.goto(base+'/dashboard?tab=profile');
      await page.locator('#greeting-list').selectOption({index:0});
      await page.locator('#greeting-editor').fill('Edited first');
      assert.equal(await page.locator('#greeting-length').textContent(),'12 / 100 characters');
      await page.locator('#greeting-editor').press('Enter');
      await page.locator('#welcome-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      await page.reload();assert.deepEqual(await page.locator('#greeting-list option').allTextContents(),['Edited first','Second']);
      await page.locator('#greeting-list').selectOption({index:1});
      await page.locator('#greeting-remove').click();
      await page.getByRole('button',{name:'Save welcome messages',exact:true}).click();
      await page.locator('#welcome-feedback').filter({hasText:'Saved successfully.'}).waitFor();
      await page.reload();assert.deepEqual(await page.locator('#greeting-list option').allTextContents(),['Edited first']);
      assert.equal(await page.locator('#greeting-count').textContent(),'(1 / 30)');
    });
    await scenario('save errors retain unsaved text and duplicate list is rejected',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Keep me']});await page.goto(base+'/dashboard?tab=profile');
      await page.locator('#greeting-editor').fill('Keep me');await page.locator('#greeting-apply').click();
      assert.ok((await page.locator('#welcome-feedback').textContent()).includes('duplicate'));
      await page.locator('#greeting-editor').fill('Retain this draft');
      await page.route(base+'/dashboard/personalization',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Save could not be confirmed.'})}));
      await page.getByRole('button',{name:'Save welcome messages',exact:true}).click();
      await page.locator('#welcome-feedback').filter({hasText:'could not be confirmed'}).waitFor();
      assert.equal(await page.locator('#greeting-editor').inputValue(),'Retain this draft');
      assert.equal(await page.getByRole('button',{name:'Save welcome messages',exact:true}).isEnabled(),true);
    });
    await scenario('storage denied degrades safely with one saved greeting',async(page)=>{
      await page.addInitScript(()=>{Storage.prototype.getItem=()=>{throw Error('storage disabled');};Storage.prototype.setItem=()=>{throw Error('storage disabled');};});
      await login(page);await save(page,{action:'greetings',greetings:['Valid fallback','Other']});await fresh(page);
      assert.equal(await heading(page),'Valid fallback');await page.reload();assert.equal(await heading(page),'Valid fallback');
      await page.locator('#prompt-input').fill('Storage-safe draft');
      assert.equal(await page.locator('#send-button').isEnabled(),true);
    });
    for(const theme of ['dark','light','espresso','aqua','forest','plum','tarvx']) {
      await scenario(theme+' mobile Profile and 100-character welcome fit without overflow',async(page)=>{
        await login(page);const token=await page.locator('[name=csrf_token]').first().inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:token}})).status(),200);
        await save(page,{action:'greetings',greetings:['W'.repeat(100)]});
        await page.goto(base+'/dashboard?tab=profile');
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        await page.locator('.personalization-preview summary').click();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Profile overflows');
        await fresh(page);assert.equal(await heading(page),'W'.repeat(100));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Chat overflows');
        await page.locator('#send-button').scrollIntoViewIfNeeded();
        const box=await page.locator('#send-button').boundingBox();assert.ok(box.y>=0&&box.y+box.height<=844);
      },{viewport:{width:320,height:844}});
    }
    console.log(JSON.stringify({passed,failed,skipped:0}));return failed?1:0;
  } finally {clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
