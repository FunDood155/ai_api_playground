/* Focused sidebar UI checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py')],{stdio:['ignore','pipe','pipe']});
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
    async function open(page,context) {
      if(cookies)await context.addCookies(cookies);
      else {
        await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');
        await page.locator('[name=password]').fill('offline-browser-only');
        await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await context.cookies();
      }
      await page.goto(base+'/new-chat');await page.waitForURL(base+'/');
    }
    const longTitle='Synthetic conversation with a long readable title that must remain available in its full keyboard tooltip';
    async function noOverflow(page) {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal page overflow');
    }
    for(const theme of ['dark','light','espresso','aqua','forest','plum']) {
      await scenario(theme+' desktop sidebar readability, icons, focus and menu',async(page,context)=>{
        await open(page,context);
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:csrf}})).status(),200);
        await page.goto(base+'/?conversation_id=1');
        const sidebar=page.locator('#conversation-sidebar'),link=page.locator('.conversation-row > a').first();
        assert.equal((await sidebar.boundingBox()).width,280);
        assert.equal(await link.evaluate(e=>getComputedStyle(e).fontSize),'13px');
        assert.equal(await link.getAttribute('aria-current'),'page');
        await link.evaluate((e,text)=>{e.textContent=text;},longTitle);
        assert.equal(await link.evaluate(e=>getComputedStyle(e).whiteSpace),'nowrap');
        assert.equal(await link.evaluate(e=>getComputedStyle(e).textOverflow),'ellipsis');
        assert.ok(await link.evaluate(e=>e.scrollWidth>e.clientWidth));
        await link.focus();await page.waitForSelector('.conversation-title-tooltip:not([hidden])');
        assert.equal((await page.locator('.conversation-title-tooltip > div').textContent()).trim(),longTitle);
        await link.hover();assert.equal(await page.locator('.conversation-title-tooltip').isVisible(),true);
        for(const selector of ['.new-chat','.rename-button','.delete-button']) {
          const control=page.locator(selector).first();
          assert.equal(await control.locator('svg').getAttribute('stroke'),'currentColor');
          assert.equal(await control.locator('svg').getAttribute('aria-hidden'),'true');
          await control.focus();assert.ok((await control.boundingBox()).height>=32);
          assert.notEqual(await control.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
        }
        assert.equal(await page.locator('.new-chat').innerText(),'New Chat');
        assert.equal(await page.locator('.new-chat').getAttribute('href'),'/new-chat');
        const search=page.locator('#conversation-search');
        assert.ok((await search.boundingBox()).height<=36,'search not compact');
        assert.ok(parseFloat(await search.evaluate(e=>getComputedStyle(e).paddingLeft))>=30);
        assert.equal(await page.locator('.sidebar-search-icon').getAttribute('stroke'),'currentColor');
        await search.focus();assert.notEqual(await search.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
        await page.locator('#account-trigger').click();
        assert.equal(await page.locator('#account-trigger').getAttribute('aria-expanded'),'true');
        const divider=page.locator('.account-menu-divider');assert.equal(await divider.isVisible(),true);
        assert.equal((await divider.boundingBox()).height,1);
        assert.notEqual(await divider.evaluate(e=>getComputedStyle(e).backgroundColor),await page.locator('#account-menu').evaluate(e=>getComputedStyle(e).backgroundColor));
        assert.equal(await page.locator('.logout-form [name=csrf_token]').inputValue(),csrf);
        await noOverflow(page);
        if(process.env.SIDEBAR_SCREENSHOTS)await page.screenshot({path:path.join(process.env.SIDEBAR_SCREENSHOTS,'sidebar-'+theme+'.png')});
        await page.keyboard.press('Escape');assert.equal(await page.locator('#account-menu').isVisible(),false);
        await page.locator('.new-chat').click();await page.waitForURL(base+'/');assert.equal(await page.locator('.empty-state').count(),1);
      });
    }
    for(const width of [390,320]) {
      await scenario('mobile sidebar controls and navigation at '+width+'px',async(page,context)=>{
        await open(page,context);assert.equal(await page.locator('#conversation-sidebar').evaluate(e=>e.inert),true);
        await page.locator('#sidebar-toggle').click();assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
        await page.waitForFunction(()=>Math.abs(document.querySelector('#conversation-sidebar').getBoundingClientRect().left)<0.5);
        for(const selector of ['.new-chat','#conversation-search','.rename-button','.delete-button']) {
          const box=await page.locator(selector).first().boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'mobile control clipped: '+selector);
        }
        for(const selector of ['.rename-button','.delete-button']) {
          const box=await page.locator(selector).first().boundingBox();assert.ok(box.width>=44&&box.height>=44);
          assert.equal(await page.locator(selector).first().evaluate(e=>getComputedStyle(e).opacity),'1');
        }
        await noOverflow(page);
        if(process.env.SIDEBAR_SCREENSHOTS)await page.screenshot({path:path.join(process.env.SIDEBAR_SCREENSHOTS,'sidebar-'+width+'.png')});
        await page.locator('#sidebar-close').click();assert.equal(await page.locator('#conversation-sidebar').evaluate(e=>e.inert),true);
        await page.locator('#sidebar-toggle').click();await page.locator('.new-chat').click();await page.waitForURL(base+'/');
        assert.equal(await page.locator('.empty-state').count(),1);await noOverflow(page);
      },{viewport:{width,height:844},isMobile:true,hasTouch:true});
    }
    await scenario('sidebar search, restoration, jump, rename/delete and logout',async(page,context)=>{
      await open(page,context);
      const roles=[];
      await page.route(base+'/search-messages?*',route=>{
        const url=new URL(route.request().url()),q=url.searchParams.get('q'),role=url.searchParams.get('role');roles.push(role);
        if(q==='error')return route.fulfill({status:503,json:{error:'Synthetic search outage'}});
        const found=q==='saved';const sender=role==='user'?'user':'ai';
        return route.fulfill({json:{conversation_ids:found?[1]:[],matches:found?[{conversation_id:1,message_id:sender==='user'?1:2,role:sender,preview:'Synthetic saved '+(sender==='user'?'prompt':'reply')}]:[]}});
      });
      const search=page.locator('#conversation-search');
      await search.fill('Synthetic');await page.waitForSelector('.conversation-row mark');
      assert.equal(await page.locator('.conversation-row mark').textContent(),'Synthetic');
      await search.fill('saved');await page.waitForSelector('.search-match-preview:not([hidden])');
      for(const role of ['user','ai','all']) {
        const response=page.waitForResponse(r=>r.url().includes('/search-messages?')&&new URL(r.url()).searchParams.get('role')===role);
        await page.locator('[data-search-role="'+role+'"]').click();await response;
        assert.equal(await page.locator('[data-search-role="'+role+'"]').getAttribute('aria-pressed'),'true');
      }
      assert.ok(roles.includes('user')&&roles.includes('ai')&&roles.includes('all'));
      await page.reload();assert.equal(await search.inputValue(),'saved');await page.waitForSelector('.search-match-preview mark');
      await page.locator('.search-match-preview').click();await page.waitForURL(/jump_message_id=2/);
      await page.waitForSelector('.search-jump-target');
      await search.fill('no-match');await page.waitForFunction(()=>!document.querySelector('#search-empty').hidden);
      assert.equal(await page.locator('.conversation-item:visible').count(),0);
      await search.fill('error');await page.waitForFunction(()=>document.querySelector('#search-empty').textContent==='Message search unavailable.');
      await search.fill('');await page.waitForFunction(()=>!document.querySelector('.conversation-item').hidden);
      await page.locator('.rename-button').first().click();const form=page.locator('#rename-form-1');assert.equal(await form.isVisible(),true);
      await form.locator('[name=title]').fill(longTitle);await form.getByRole('button',{name:'Save',exact:true}).click();await page.waitForLoadState('domcontentloaded');
      assert.equal((await page.locator('.conversation-row > a').first().textContent()).trim(),longTitle);
      page.once('dialog',dialog=>dialog.dismiss());await page.locator('.delete-button').first().click();assert.equal(await page.locator('.conversation-item').count(),1);
      page.once('dialog',dialog=>dialog.accept());await page.locator('.delete-button').first().click();await page.waitForFunction(()=>document.querySelectorAll('.conversation-item').length===0);
      await page.locator('#account-trigger').click();await page.locator('.logout-option').click();await page.waitForURL(base+'/login');
    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
