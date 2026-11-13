/* Focused prompt-assistance UI checks with the existing fake server and Playwright runtime.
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
    async function login(page, saved=false) {
      if(cookies) await page.context().addCookies(cookies);
      else {
        await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');
        await page.locator('[name=password]').fill('offline-browser-only');
        await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies();
      }
      await page.goto(base+(saved?'/?conversation_id=1':'/'));
    }
    const editor=page=>page.locator('#prompt-input');
    const improve=page=>page.locator('#improve-prompt');
    const toggle=page=>page.locator('#prompt-suggestions-toggle');
    const undo=page=>page.locator('#prompt-assistance-undo');
    const status=page=>page.locator('#prompt-assistance-status');
    async function draft(page,text) {await editor(page).fill(text);await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);}
    async function rewritten(page) {await page.waitForFunction(()=>document.querySelector('#prompt-assistance-status').textContent==='Prompt improved');}
    function writes(page) {const list=[];page.on('request',r=>{if(r.method()!=='GET')list.push(new URL(r.url()).pathname);});return list;}
    async function heldRewrite(page) {
      let release,arrive;const gate=new Promise(r=>{release=r;});const started=new Promise(r=>{arrive=r;});let count=0;
      await page.route(base+'/prompt-assistance/rewrite',async route=>{count++;arrive();await gate;
        await route.fulfill({json:{prompt:'LATE REWRITE MUST NOT REPLACE A NEWER DRAFT'}}).catch(()=>{});});
      return {release,started,count:()=>count};
    }
    await scenario('New Chat rewrite immediately replaces only draft and Undo restores exact text through reload',async(page)=>{
      await login(page);
      if(process.env.PROMPT_SCREENSHOT_DIR) {
        await page.screenshot({path:path.join(process.env.PROMPT_SCREENSHOT_DIR,'prompt-desktop.png')});
      }
      const before='  explain binary tree\n500 words, in Tamil, with Python examples  ';
      await draft(page,before);const requests=writes(page),url=page.url(),rows=await page.locator('.conversation-row').count();
      assert.match(await improve(page).getAttribute('title'),/quota/);
      await improve(page).click();await rewritten(page);
      if(process.env.PROMPT_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.PROMPT_SCREENSHOT_DIR,'prompt-rewritten-desktop.png')});
      assert.equal(await editor(page).inputValue(),('Explain clearly, preserving the original requirements: '+before).trim());
      assert.equal(await undo(page).textContent(),'Undo rewrite');assert.equal(await undo(page).isEnabled(),true);
      assert.equal(page.url(),url);assert.equal(await page.locator('.conversation-row').count(),rows);
      assert.equal(await page.locator('.user-message').count(),0);
      assert.deepEqual(requests,['/prompt-assistance/rewrite']);
      await undo(page).click();assert.equal(await editor(page).inputValue(),before);
      await page.reload();assert.equal(await editor(page).inputValue(),before);assert.equal(await undo(page).isVisible(),false);
    });
    await scenario('owned chat rewrite respects selected fallback choices without editing history or settings',async(page)=>{
      await login(page,true);await draft(page,'explain binary tree');
      const rows=await page.locator('.message').count(),url=page.url(),model=await page.locator('#model-selector').inputValue();
      const requests=writes(page);let payload;
      page.on('request',r=>{if(r.url()===base+'/prompt-assistance/rewrite')payload=r.postDataJSON();});
      await improve(page).click();await rewritten(page);
      assert.equal(payload.conversation_id,'1');assert.equal(payload.model_id,model);
      assert.equal(await page.locator('.message').count(),rows);assert.equal(page.url(),url);
      assert.equal(await page.locator('#model-selector').inputValue(),model);
      assert.deepEqual(requests,['/prompt-assistance/rewrite']);await undo(page).click();assert.equal(await editor(page).inputValue(),'explain binary tree');
    });
    await scenario('edited rewrite cannot be silently undone; a later rewrite captures the latest original',async(page)=>{
      await login(page);await draft(page,'Original draft');await improve(page).click();await rewritten(page);
      await editor(page).fill('My newer edit');await page.waitForFunction(()=>document.querySelector('#prompt-assistance-undo').disabled);
      await undo(page).evaluate(node=>node.click());assert.equal(await editor(page).inputValue(),'My newer edit');
      assert.match(await undo(page).getAttribute('title'),/newer text/);
      await improve(page).click();await rewritten(page);await undo(page).click();assert.equal(await editor(page).inputValue(),'My newer edit');
    });
    await scenario('pending rewrite deduplicates and rejects late results after draft edit, including ABA edits',async(page)=>{
      await login(page);await draft(page,'Original draft');const gate=await heldRewrite(page);
      await improve(page).click();await gate.started;await improve(page).evaluate(node=>node.click());assert.equal(gate.count(),1);
      await editor(page).fill('Changed draft');await editor(page).fill('Original draft');gate.release();
      await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);
      assert.equal(await editor(page).inputValue(),'Original draft');assert.equal(await undo(page).isVisible(),false);
      assert.match(await status(page).textContent(),/may still consume quota/);
    });
    await scenario('normal Send during rewrite sends original and cannot receive a late rewrite',async(page)=>{
      await login(page);await draft(page,'Prompt sent normally');const gate=await heldRewrite(page);
      await improve(page).click();await gate.started;
      await page.locator('#send-button').click();await page.waitForURL(/conversation_id=/);
      gate.release();await page.getByText('browser reply',{exact:true}).waitFor();
      assert.equal(await editor(page).inputValue(),'');assert.equal(await undo(page).isVisible(),false);
      assert.equal(await page.locator('.user-message').last().textContent().then(s=>s.includes('Prompt sent normally')),true);
    });
    await scenario('navigation discards pending rewrite and Undo while preserving independent saved drafts',async(page)=>{
      await login(page);await draft(page,'New Chat original');const gate=await heldRewrite(page);
      await improve(page).click();await gate.started;await page.goto(base+'/?conversation_id=1');gate.release();
      assert.equal(await editor(page).inputValue(),'');assert.equal(await undo(page).isVisible(),false);
      await page.goto(base+'/');assert.equal(await editor(page).inputValue(),'New Chat original');
    });
    await scenario('model change and active edit cancel display of a pending rewrite',async(page)=>{
      await login(page);await draft(page,'Draft preserved');let gate=await heldRewrite(page);
      await improve(page).click();await gate.started;
      await page.locator('#model-selector').selectOption('gemini-3.8-flash');gate.release();
      await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);
      assert.equal(await editor(page).inputValue(),'Draft preserved');
      await page.unroute(base+'/prompt-assistance/rewrite');gate=await heldRewrite(page);
      await improve(page).click();await gate.started;
      await page.evaluate(()=>{const node=document.createElement('div');node.className='exchange-editor';document.querySelector('.chat').append(node);});
      await page.waitForFunction(()=>document.querySelector('#improve-prompt').disabled);gate.release();
      assert.equal(await editor(page).inputValue(),'Draft preserved');
      await page.locator('.exchange-editor').evaluate(node=>node.remove());
      await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);
    });
    for(const failure of ['network','html','malformed','empty','long','quota']) {
      await scenario(failure+' response preserves draft and never automatically replays rewrite',async(page)=>{
        await login(page);await draft(page,'Keep original draft');let count=0;
        await page.route(base+'/prompt-assistance/rewrite',route=>{
          count++;
          if(failure==='network')return route.abort();
          if(failure==='html')return route.fulfill({contentType:'text/html',body:'<h1>Bad gateway</h1>'});
          if(failure==='malformed')return route.fulfill({contentType:'application/json',body:'{bad'});
          if(failure==='quota')return route.fulfill({status:429,json:{error:'Quota unavailable. Your draft is unchanged.'}});
          return route.fulfill({json:{prompt:failure==='empty'?'':'x'.repeat(32001)}});
        });
        await improve(page).click();await page.waitForFunction(()=>document.querySelector('#prompt-assistance-status').textContent!=='Improving…');
        assert.equal(await editor(page).inputValue(),'Keep original draft');assert.equal(await undo(page).isVisible(),false);
        assert.equal(await page.locator('#prompt-assistance-status h1').count(),0);assert.equal(count,1);
        await page.evaluate(()=>new Promise(requestAnimationFrame));assert.equal(count,1);
      });
    }
    await scenario('timeout keeps draft and warns that client cancellation cannot reclaim Gemini quota',async(page,context)=>{
      await context.addInitScript(()=>{const original=window.setTimeout;window.setTimeout=(fn,delay,...args)=>original(fn,delay===50000?50:delay,...args);});
      await login(page);await draft(page,'Timeout draft');const gate=await heldRewrite(page);
      await improve(page).click();await gate.started;await page.waitForFunction(()=>document.querySelector('#prompt-assistance-status').textContent.includes('timed out'));
      gate.release();assert.equal(await editor(page).inputValue(),'Timeout draft');assert.equal(gate.count(),1);
      assert.match(await status(page).textContent(),/may still consume quota/);
    });
    await scenario('six fixed suggestions append distinct lines without requests; Undo affects only latest addition',async(page)=>{
      await login(page);await draft(page,'  My original question  ');const requests=writes(page);
      assert.equal(await page.locator('#prompt-suggestions-menu').isVisible(),false);
      await toggle(page).click();const buttons=page.locator('[data-suggestion]');assert.equal(await buttons.count(),6);
      await buttons.nth(0).click();await buttons.nth(1).click();
      const applied=await buttons.nth(0).boundingBox();await page.mouse.click(applied.x+15,applied.y+10);
      assert.equal(await editor(page).inputValue(),'  My original question  \nExplain this step by step.\nInclude a few clear examples.');
      assert.equal(await buttons.nth(0).getAttribute('aria-disabled'),'true');
      await undo(page).click();assert.equal(await editor(page).inputValue(),'  My original question  \nExplain this step by step.');
      assert.deepEqual(requests,[]);
      await toggle(page).click();await page.keyboard.press('End');assert.equal(await buttons.nth(5).evaluate(node=>node===document.activeElement),true);
      await page.keyboard.press('Escape');assert.equal(await page.locator('#prompt-suggestions-menu').isVisible(),false);
      assert.equal(await toggle(page).evaluate(node=>node===document.activeElement),true);
      await toggle(page).click();await page.locator('#welcome-heading').click();assert.equal(await page.locator('#prompt-suggestions-menu').isVisible(),false);
    });
    await scenario('manual suggestion edits and starter replacement never delete words or duplicate identical lines',async(page)=>{
      await login(page);await draft(page,'Question');await toggle(page).click();await page.locator('[data-suggestion="0"]').click();
      await editor(page).fill('Question\nExplain this in my own edited words.');
      await undo(page).evaluate(node=>node.click());assert.equal(await editor(page).inputValue(),'Question\nExplain this in my own edited words.');
      await toggle(page).click();await page.locator('[data-suggestion="0"]').click();
      assert.equal(await editor(page).inputValue(),'Question\nExplain this in my own edited words.\nExplain this step by step.');
      await page.reload();assert.equal(await editor(page).inputValue(),'Question\nExplain this in my own edited words.\nExplain this step by step.');
      await page.locator('[data-starter-prompt]').first().click();await page.locator('[data-confirm-accept]').click();
      assert.equal(await undo(page).isVisible(),false);await toggle(page).click();
      assert.equal(await page.locator('[data-suggestion="0"]').getAttribute('aria-disabled'),'false');
    });
    await scenario('empty, oversized, fallback-dirty and unresolved conversation guards block both controls',async(page)=>{
      await login(page);assert.equal(await improve(page).isDisabled(),true);assert.equal(await toggle(page).isDisabled(),true);
      await editor(page).fill('   ');assert.equal(await improve(page).isDisabled(),true);
      await draft(page,'x'.repeat(32000));await toggle(page).click();await page.locator('[data-suggestion="0"]').click();
      assert.equal((await editor(page).inputValue()).length,32000);assert.match(await status(page).textContent(),/exceed/);
      await page.goto(base+'/?conversation_id=1');await draft(page,'Owned draft');
      await page.evaluate(()=>window.tarvxConversationSendGuard.update('1',true));
      assert.equal(await improve(page).isDisabled(),true);assert.equal(await toggle(page).isDisabled(),true);
      await page.evaluate(()=>window.tarvxConversationSendGuard.update('1',false));
      await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);
      await page.locator('#fallback-settings-toggle').click();await page.locator('#fallback-mode').selectOption('auto');
      await page.waitForFunction(()=>document.querySelector('#improve-prompt').disabled);
      assert.equal(await toggle(page).isDisabled(),true);
    });
    await scenario('guided tour composer cannot invoke either assistance action and normal actions resume afterward',async(page)=>{
      await login(page);await draft(page,'Tour draft');const requests=writes(page);
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();await page.locator('#guided-tour-launcher').click();
      const next=()=>page.locator('#walkthrough-actions').getByRole('button',{name:'Next',exact:true});
      for(let i=0;i<3;i++)await next().click();
      await page.waitForFunction(()=>document.querySelector('#improve-prompt').disabled);
      const mutations=await page.evaluate(async()=>{
        const frames=async count=>{for(let i=0;i<count;i++)await new Promise(requestAnimationFrame);};
        await frames(3);let count=0;
        const observer=new MutationObserver(records=>{count+=records.length;});
        observer.observe(document.querySelector('.prompt-assistance'),{childList:true,subtree:true});
        await frames(8);observer.disconnect();return count;
      });
      assert.equal(mutations,0,'idle tour and assistance observers must settle without a render loop');
      await improve(page).evaluate(node=>node.click());await toggle(page).evaluate(node=>node.click());
      assert.equal(await page.locator('#prompt-suggestions-menu').isVisible(),false);
      await page.locator('#walkthrough-actions').getByRole('button',{name:'Skip',exact:true}).click();
      await page.locator('#walkthrough-actions').getByRole('button',{name:'Proceed with Skip',exact:true}).click();
      await page.locator('#walkthrough-dialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);
      assert.equal(await editor(page).inputValue(),'Tour draft');assert.deepEqual(requests.filter(url=>url!=='/walkthrough'),[]);
    });
    await scenario('rewrite markup is plain textarea text and narrow error feedback stays inside the viewport',async(page)=>{
      await login(page);await draft(page,'Keep original');
      await page.route(base+'/prompt-assistance/rewrite',route=>route.fulfill({json:{prompt:'<img src=x onerror=alert(1)> Explain this code.'}}));
      await improve(page).click();await rewritten(page);
      assert.equal(await editor(page).inputValue(),'<img src=x onerror=alert(1)> Explain this code.');
      assert.equal(await page.locator('.prompt-assistance img').count(),0);await undo(page).click();
      assert.equal(await editor(page).inputValue(),'Keep original');
      await page.unroute(base+'/prompt-assistance/rewrite');
      await page.route(base+'/prompt-assistance/rewrite',route=>route.fulfill({status:503,json:{error:'The rewrite could not be confirmed. Your latest draft was kept; quota may have been used. Retry only when you choose.'}}));
      await improve(page).click();await page.waitForFunction(()=>document.querySelector('#prompt-assistance-status').textContent.includes('could not be confirmed'));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    },{viewport:{width:320,height:500}});
    await scenario('suggested drafts remain independent across conversation switches and normal Send',async(page)=>{
      await login(page);await draft(page,'New question');const requests=writes(page);
      await toggle(page).click();await page.locator('[data-suggestion="1"]').click();
      const expected='New question\nInclude a few clear examples.';
      await page.goto(base+'/?conversation_id=1');await draft(page,'Owned question');
      await toggle(page).click();await page.locator('[data-suggestion="5"]').click();
      await page.goto(base+'/');assert.equal(await editor(page).inputValue(),expected);
      assert.deepEqual(requests,[]);await editor(page).press('Enter');await page.waitForURL(/conversation_id=/);
      await page.getByText('browser reply',{exact:true}).waitFor();assert.equal(await editor(page).inputValue(),'');
    });
    for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum']) {
      await scenario(theme+' compact assistance and dropdown fit narrow themes without changing Send behavior',async(page)=>{
        await login(page);await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
        await draft(page,'Theme draft');
        for(const width of [320,390]) {
          await page.setViewportSize({width,height:844});
          for(const button of [improve(page),toggle(page),page.locator('#send-button')]) {
            const box=await button.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'action clipped');
          }
          await toggle(page).click();const box=await page.locator('#prompt-suggestions-menu').boundingBox();
          assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=844,'menu clipped');
          if(process.env.PROMPT_SCREENSHOT_DIR&&['tarvx','light'].includes(theme))await page.screenshot({path:path.join(process.env.PROMPT_SCREENSHOT_DIR,'prompt-menu-'+theme+'-'+width+'.png')});
          await page.keyboard.press('Escape');
        }
        if(process.env.PROMPT_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.PROMPT_SCREENSHOT_DIR,'prompt-'+theme+'.png')});
        await editor(page).press('Shift+Enter');await page.keyboard.type('Second line');await editor(page).press('Enter');
        await page.waitForURL(/conversation_id=/);await page.getByText('browser reply',{exact:true}).waitFor();
      },{viewport:{width:320,height:844},hasTouch:true});
    }
    console.log(JSON.stringify({passed,failed,skipped:0}));return failed?1:0;
  } finally {clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
