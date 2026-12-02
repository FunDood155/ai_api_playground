/* Focused keyboard shortcut checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py'),'--workspaces'],{stdio:['ignore','pipe','pipe']});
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
      } catch(e) {failed++;console.error('FAIL '+name+': '+e.stack);}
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

    const chord=(page,key)=>page.keyboard.press('Alt+'+key);
    const blur=page=>page.evaluate(()=>document.activeElement.blur());
    const focusId=page=>page.evaluate(()=>document.activeElement.id);
    const guide=page=>page.locator('#keyboard-shortcuts-guide');
    const launcher=page=>page.getByRole('tab',{name:'Keyboard Shortcuts',exact:true});
    const themes=['graphite','porcelain','dark','espresso','forest','plum'];

    await scenario('new chat, dashboard, composer, model, fallback and export shortcuts',async(page,context)=>{
      await open(page,context);
      await page.goto(base+'/?conversation_id=1');
      const model=page.locator('#model-selector'), original=await model.inputValue();
      await chord(page,'p');assert.equal(await focusId(page),'model-selector');
      assert.equal(await model.inputValue(),original);
      await blur(page);
      await chord(page,'r');assert.equal(await focusId(page),'fallback-mode-off');
      await page.getByRole('radio',{name:'Automatic',exact:true}).check();
      let saves=0;
      page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/models/settings')saves++;});
      await chord(page,'r');
      assert.equal(await focusId(page),'fallback-mode-auto');assert.equal(saves,0);
      assert.equal(await page.locator('#fallback-mode').inputValue(),'auto');
      await page.getByRole('radio',{name:'Off',exact:true}).check(); // Retire the deliberately unsaved mode edit before navigation.
      await blur(page);await chord(page,'x');
      assert.equal(await page.locator('#export-menu').evaluate(e=>e.open),true);
      assert.equal(await focusId(page),'tools-tab-export-menu');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#export-menu').evaluate(e=>e.open),false);
      await chord(page,'m');assert.equal(await focusId(page),'prompt-input');
      await page.locator('#prompt-input').fill('existing draft');
      await page.locator('#prompt-input').evaluate(e=>e.setSelectionRange(2,6));
      await chord(page,'m');
      assert.deepEqual(await page.locator('#prompt-input').evaluate(e=>[e.value,e.selectionStart,e.selectionEnd]),['existing draft',2,6]);
      const newRequest=page.waitForRequest(base+'/new-chat');await chord(page,'n');await newRequest;await page.waitForURL(base+'/');
      await chord(page,'x');assert.equal(await page.locator('#export-menu').evaluate(e=>e.open),true);assert.equal(await page.locator('#tools-export-empty').isVisible(),true);await page.keyboard.press('Escape');await page.keyboard.press('Escape');
      await chord(page,'u');await page.waitForURL(base+'/dashboard');
      assert.equal(await launcher(page).count(),0);
    });

    await scenario('sidebar search opens collapsed sidebar and latest jumps only when available',async(page,context)=>{
      await open(page,context);
      const toggle=page.locator('#sidebar-toggle'),search=page.locator('#conversation-search');
      await chord(page,'q');assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      await chord(page,'a');assert.equal(await toggle.getAttribute('aria-expanded'),'true');
      assert.equal(await focusId(page),'conversation-search');
      await search.fill('Synthetic');
      await chord(page,'a');assert.equal(await search.inputValue(),'Synthetic');
      await page.keyboard.press('Escape');assert.equal(await search.inputValue(),'');
      await page.goto(base+'/?conversation_id=1');
      await chord(page,'l');assert.equal(await page.locator('#jump-to-latest').isVisible(),false);
      // Let the existing two-frame load alignment finish before growing the fixture.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.locator('.ai-response').evaluate(el=>{el.style.minHeight='2200px';});
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.locator('#jump-to-latest').waitFor();
      await chord(page,'l');
      await page.waitForFunction(()=>window.scrollY>1000);
    });

    await scenario('mobile sidebar search, backdrop and existing Escape priority',async(page,context)=>{
      await open(page,context);
      await chord(page,'a');assert.equal(await focusId(page),'conversation-search');
      await page.locator('#conversation-search').fill('Synthetic');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#conversation-search').inputValue(),'');
      assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
      await chord(page,'m');assert.notEqual(await focusId(page),'prompt-input');
      await chord(page,'/');assert.equal(await guide(page).isVisible(),false);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'false');
      await chord(page,'q');assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
      await chord(page,'q');assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'false');
    },{viewport:{width:390,height:740},hasTouch:true,isMobile:true});

    await scenario('next and previous use actual conversation links, skipping hidden rows and previews',async(page,context)=>{
      await open(page,context);
      await chord(page,'j');await chord(page,'k');assert.equal(page.url(),base+'/');
      await page.locator('#prompt-input').fill('Synthetic keyboard neighbor');
      await page.locator('#prompt-input').press('Enter');
      await page.locator('.ai-message').waitFor();
      const current=page.url();
      assert.match(current,/conversation_id=/);
      await blur(page);
      const original=page.waitForURL(base+'/?conversation_id=1');
      await chord(page,'j');await original;
      await chord(page,'j');assert.equal(page.url(),base+'/?conversation_id=1');
      const neighbor=page.locator('.conversation-row > a').first();
      await neighbor.locator('../..').evaluate(e=>e.hidden=true);
      await page.locator('.conversation-row').last().evaluate(e=>{
        const link=document.createElement('a');
        link.className='search-match-preview';link.href='/new-chat';link.textContent='Not a conversation';
        e.after(link);
      });
      await chord(page,'k');assert.equal(page.url(),base+'/?conversation_id=1');
      await neighbor.locator('../..').evaluate(e=>e.hidden=false);
      const previous=page.waitForURL(current);
      await chord(page,'k');await previous;
      await chord(page,'k');assert.equal(page.url(),current);
    });

    await scenario('Tools, Memory, Settings and Help shortcuts',async(page,context)=>{
      await open(page,context);
      await page.goto(base+'/?conversation_id=1');
      await chord(page,'t');await page.locator('#tools-sidebar').waitFor();
      await chord(page,'t');await page.locator('#tools-window').waitFor({state:'hidden'});
      await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
      for(const [key,id] of [['s','settings-dialog'],['h','help-about-dialog']]){
        await chord(page,key);await page.locator('#'+id+'[open]').waitFor();await page.keyboard.press('Escape');
      }
      await page.evaluate(()=>fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode:'reset'})}));
      await page.reload();await page.waitForFunction(()=>window.tarvxWorkspace?.available());
      await chord(page,'g');await page.locator('#workspace-dialog').waitFor();
    });
    for(const width of [1366,390,320]){
      await scenario('guide, focus and six palettes at '+width+'px',async(page,context)=>{
        await open(page,context);
        await page.goto(base+'/?conversation_id=1');
        for(const theme of themes){
          await page.locator('html').evaluate((e,t)=>e.dataset.theme=t,theme);
          await page.locator('#tools-toggle').click();assert.equal(await launcher(page).isVisible(),true);
          await launcher(page).click();
          await guide(page).waitFor();
          assert.equal(await guide(page).getByRole('term').count(),19);
          assert.deepEqual(await guide(page).locator('dd').allTextContents(),[
            ...'NAMQLJKTGSH/XPRU'.split('').map(key=>'Alt + '+key),'Esc','Enter','Shift + Enter',
          ]);
          assert.equal(await guide(page).evaluate(e=>e.open&&document.activeElement.getAttribute('aria-controls')===e.id),true);
          if(process.env.SHORTCUT_SCREENSHOT_DIR && theme==='graphite')await page.screenshot({path:path.join(process.env.SHORTCUT_SCREENSHOT_DIR,'guide-'+width+'.png')});
          const box=await guide(page).boundingBox();
          assert.ok(box.x>=0&&box.x+box.width<=width);assert.equal(await page.locator('#tools-sidebar').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
          assert.equal(await guide(page).evaluate(e=>e.scrollWidth<=e.clientWidth),true);
          await page.keyboard.press('Tab');await page.keyboard.press('Tab');
          if(width<1200)assert.equal(await page.locator('#tools-sidebar').evaluate(e=>e.contains(document.activeElement)),true);
          await page.keyboard.press('Escape');
          await guide(page).waitFor({state:'hidden'});
          await page.waitForFunction(()=>document.activeElement.id==='tools-toggle');
        }
        await chord(page,'/');
        await guide(page).waitFor();
        await page.locator('#tools-close').click();
        await guide(page).waitFor({state:'hidden'});
        await page.locator('#tools-toggle').click();await launcher(page).click();await guide(page).waitFor();
        if(width>680)await page.mouse.click(2,2);else await page.locator('#tools-close').click();await guide(page).waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.activeElement.id==='tools-toggle');
      },{viewport:{width,height:740},isMobile:width<700,hasTouch:width<700});
    }

    await scenario('typing, browser modifiers, repeats, IME, slash variants and overlays',async(page,context)=>{
      await open(page,context);
      await page.goto(base+'/?conversation_id=1');
      const prompt=page.locator('#prompt-input');
      await prompt.focus();await page.keyboard.type('gn?');
      assert.equal(await prompt.inputValue(),'gn?');assert.equal(await guide(page).isVisible(),false);
      await prompt.press('Shift+Enter');await page.keyboard.type('continued');
      assert.equal(await prompt.inputValue(),'gn?\ncontinued');
      await prompt.press('Enter');
      await page.getByText('browser reply',{exact:true}).waitFor();
      assert.equal(await prompt.inputValue(),'');
      await blur(page);
      for(const key of ['Control+k','Control+Shift+n','Control+t','Control+w','Control+f','Control+l','Control+Shift+p']){
        const intercepted=await page.evaluate(key=>{
          const e=new KeyboardEvent('keydown',{key:key.split('+').at(-1),ctrlKey:true,shiftKey:key.includes('Shift'),cancelable:true,bubbles:true});
          document.body.dispatchEvent(e);return e.defaultPrevented;
        },key);
        assert.equal(intercepted,false,key);
      }
      await page.keyboard.press('g');await page.keyboard.press('n');await page.keyboard.press('?');
      assert.match(page.url(),/conversation_id=1/);
      assert.equal(await guide(page).isVisible(),false);
      for(const options of [
        {key:'m',altKey:true,repeat:true},{key:'m',altKey:true,isComposing:true},
        {key:'m',altKey:true,ctrlKey:true},{key:'m',altKey:true,shiftKey:true},
        {key:'m',altKey:true,metaKey:true},{key:'m',altKey:true,altGraph:true},
        {key:'b',altKey:true},{key:'z',altKey:true},
      ]){
        assert.equal(await page.evaluate(({altGraph,...opts})=>{
          const e=new KeyboardEvent('keydown',{...opts,cancelable:true,bubbles:true});
          if(altGraph)e.getModifierState=key=>key==='AltGraph';
          document.body.dispatchEvent(e);return e.defaultPrevented;
        },options),false);
      }
      assert.notEqual(await focusId(page),'prompt-input');
      const slashHandled=await page.evaluate(()=>{
        const e=new KeyboardEvent('keydown',{key:'÷',code:'Slash',altKey:true,cancelable:true,bubbles:true});
        document.body.dispatchEvent(e);return e.defaultPrevented;
      });
      assert.equal(slashHandled,true);await guide(page).waitFor();
      await page.keyboard.press('Escape');await guide(page).waitFor({state:'hidden'});
      // Native close dispatch restores launcher focus asynchronously. Wait before
      // focusing the synthetic editor so that restoration cannot interrupt typing.
      await page.waitForFunction(()=>document.activeElement.id==='tools-toggle');
      await page.evaluate(()=>{
        const editor=document.createElement('div');editor.id='shortcut-test-editor';
        editor.contentEditable='true';document.querySelector('.chat').prepend(editor);editor.focus();
      });
      await page.keyboard.type('gn?');
      await page.waitForFunction(()=>document.querySelector('#shortcut-test-editor').textContent==='gn?');
      assert.equal(await page.locator('#shortcut-test-editor').textContent(),'gn?');
      assert.equal(await guide(page).isVisible(),false);
      await page.locator('#shortcut-test-editor').evaluate(e=>e.remove());
      await page.locator('#model-selector').evaluate(e=>e.disabled=true);
      await chord(page,'p');assert.notEqual(await focusId(page),'model-selector');
      await page.locator('#tools-toggle').click();await page.locator('#tools-tab-export-menu').click();
      await chord(page,'/');assert.equal(await guide(page).evaluate(e=>e.open),true);
      await page.keyboard.press('Escape');await page.keyboard.press('Escape');
      await page.locator('#selected-export-dialog').evaluate(e=>e.showModal());
      await chord(page,'/');assert.equal(await guide(page).isVisible(),false);
      await page.keyboard.press('Escape');assert.equal(await page.locator('#selected-export-dialog').isVisible(),false);
    });
    await scenario('sidebar, history and Alt navigation preserve independent drafts',async(page,context)=>{
      await open(page,context);
      const prompt=page.locator('#prompt-input');
      const chatA=base+'/?conversation_id=1';
      const draftA='  first draft\nsecond line  ';
      let posts=0, dialogs=0;
      page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
      page.on('dialog',async d=>{dialogs++;await d.dismiss();});
      await prompt.fill('Synthetic first message');
      await prompt.press('Enter');
      await page.getByText('browser reply',{exact:true}).waitFor();
      const chatB=page.url();
      await page.locator('a.new-chat').click();await page.waitForURL(base+'/');
      assert.equal(await prompt.inputValue(),'');
      await prompt.fill('New Chat draft');
      await page.locator('a[href="/conversation/1"]').click();await page.waitForURL(chatA);
      assert.equal(await prompt.inputValue(),'');
      await prompt.fill('  first draft');
      await prompt.press('Shift+Enter');await page.keyboard.type('second line  ');
      assert.equal(await prompt.inputValue(),draftA);
      await page.reload();assert.equal(await prompt.inputValue(),draftA);
      assert.equal(await page.locator('#send-button').isEnabled(),true);
      await chord(page,'k');await page.waitForURL(chatB);
      assert.equal(await prompt.inputValue(),'');
      await prompt.fill('Second chat draft');
      await page.reload();assert.equal(await prompt.inputValue(),'Second chat draft');
      await chord(page,'j');await page.waitForURL(chatA);
      assert.equal(await prompt.inputValue(),draftA);
      await page.goBack();assert.equal(await prompt.inputValue(),'Second chat draft');
      await page.goForward();assert.equal(await prompt.inputValue(),draftA);
      await chord(page,'n');await page.waitForURL(base+'/');
      assert.equal(await prompt.inputValue(),'New Chat draft');
      assert.equal(posts,1);assert.equal(dialogs,0);
    });

    await scenario('blocked storage warns once for shortcut and sidebar navigation',async(page,context)=>{
      await open(page,context);
      await page.goto(base+'/?conversation_id=1');
      const prompt=page.locator('#prompt-input');
      await page.evaluate(()=>{
        Storage.prototype.setItem=()=>{throw new Error('Synthetic quota exceeded');};
      });
      await prompt.fill('Keep my unsaved draft');
      // A real keystroke supplies the browser activation required by beforeunload.
      await prompt.press('End');
      const url=page.url();
      const dialogs=[];
      page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss();});
      await chord(page,'n');
      await page.waitForFunction(()=>document.activeElement.id==='prompt-input');
      await page.locator('a.new-chat').click();
      assert.deepEqual(dialogs,['beforeunload','beforeunload']);
      assert.equal(page.url(),url);
      assert.equal(await prompt.inputValue(),'Keep my unsaved draft');
      assert.equal(await page.locator('#send-button').isEnabled(),true);
    });

    await scenario('in-flight guard preserves newer drafts, including the first-send transition',async(page,context)=>{
      await open(page,context);
      const prompt=page.locator('#prompt-input');
      let release,arrived;
      const held=new Promise(r=>{release=r;});
      const started=new Promise(r=>{arrived=r;});
      await page.route(base+'/',async r=>{
        if(r.request().method()!=='POST')return r.continue();
        arrived();await held;await r.continue();
      });
      await prompt.fill('Synthetic in-flight prompt');
      await prompt.press('Enter');
      await started;
      try {
        await prompt.fill('Newer draft while sending');
        for(const key of ['n','u','j']){
          const handled=await page.evaluate(key=>{
            const e=new KeyboardEvent('keydown',{key,altKey:true,bubbles:true,cancelable:true});
            document.activeElement.dispatchEvent(e);return e.defaultPrevented;
          },key);
          assert.equal(handled,false);
        }
        assert.equal(page.url(),base+'/');
      } finally {release();}
      await page.getByText('browser reply',{exact:true}).waitFor();
      const created=page.url();
      assert.match(created,/conversation_id=/);
      assert.equal(await prompt.inputValue(),'Newer draft while sending');
      await page.reload();
      assert.equal(await prompt.inputValue(),'Newer draft while sending');
      await chord(page,'n');await page.waitForURL(base+'/');
      assert.equal(await prompt.inputValue(),'');
      await page.goto(created);
      assert.equal(await prompt.inputValue(),'Newer draft while sending');
    });
    await scenario('account changes isolate drafts and logout removes only active account drafts',async(page,context)=>{
      await open(page,context);
      const prompt=page.locator('#prompt-input');
      await prompt.fill('First account New Chat draft');
      await page.goto(base+'/?conversation_id=1');
      await prompt.fill('First account saved-chat draft');
      await page.evaluate(()=>sessionStorage.setItem('chat-recovery-1','{}'));
      await context.clearCookies();
      await page.goto(base+'/register');
      await page.locator('[name=username]').fill('Synthetic draft account');
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/login');
      await page.locator('[name=username]').fill('Synthetic draft account');
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      assert.equal(await prompt.inputValue(),'');
      assert.equal(await page.locator('.recovery-notice').count(),0);
      const accountId=await page.locator('#prompt-form').getAttribute('data-recovery-user');
      assert.notEqual(accountId,'1');
      await prompt.fill('Second account draft');
      await page.evaluate(id=>sessionStorage.setItem('chat-recovery-'+id,'{}'),accountId);
      await page.locator('#account-trigger').click();
      await page.locator('form[action="/logout"] button').click();await page.waitForURL(base+'/login');
      assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage).sort()),
        ['chat-draft-v1:1:1','chat-draft-v1:1:new','chat-recovery-1',
          'tarvx-welcome-v1:1','tarvx-welcome-v1:'+accountId].sort());
      // Feature 6 keeps separate account-scoped greeting queues across logout.
      // They must not contain either user's draft/recovery data.
      for(const id of ['1',accountId]) {
        assert.deepEqual(await page.evaluate(value=>JSON.parse(sessionStorage.getItem('tarvx-welcome-v1:'+value)),id),
          {fingerprint:'[]',current:'What can I help you with?',queue:[]});
      }
      await page.locator('[name=username]').fill('Account 1');
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      assert.equal(await prompt.inputValue(),'First account New Chat draft');
    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
