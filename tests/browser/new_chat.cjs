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
    async function fits(page) {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page has horizontal overflow');
      for(const selector of ['#prompt-form','#prompt-input','#model-selector','#fallback-settings-toggle','#send-button']) {
        const b=await page.locator(selector).boundingBox();
        assert.ok(b.x>=0&&b.x+b.width<=await page.evaluate(()=>innerWidth)+1,selector+' overflows');
      }
    }
    async function centeredComposer(page) {
      const alignment=await page.evaluate(()=>{
        const main=document.querySelector('.chat-main'),bar=document.querySelector('.chat-toolbar');
        const box=document.querySelector('.prompt-composer').getBoundingClientRect();
        const greeting=document.querySelector('.empty-state').getBoundingClientRect();
        return {expected:(bar.getBoundingClientRect().bottom+parseFloat(getComputedStyle(bar).marginBottom)+innerHeight-parseFloat(getComputedStyle(main).paddingBottom))/2,
          actual:(box.top+box.bottom)/2,greetingBottom:greeting.bottom,boxTop:box.top};
      });
      assert.ok(Math.abs(alignment.expected-alignment.actual)<3,'composer box is not centered in usable chat area');
      assert.ok(alignment.greetingBottom<=alignment.boxTop+1,'welcome text overlaps composer');
    }
    for(const theme of ['dark','light','espresso','aqua','forest','plum']) {
      for(const width of [390,320]) {
        await scenario(theme+' empty composer at '+width+'px with model/fallback access',async(page,context)=>{
          await open(page,context);
          const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
          const saved=await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:csrf}});
          assert.equal(saved.status(),200);await page.goto(base+'/new-chat');
          assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
          assert.equal(await page.locator('.empty-state h2').textContent(),'What can I help you with?');
          assert.equal(await page.locator('#model-description').isVisible(),false);
          assert.equal(await page.locator('#model-info-toggle').isVisible(),true);
          assert.equal(await page.locator('#model-info-toggle').evaluate(e=>e.parentElement.className),'model-selector-group');
          assert.equal(await page.locator('#model-info-toggle').getAttribute('aria-label'),'About the selected model');
          assert.equal(await page.locator('#model-selector').evaluate(e=>e.nextElementSibling.id),'model-info-toggle');
          assert.equal(await page.locator('.model-selector-group').evaluate(e=>e.nextElementSibling.id),'fallback-settings-toggle');
          assert.equal(await page.locator('#fallback-settings-toggle svg').getAttribute('stroke-width'),'1.8');
          assert.equal(await page.locator('#fallback-settings-toggle').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
          assert.equal(await page.locator('.composer-hint').isVisible(),false);
          assert.equal(await page.locator('.prompt-composer').evaluate(e=>e.firstElementChild.id),'prompt-input');
          const input=await page.locator('#prompt-input').boundingBox(),picker=await page.locator('.model-picker').boundingBox();
          assert.ok(input.y+input.height<=picker.y+1,'textarea is not the primary top row');
          const info=await page.locator('#model-info-toggle').boundingBox();
          const group=await page.locator('.model-selector-group').boundingBox();
          assert.ok(info.x>=group.x&&info.x+info.width<=group.x+group.width+1,'info must stay attached to selector');
          assert.ok(info.y>=group.y&&info.y+info.height<=group.y+group.height+1);
          const inputField=page.locator('#prompt-input');
          await inputField.evaluate(e=>e.blur());assert.equal(await inputField.evaluate(e=>getComputedStyle(e).boxShadow),'none');
          const rest=await inputField.boundingBox();await inputField.focus();
          assert.ok((await inputField.evaluate(e=>getComputedStyle(e).boxShadow)).includes('1px'));
          assert.equal(await inputField.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
          assert.deepEqual(await inputField.boundingBox(),rest,'focus must not resize the textarea');
          await fits(page);await centeredComposer(page);
          await page.locator('#model-info-toggle').focus();await page.keyboard.press('Enter');
          assert.equal(await page.locator('#model-info-toggle').getAttribute('aria-expanded'),'true');
          assert.equal(await page.locator('#model-description').isVisible(),true);
          assert.ok((await page.locator('#model-description').textContent()).length>20);
          await fits(page);
          await page.keyboard.press('Space');assert.equal(await page.locator('#model-description').isVisible(),false);
          const options=await page.locator('#model-selector option').evaluateAll(es=>es.map(e=>e.value));
          const selected=await page.locator('#model-selector option').evaluateAll(es=>[...es].sort((a,b)=>b.textContent.length-a.textContent.length)[0].value);await page.locator('#model-selector').selectOption(selected);
          assert.equal(await page.locator('#model-status').textContent(),'Model set for new chat.');
          assert.equal(await page.locator('#model-status').isVisible(),true);
          await page.locator('#fallback-settings-toggle').click();assert.equal(await page.locator('#fallback-settings').isVisible(),true);
          await page.locator('#fallback-mode').selectOption('custom');await page.locator('#fallback-first').selectOption('');
          await page.locator('#fallback-save').click();
          assert.equal(await page.locator('#model-status').textContent(),'Fallback settings not saved.');
          assert.equal(await page.locator('#model-status').isVisible(),true);
          assert.ok((await page.locator('#fallback-status').textContent()).includes('Choose at least one'));
          const backup=options.find(v=>v!==selected);
          await page.locator('#fallback-first').selectOption(backup);await page.locator('#fallback-save').click();
          assert.ok((await page.locator('#fallback-status').textContent()).includes('Settings ready'));
          await page.locator('#model-availability-check').click();
          await page.waitForFunction(()=>document.querySelector('#model-availability-results').textContent.includes('quota not checked'));
          assert.equal(await page.locator('#model-availability-results').isVisible(),true);await fits(page);
          await page.locator('#fallback-settings-toggle').click();assert.equal(await page.locator('#fallback-settings').isVisible(),false);
          assert.equal(await page.locator('#model-selector').inputValue(),selected);
          assert.equal(await page.locator('#fallback-first').inputValue(),backup);
        },{viewport:{width,height:844},reducedMotion:'reduce'});
      }
    }
    await scenario('desktop composer box centers below unchanged toolbar and groups model info',async(page,context)=>{
      await open(page,context);
      const toolbar=await page.locator('.chat-toolbar').boundingBox();
      const greeting=await page.locator('.empty-state h2').boundingBox();
      const composer=await page.locator('.prompt-composer').boundingBox();
      await centeredComposer(page);
      assert.ok(toolbar.y<=32,'toolbar moved from its normal top position');
      assert.ok(composer.y+composer.height<768,'greeting and composer should remain comfortably visible');
      const model=await page.locator('#model-selector').boundingBox(),fallback=await page.locator('#fallback-settings-toggle').boundingBox();
      const group=await page.locator('.model-selector-group').boundingBox();
      assert.ok(Math.abs(group.y-fallback.y)<3);assert.ok(fallback.x>=group.x+group.width);
      const info=await page.locator('#model-info-toggle').boundingBox();
      assert.ok(Math.abs(info.y-model.y)<3,'info must align with model selector');
      await page.locator('#model-info-toggle').click();await fits(page);
      await page.locator('#fallback-settings-toggle').click();await fits(page);
    });
    await scenario('short viewport keeps toolbar, expanded panels and Send reachable',async(page,context)=>{
      await open(page,context);
      const top=await page.locator('.chat-toolbar').boundingBox(),greeting=await page.locator('.empty-state').boundingBox();
      assert.ok(greeting.y>=top.y+top.height,'greeting overlaps toolbar');
      await page.locator('#model-info-toggle').click();
      await page.locator('#fallback-settings-toggle').click();
      await page.locator('#fallback-mode').selectOption('custom');await fits(page);
      await page.locator('#prompt-input').fill('Synthetic short-window draft');
      await page.locator('#send-button').scrollIntoViewIfNeeded();
      const send=await page.locator('#send-button').boundingBox();
      const toolbar=await page.locator('.chat-toolbar').boundingBox();
      assert.ok(send.y>=toolbar.y+toolbar.height&&send.y+send.height<=360,'Send is clipped or hidden under toolbar');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic short-window draft');
      await page.locator('#prompt-input').evaluate(e=>{e.setSelectionRange(0,9);});
      assert.equal(await page.locator('#prompt-input').evaluate(e=>e.selectionEnd-e.selectionStart),9);
    },{viewport:{width:390,height:360},reducedMotion:'reduce'});
    await scenario('first real fake-backed send returns to normal composer without reload',async(page,context)=>{
      await open(page,context);await page.evaluate(()=>{window.syntheticDocumentMarker='same-document';});
      await page.locator('#model-info-toggle').click();
      await page.locator('#prompt-input').fill('Synthetic first conversation');
      await page.locator('#prompt-input').press('Shift+Enter');
      assert.equal(await page.locator('.message').count(),0);
      assert.ok((await page.locator('#prompt-input').inputValue()).includes('\n'));
      await page.locator('#prompt-input').press('Enter');
      await page.waitForFunction(()=>document.querySelector('#prompt-input').value==='');
      assert.equal(await page.evaluate(()=>window.syntheticDocumentMarker),'same-document');
      assert.equal(await page.locator('.empty-state').count(),0);
      assert.equal(await page.locator('#prompt-input').evaluate(e=>e.previousElementSibling.id),'fallback-settings');
      assert.equal(await page.locator('#model-info-toggle').isVisible(),false);
      assert.equal(await page.locator('#model-description').isVisible(),true);
      assert.equal(await page.locator('.composer-hint').isVisible(),true);
      assert.ok((await page.locator('#fallback-settings-toggle').innerText()).includes('Fallback settings'));
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
      const id=await page.locator('#conversation-id').inputValue();assert.ok(id);
      await page.reload();assert.equal(await page.locator('#conversation-id').inputValue(),id);
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
    },{viewport:{width:390,height:844}});
    for(const mode of ['failed','unknown','network','html']) {
      await scenario('first '+mode+' send keeps draft, busy lock and recovery',async(page,context)=>{
        await open(page,context);let calls=0,release,arrived;
        const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
        await page.route(base+'/',async route=>{
          if(route.request().method()!=='POST')return route.continue();
          calls++;arrived();await gate;
          if(mode==='network')return route.abort();
          if(mode==='html')return route.fulfill({status:502,contentType:'text/html',body:'Synthetic gateway error'});
          const body=mode==='failed'?{outcome:'failed',retry_allowed:true,error:'Synthetic confirmed failure',user_message:'Synthetic unsaved first prompt',conversation_id:999,is_new_conversation:true,conversation_title:'Synthetic failed chat'}:
            {outcome:'unknown',retry_allowed:false,error:'Synthetic unknown'};
          return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify(body)});
        });
        try {
          await page.locator('#prompt-input').fill('Synthetic unsaved first prompt');
          await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});await started;
          assert.equal(calls,1);assert.equal(await page.locator('#send-button').isDisabled(),true);
          assert.equal(await page.locator('#model-selector').isDisabled(),true);
          assert.equal(await page.locator('.empty-state').count(),0);
          assert.equal(await page.locator('#model-info-toggle').isVisible(),false);
          assert.equal(await page.locator('#model-description').isVisible(),true);
          release();await page.waitForSelector('.error-message');
          await page.waitForFunction(()=>document.querySelector('#loading').style.display==='none');
          assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic unsaved first prompt');
          assert.equal(await page.locator('#model-selector').isDisabled(),false);
          if(mode==='failed') {
            assert.equal(await page.locator('.retry-button').count(),1);
            assert.equal(await page.locator('#send-button').isDisabled(),false);
          } else {
            assert.equal(await page.locator('.error-message').count(),1);
            assert.equal(await page.locator('.recovery-notice strong').textContent(),'Connection interrupted');
            await page.reload();assert.equal(calls,1);
            assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic unsaved first prompt');
            assert.equal(await page.locator('#send-button').isDisabled(),true);
            await fits(page);
            await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
            await page.waitForFunction(()=>document.querySelector('.recovery-notice strong')?.textContent==='Check your message');
            assert.equal(calls,1);assert.equal(await page.locator('.error-message').count(),1);
            await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(calls,1);
            assert.equal(await page.locator('#send-button').isDisabled(),false);
            assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic unsaved first prompt');
          }
        } finally {release();}
      },{viewport:{width:320,height:844},reducedMotion:'reduce'});
    }
    await scenario('populated conversation keeps baseline layout and model notices',async(page,context)=>{
      await open(page,context);await page.goto(base+'/?conversation_id=1');
      assert.equal(await page.locator('.empty-state').count(),0);
      assert.equal(await page.locator('#model-info-toggle').isVisible(),false);
      assert.equal(await page.locator('#model-description').isVisible(),true);
      assert.equal(await page.locator('.composer-hint').isVisible(),true);
      assert.equal(await page.locator('.prompt-composer').evaluate(e=>getComputedStyle(e).display),'block');
      assert.ok((await page.locator('#fallback-settings-toggle').innerText()).includes('Fallback settings'));
    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
