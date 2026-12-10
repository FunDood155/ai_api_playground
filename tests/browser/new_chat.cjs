/* Optional new-chat UI checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; no new dependencies required.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const STARTER_SNIPPETS=[
  [
    "Explain a topic",
    "Explain [topic] in clear, simple terms, step by step, with an everyday example. The bracketed topic is an editable placeholder, not a real topic. If the topic is missing, ask only which topic I mean; otherwise explain it directly."
  ],
  [
    "Help me code",
    "Help me [write/debug/explain] code in [language or framework] for [task, code, or error]. The bracketed parts are editable placeholders, not answers. If essential details are missing, ask only for the missing information, especially the code and error message when debugging. Otherwise help immediately with a useful solution."
  ],
  [
    "Compare options",
    "Compare [option A] and [option B] on their features, strengths, weaknesses, trade-offs and best use cases. Recommend which is better depending on needs. These bracketed options are placeholders, not actual choices. If one or both options are missing, ask only for them; if both are filled, compare them immediately without asking their names again."
  ],
  [
    "Create a plan",
    "Create a practical [duration] plan to learn or achieve [topic or goal], with milestones, manageable steps and a realistic schedule. The bracketed parts are placeholders. If the duration or goal is missing, ask only for what is missing; otherwise give the plan directly."
  ]
];
async function main() {
  let chromium;
  try {({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'));}
  catch (_) {console.error('NOT RUN: existing Playwright module required.');return 2;}
  const server=spawn(process.env.TEST_PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-u',path.join(__dirname,'server.py'),'--regeneration'],{stdio:['ignore','pipe','pipe']});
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
      if(process.env.TOUR_CASE_FILTER&&!name.includes(process.env.TOUR_CASE_FILTER))return;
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
    async function firstPlaceholder(input,prompt,slot) {
      const selection=await input.evaluate(e=>({start:e.selectionStart,end:e.selectionEnd,text:e.value.slice(e.selectionStart,e.selectionEnd)}));
      assert.deepEqual(selection,{start:prompt.indexOf(slot),end:prompt.indexOf(slot)+slot.length,text:slot});
    }
    async function minimalRecovery(page) {
      const notice=page.locator('.recovery-notice');
      await notice.getByRole('button',{name:'Start fresh',exact:true}).waitFor();
      assert.equal(await notice.count(),1);
      assert.equal(await page.locator('.error-message').count(),0);
      assert.match(await notice.locator('.recovery-compact-status').textContent(),/Send is locked/);
      assert.equal(await notice.getByText(/Check Recent conversations/).count(),0);
      assert.deepEqual(await notice.getByRole('button').allTextContents(),['Start fresh']);
      assert.equal(await notice.locator('details').count(),0);
      for(const name of ['Refresh chat','Try again','Close','Check Recent']) {
        assert.equal(await notice.getByRole('button',{name,exact:true}).count(),0);
      }
      assert.equal(await page.locator('#conversation-id').inputValue(),'');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
    }
    async function fits(page) {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page has horizontal overflow');
      for(const selector of ['#prompt-form','#prompt-input','#model-selector','#send-button']) {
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
      assert.ok(Math.abs(alignment.expected-alignment.actual)<3,'composer box is not centered in usable chat area '+JSON.stringify(alignment));
      assert.ok(alignment.greetingBottom<=alignment.boxTop+1,'welcome text overlaps composer');
    }
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [320,390,1366]) {
      await scenario(theme+' compact composer and Tools settings '+width,async(page,context)=>{
        await open(page,context);await page.locator('html').evaluate((n,t)=>n.dataset.theme=t,theme);
        assert.equal(await page.locator('#prompt-form #fallback-settings, #fallback-settings-toggle').count(),0);
        assert.equal(await page.locator('#model-selector').isVisible(),true);await fits(page);
        await page.locator('#model-info-toggle').click();assert.equal(await page.locator('#model-description').isVisible(),true);
        await page.locator('#prompt-input').fill('Keep draft through global settings');
        const height=await page.locator('.prompt-composer').evaluate(n=>n.offsetHeight);
        await page.keyboard.press('Alt+r');await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor({state:'visible'});
        await page.getByRole('radio',{name:'Custom',exact:true}).check();
        const backup = page.locator('#fallback-first');
        if(await backup.isHidden())await page.locator('#fallback-add-backup').click();
        const chosen = await backup.inputValue()==='gemini-3.8-flash'?'gemini-3.5-flash-lite':'gemini-3.8-flash';
        await backup.selectOption(chosen);
        assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'dirty');
        await page.keyboard.press('Escape');
        await page.locator('#tools-window').waitFor({state:'hidden'});
        assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'saved');
        assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft through global settings');
        assert.equal(await page.locator('.prompt-composer').evaluate(n=>n.offsetHeight),height);await fits(page);
        await page.reload();assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');
        assert.equal(await backup.inputValue(),chosen);
      },{viewport:{width,height:844},reducedMotion:'reduce'});
    }
    await scenario('first real fake-backed send preserves compact composer without reload',async(page,context)=>{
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
      assert.ok((await page.locator('#prompt-input').boundingBox()).y <
                (await page.locator('.composer-control-row').boundingBox()).y);
      assert.equal(await page.locator('#model-info-toggle').isVisible(),true);
      assert.equal(await page.locator('#model-description').isVisible(),true);
      assert.equal(await page.locator('.composer-hint').isVisible(),false);
      assert.equal(await page.locator('#fallback-settings-toggle').count(),0);
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
      const id=await page.locator('#conversation-id').inputValue();assert.ok(id);
      await page.reload();assert.equal(await page.locator('#conversation-id').inputValue(),id);
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
    },{viewport:{width:390,height:844}});
    for(const mode of ['failed','unknown','network','html']) {
      await scenario('first '+mode+' send keeps draft, busy lock and recovery',async(page,context)=>{
        await open(page,context);let calls=0,release,arrived;
        if(mode==='failed') {
          const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
          const settings=await (await page.request.get(base+'/models/settings')).json();
          const saved=await page.request.post(base+'/models/settings',{
            headers:{'X-CSRF-Token':csrf},
            data:{primary:settings.primary,mode:'off',backups:[],max_attempts:3,
              revision:settings.revision,key_revision:settings.key_revision,confirmed_models:[settings.primary]}
          });
          assert.equal(saved.status(),200);
          await page.reload();
          assert.equal((await page.request.post(base+'/__test__/regeneration',{
            form:{failed:'1',csrf_token:csrf}
          })).status(),204);
        }
        const prompt=mode==='network'?STARTER_SNIPPETS[0][1]:'Synthetic unsaved first prompt';
        const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
        await page.route(base+'/',async route=>{
          if(route.request().method()!=='POST')return route.continue();
          calls++;arrived();await gate;
          if(mode==='network')return route.abort();
          if(mode==='html')return route.fulfill({status:502,contentType:'text/html',body:'Synthetic gateway error'});
          if(mode==='failed')return route.continue();
          return route.fulfill({status:503,json:{outcome:'unknown',retry_allowed:false,error:'Synthetic unknown'}});
        });
        try {
          if(mode==='network')await page.getByRole('button',{name:/^Explain a topic/}).click();
          else await page.locator('#prompt-input').fill(prompt);
          await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});await started;
          assert.equal(calls,1);assert.equal(await page.locator('#send-button').isDisabled(),true);
          assert.equal(await page.locator('#model-selector').isDisabled(),true);
          assert.equal(await page.locator('.empty-state').count(),0);
          assert.equal(await page.locator('#model-info-toggle').isVisible(),true);
          assert.equal(await page.locator('#model-description').isVisible(),false);
          release();await page.waitForSelector('.error-message, .recovery-notice');
          await page.waitForFunction(()=>document.querySelector('#loading').style.display==='none');
          assert.equal(await page.locator('#prompt-input').inputValue(),prompt);
          assert.equal(await page.locator('#model-selector').isDisabled(),false);
          if(mode==='failed') {
            const retry=page.locator('.retry-button');
            assert.equal(await retry.count(),1);
            await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);
            assert.equal(await retry.isEnabled(),true);
            const id=await page.locator('#conversation-id').inputValue();
            assert.match(id,/^[1-9]\d*$/);
            await retry.click();
            await page.locator('.ai-message').waitFor();
            assert.equal(await page.locator('#conversation-id').inputValue(),id);
            assert.equal(calls,2);
          } else {
            assert.equal(await page.locator('.error-message').count(),0);
            await minimalRecovery(page);
            await page.reload();assert.equal(calls,1);
            assert.equal(await page.locator('#prompt-input').inputValue(),prompt);
            assert.equal(await page.locator('#send-button').isDisabled(),true);
            await fits(page);
            await minimalRecovery(page);
            await page.locator('#prompt-input').press('Enter');
            await page.keyboard.press('Alt+Enter');
            await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});
            await page.locator('#send-button').evaluate(b=>{b.disabled=false;b.click();});
            await page.waitForTimeout(75);
            assert.equal(calls,1,'uncertain New Chat must not be resubmitted');
            assert.equal(await page.locator('#prompt-input').inputValue(),prompt);
          }
        } finally {release();}
      },{viewport:{width:320,height:844},reducedMotion:'reduce'});
    }
    for(const mode of ['network','html','unknown']) {
      await scenario(mode+' interrupted New Chat can explicitly start fresh without losing other drafts',async(page,context)=>{
        await open(page,context);
        const input=page.locator('#prompt-input');
        await page.goto(base+'/?conversation_id=1');
        await input.fill('Independent conversation draft');
        await page.goto(base+'/new-chat');
        await input.fill('Ordinary unsent New Chat draft');
        await page.reload();
        assert.equal(await input.inputValue(),'Ordinary unsent New Chat draft');
        await page.goto(base+'/?conversation_id=1');
        await page.goto(base+'/new-chat');
        assert.equal(await input.inputValue(),'Ordinary unsent New Chat draft');
        let posts=0,release,arrived;
        const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
        page.on('request',r=>{if(r.method()==='POST')posts++;});
        await page.route(base+'/',async route=>{
          if(route.request().method()!=='POST')return route.continue();
          arrived();await gate;
          if(mode==='network')return route.abort();
          return route.fulfill(mode==='html'?{status:502,contentType:'text/html',body:'Synthetic gateway'}:
            {status:503,contentType:'application/json',body:JSON.stringify({outcome:'unknown',retry_allowed:false})});
        });
        const original='Interrupted first submission';
        await input.fill(original);
        await input.press('Enter');await started;
        assert.equal(await page.getByRole('button',{name:'Start fresh',exact:true}).count(),0);
        await page.locator('#prompt-form').evaluate(f=>f.requestSubmit());
        release();
        const fresh=page.getByRole('button',{name:'Start fresh',exact:true});
        await fresh.waitFor();
        await input.fill('A newer local draft');
        await page.goto(base+'/new-chat');
        await fresh.waitFor();
        assert.equal(await input.inputValue(),'A newer local draft');
        await minimalRecovery(page);
        assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:new')).submitted),original);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        const stored=await page.evaluate(()=>sessionStorage.getItem('chat-draft-v1:1:new'));
        if(mode==='network'){await fresh.focus();await page.keyboard.press('Enter');}
        else if(mode==='html')await fresh.tap();
        else await fresh.click();
        const dialog=page.getByRole('dialog',{name:'Start fresh?'});
        await dialog.waitFor();
        assert.match(await dialog.innerText(),/may have reached the server/);
        assert.match(await dialog.innerText(),/does not delete a saved conversation, stop Gemini, or undo usage/);
        assert.equal(await dialog.getByRole('button',{name:'Cancel'}).evaluate(e=>e===document.activeElement),true);
        await fits(page);
        const box=await dialog.boundingBox();
        assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=320&&box.y+box.height<=844);
        await page.keyboard.press('Enter');
        await dialog.waitFor({state:'hidden'});
        assert.equal(await input.inputValue(),'A newer local draft');
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('chat-draft-v1:1:new')),stored);
        await page.reload();await fresh.waitFor();
        assert.equal(await input.inputValue(),'A newer local draft');
        // A late legacy record for this same New Chat must be retired too.
        await page.evaluate(()=>sessionStorage.setItem('chat-recovery-1',JSON.stringify({id:'',unknown:true,text:'Legacy abandoned draft'})));
        await fresh.click();await dialog.waitFor();
        const confirm=dialog.getByRole('button',{name:'Start fresh',exact:true});
        await Promise.all([page.waitForEvent('load'),mode==='html'?confirm.tap():confirm.click()]);
        await page.locator('.empty-state').waitFor();
        assert.equal(await input.inputValue(),'');
        assert.equal(await page.locator('#conversation-id').inputValue(),'');
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('chat-draft-v1:1:new')),null);
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('chat-recovery-1')),null);
        await page.reload();assert.equal(await input.inputValue(),'');
        await page.goto(base+'/?conversation_id=1');
        assert.equal(await input.inputValue(),'Independent conversation draft');
        await page.goto(base+'/new-chat');
        assert.equal(await input.inputValue(),'');
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(posts,1,'Start fresh and navigation must not replay or mutate server data');
      },{viewport:{width:320,height:844},hasTouch:mode==='html',isMobile:mode==='html'});
    }

    await scenario('Start fresh retains recovery when storage cannot be cleared and rejects stale confirmation',async(page,context)=>{
      await open(page,context);
      let posts=0;
      await page.route(base+'/',route=>{
        if(route.request().method()!=='POST')return route.continue();
        posts++;return route.abort();
      });
      const input=page.locator('#prompt-input');
      await input.fill('Storage recovery draft');await input.press('Enter');
      const fresh=page.getByRole('button',{name:'Start fresh',exact:true});
      await fresh.waitFor();
      const dialog=page.getByRole('dialog',{name:'Start fresh?'});
      for(const mode of ['throw','noop','unavailable']) {
        await page.evaluate(mode=>{
          window.savedRemove=Storage.prototype.removeItem;
          window.savedGet=Storage.prototype.getItem;
          window.savedSet=Storage.prototype.setItem;
          if(mode==='unavailable') {
            Storage.prototype.getItem=Storage.prototype.setItem=function(){throw new Error('Synthetic storage denial');};
          }
          Storage.prototype.removeItem=function(key){
            if(key==='chat-draft-v1:1:new'){
              if(mode==='throw')throw new Error('Synthetic storage denial');
              return;
            }
            return window.savedRemove.call(this,key);
          };
        },mode);
        await fresh.click();await dialog.getByRole('button',{name:'Start fresh',exact:true}).click();
        await page.getByText(/Couldn't clear this recovery/).waitFor();
        assert.equal(await input.inputValue(),'Storage recovery draft');
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal(await page.locator('.recovery-notice').count(),1);
        await page.evaluate(()=>{
          Storage.prototype.removeItem=window.savedRemove;
          Storage.prototype.getItem=window.savedGet;
          Storage.prototype.setItem=window.savedSet;
          document.querySelector('#prompt-input').dispatchEvent(new Event('input',{bubbles:true}));
        });
        await page.reload();await fresh.waitFor();
      }
      await fresh.click();await dialog.waitFor();
      await page.evaluate(()=>{
        const input=document.querySelector('#prompt-input');
        input.value='New text while confirmation was pending';input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await dialog.getByRole('button',{name:'Start fresh',exact:true}).click();
      assert.equal(await input.inputValue(),'New text while confirmation was pending');
      assert.equal(await page.locator('.recovery-notice').count(),1);
      // Simulate a restored cached New Chat document: reload current storage,
      // rather than letting old JavaScript rewrite an abandoned slot.
      await page.evaluate(()=>{
        window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
        sessionStorage.removeItem('chat-draft-v1:1:new');
        document.querySelector('#prompt-input').dispatchEvent(new Event('input',{bubbles:true}));
      });
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('chat-draft-v1:1:new')),null);
      await Promise.all([page.waitForEvent('load'),page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))]);
      assert.equal(await input.inputValue(),'');
      assert.equal(await page.locator('.recovery-notice').count(),0);
      assert.equal(posts,1);
    });

    await scenario('legacy New Chat review tokens cannot expose resubmission controls',async(page,context)=>{
      await open(page,context);
      let posts=0;
      page.on('request',r=>{if(r.method()==='POST')posts++;});
      const token='d8570c6b-539f-4996-ad85-2fe1fd9b8175';
      for(const key of ['chat-draft-v1:1:new','chat-recovery-1']) {
        await page.evaluate(({key,token})=>sessionStorage.setItem(key,JSON.stringify({
          id:'',text:'Synthetic legacy recovery',submitted:'Original uncertain submission',unknown:true,refreshToken:token
        })),{key,token});
        await page.goto(base+'/?_chat_recovery='+token);
        await minimalRecovery(page);
        await page.locator('#prompt-input').press('Enter');
        await page.keyboard.press('Alt+Enter');
        await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});
        await page.locator('#send-button').evaluate(b=>{b.disabled=false;b.click();});
        await page.evaluate(()=>{
          const user=document.createElement('div');user.className='user-message';
          const text=document.createElement('p');text.textContent='Stale failed prompt';
          const retry=document.createElement('button');retry.type='button';retry.className='retry-button';
          user.append(text,retry);document.querySelector('.chat').append(user);retry.click();
        });
        await page.waitForTimeout(75);
        assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic legacy recovery');
        assert.equal(posts,0);
        await page.reload();await minimalRecovery(page);
        await page.getByRole('button',{name:'Start fresh',exact:true}).click();
        await Promise.all([page.waitForEvent('load'),page.getByRole('dialog',{name:'Start fresh?'}).getByRole('button',{name:'Start fresh',exact:true}).click()]);
        assert.equal(await page.locator('#prompt-input').inputValue(),'');
        assert.equal(await page.locator('.recovery-notice').count(),0);
      }
      assert.equal(posts,0);
    });

    await scenario('refresh during first send preserves the saved Recent conversation without duplication',async(page,context)=>{
      await open(page,context);
      let release,arrived,finished,posts=0,forwards=0,saved;
      const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;}),done=new Promise(r=>{finished=r;});
      const prompt='Synthetic saved first send with a lost response';
      page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
      await page.route(base+'/',async route=>{
        if(route.request().method()!=='POST')return route.continue();
        forwards++;
        const response=await route.fetch();
        saved=await response.json();arrived();await gate;
        try {await route.fulfill({response});} catch (_) { /* Reload abandoned this browser fetch. */ }
        finally {finished();}
      });
      try {
        await page.locator('#prompt-input').fill(prompt);
        await page.locator('#prompt-input').press('Enter');await started;
        assert.equal(saved.outcome,'saved');assert.ok(saved.conversation_id);
        assert.equal(await page.locator('#conversation-id').inputValue(),'');
        await page.reload();await minimalRecovery(page);
        assert.equal(await page.locator('#prompt-input').inputValue(),prompt);
        const row=page.locator('#recent-conversations .conversation-item[data-conversation-id="'+saved.conversation_id+'"]');
        assert.equal(await row.count(),1);
        await row.locator('.conversation-row > a').click();
        await page.waitForURL(url=>url.searchParams.get('conversation_id')===String(saved.conversation_id));
        assert.equal(await page.locator('.user-message p').textContent(),prompt);
        assert.ok((await page.locator('.ai-message').textContent()).includes('browser reply'));
        const originalMessages=await page.locator('.message').allTextContents();
        await page.goto(base+'/new-chat');await minimalRecovery(page);
        await page.getByRole('button',{name:'Start fresh',exact:true}).click();
        await Promise.all([page.waitForEvent('load'),page.getByRole('dialog',{name:'Start fresh?'}).getByRole('button',{name:'Start fresh',exact:true}).click()]);
        release();await done;
        await page.reload();
        assert.equal(await page.locator('#prompt-input').inputValue(),'');
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(await row.count(),1,'the saved conversation must survive local abandonment');
        await row.locator('.conversation-row > a').click();
        await page.waitForURL(url=>url.searchParams.get('conversation_id')===String(saved.conversation_id));
        assert.deepEqual(await page.locator('.message').allTextContents(),originalMessages);
        assert.equal(posts,1);assert.equal(forwards,1);
      } finally {release();}
    });

    await scenario('a departed New Chat ignores a late first-send success before restoring recovery',async(page,context)=>{
      await open(page,context);
      let release,arrived,posts=0;
      const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
      await page.route(base+'/',async route=>{
        if(route.request().method()!=='POST')return route.continue();
        posts++;arrived();await gate;
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
          outcome:'saved',is_new_conversation:true,conversation_id:777,ai_message:'Synthetic late response'
        })});
      });
      await page.locator('#prompt-input').fill('Synthetic departed submission');
      await page.locator('#prompt-input').press('Enter');await started;
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
      const response=page.waitForResponse(r=>r.request().method()==='POST');
      release();await response;
      await page.waitForTimeout(75);
      assert.equal(await page.locator('#conversation-id').inputValue(),'');
      assert.equal(await page.getByText('Synthetic late response',{exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:new')).unknown),true);
      await Promise.all([page.waitForEvent('load'),page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))]);
      const fresh=page.getByRole('button',{name:'Start fresh',exact:true});await fresh.waitFor();
      assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic departed submission');
      await fresh.click();
      await Promise.all([page.waitForEvent('load'),page.getByRole('dialog',{name:'Start fresh?'}).getByRole('button',{name:'Start fresh',exact:true}).click()]);
      await page.reload();
      assert.equal(await page.locator('#prompt-input').inputValue(),'');
      assert.equal(await page.locator('.recovery-notice').count(),0);
      assert.equal(posts,1);
    });

    await scenario('known conversation IDs keep their recovery and confirmed first failures retain Retry',async(page,context)=>{
      await open(page,context);await page.goto(base+'/?conversation_id=1');let posts=0,unknown=true;
      await page.route(base+'/',route=>{
        if(route.request().method()!=='POST')return route.continue();
        posts++;
        if(posts>2)return route.continue();
        return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({
          outcome:unknown?'unknown':'failed',conversation_id:1,retry_allowed:!unknown,
          user_message:'Known saved first prompt',is_new_conversation:!unknown,error:'Synthetic result'
        })});
      });
      const input=page.locator('#prompt-input');
      await input.fill('Known saved first prompt');await input.press('Enter');
      await page.getByRole('button',{name:'Refresh chat',exact:true}).waitFor();
      assert.equal(await page.locator('#conversation-id').inputValue(),'1');
      assert.equal(await page.getByRole('button',{name:'Start fresh',exact:true}).isVisible(),false);
      await page.reload();
      assert.equal(await page.locator('.recovery-notice').count(),1);
      assert.equal(await page.getByRole('button',{name:'Start fresh',exact:true}).isVisible(),false);
      await page.goto(base+'/new-chat');assert.equal(await input.inputValue(),'');
      unknown=false;
      await input.fill('Known saved first prompt');await input.press('Enter');
      const retry=page.locator('.retry-button').last();await retry.waitFor();
      await page.waitForFunction(()=>!document.querySelector('.retry-button')?.disabled);
      assert.equal(await page.locator('.recovery-notice').count(),0);
      await retry.click();
      await page.waitForFunction(()=>document.querySelector('#prompt-input').value==='');
      assert.equal(posts,3);
      assert.equal(await page.locator('.recovery-notice').count(),0);
    });

    await scenario('populated conversation uses shared compact controls without empty-page centering',async(page,context)=>{
      await open(page,context);await page.goto(base+'/?conversation_id=1');
      assert.equal(await page.locator('.empty-state').count(),0);
      assert.equal(await page.locator('#model-info-toggle').isVisible(),true);
      assert.equal(await page.locator('#model-description').isVisible(),false);
      assert.equal(await page.locator('.composer-hint').isVisible(),false);
      assert.equal(await page.locator('.prompt-composer').evaluate(e=>getComputedStyle(e).display),'grid');
      assert.equal(await page.locator('.chat-main').evaluate(e=>getComputedStyle(e).display),'grid');
      const bounds=await page.locator('#prompt-form').boundingBox();
      assert.ok(bounds.y+bounds.height<=768 && bounds.y+bounds.height>=730);
      assert.equal(await page.locator('.chat').evaluate(e=>getComputedStyle(e).overflowY),'auto');
      assert.ok((await page.locator('#prompt-input').boundingBox()).y <
                (await page.locator('.composer-control-row').boundingBox()).y);
      assert.equal(await page.locator('#fallback-settings-toggle').count(),0);
    });
    await scenario('four smart starter snippets select placeholders and preserve drafts without sending',async(page,context)=>{
      await open(page,context);
      const cards=page.locator('.starter-prompts button'), input=page.locator('#prompt-input');
      const send=page.locator('#send-button');
      const expected=STARTER_SNIPPETS;
      const firstSlots=['[topic]','[write/debug/explain]','[option A]','[duration]'];
      await input.evaluate(e=>{window.starterInputEvents=0;e.addEventListener('input',()=>window.starterInputEvents++);});
      let posts=0;const native=[];
      page.on('dialog',d=>{native.push(d.type());return d.dismiss();});
      const confirmation=page.getByRole('dialog',{name:'Replace draft?'});
      page.on('request',r=>{if(r.method()==='POST')posts++;});
      assert.equal(await cards.count(),4);
      assert.deepEqual(await cards.locator('strong').allTextContents(),expected.map(([label])=>label));
      assert.deepEqual(await cards.locator('.starter-card-copy > span').allTextContents(),['Understand anything, step by step','Write, explain or debug code','Explore differences and trade-offs','Build a practical learning roadmap']);
      assert.equal(await cards.locator('svg[aria-hidden="true"]').count(),4);
      const model=await page.locator('#model-selector').inputValue();
      const fallback=await page.locator('#fallback-mode').inputValue();
      for (const [i,[label,prompt]] of expected.entries()) {
        assert.match(prompt,/placeholder/);assert.match(prompt,/If .*missing/);
        assert.match(prompt,/otherwise|if both are filled/i);
        assert.equal((prompt.match(/\[[^\]]+\]/g)||[]).length,[1,3,2,2][i]);
        const card=page.getByRole('button',{name:new RegExp('^'+label)});
        assert.equal(await card.getAttribute('type'),'button');
        if(i===0){await card.focus();await page.keyboard.press('Enter');}
        else await card.click();
        assert.equal(await input.inputValue(),prompt);
        await firstPlaceholder(input,prompt,firstSlots[i]);
        assert.equal(await input.evaluate(e=>e===document.activeElement),true);
        assert.equal(await send.isEnabled(),true);
        assert.equal(await confirmation.isVisible(),false);
      }
      assert.equal(await page.evaluate(()=>window.starterInputEvents),4);
      await page.reload();assert.equal(await input.inputValue(),'');
      await cards.first().click();assert.equal(await input.inputValue(),expected[0][1]);
      // Clicking an identical suggestion does not duplicate or confirm, and reselects its first slot.
      await cards.first().click();await firstPlaceholder(input,expected[0][1],firstSlots[0]);
      assert.equal(await input.inputValue(),expected[0][1]);
      assert.equal(await input.evaluate(e=>e===document.activeElement),true);
      const edited=expected[0][1]+' ';
      await input.fill(edited);
      await cards.last().click();
      await confirmation.waitFor();
      assert.equal(await confirmation.getByRole('button',{name:'Cancel'}).evaluate(e=>e===document.activeElement),true);
      await page.keyboard.press('Enter');
      await confirmation.waitFor({state:'hidden'});
      assert.equal(await input.inputValue(),edited);
      await page.reload();assert.equal(await input.inputValue(),edited);
      const draft='  Restore my draft exactly\nincluding spaces.  ';
      await input.fill(draft);await page.reload();assert.equal(await input.inputValue(),draft);
      await cards.first().click();
      await confirmation.getByRole('button',{name:'Cancel'}).click();
      assert.equal(await input.inputValue(),draft);
      await cards.first().click();
      await confirmation.getByRole('button',{name:'Replace'}).click();
      await page.waitForFunction(value=>document.querySelector('#prompt-input').value===value,expected[0][1]);
      await firstPlaceholder(input,expected[0][1],firstSlots[0]);
      assert.deepEqual(native,[]);
      assert.equal(await page.locator('#model-selector').inputValue(),model);
      assert.equal(await page.locator('#fallback-mode').inputValue(),fallback);
      await page.goto(base+'/?conversation_id=1');assert.equal(await cards.count(),0);
      await page.goto(base+'/new-chat');assert.equal(await input.inputValue(),'');
      await cards.first().click();
      assert.equal(await page.locator('#conversation-id').inputValue(),'');
      assert.equal(await page.locator('.message').count(),0);
      assert.equal(posts,0);

      await input.press('Enter');
      await page.getByText('browser reply',{exact:true}).waitFor();
      assert.equal(await cards.count(),0);
      assert.equal(await input.inputValue(),'');
      assert.equal(await page.locator('.user-message p').textContent(),expected[0][1]);
      await page.goto(base+'/new-chat');assert.equal(await input.inputValue(),'');
    });

    await scenario('typing replaces the selected slot, preserves remaining fields and protects partially edited snippets',async(page,context)=>{
      await open(page,context);const cards=page.locator('.starter-prompts button'),input=page.locator('#prompt-input');
      let posts=0;page.on('request',r=>{if(r.method()==='POST')posts++;});
      const replacements=['photosynthesis','debug','SQLite','six weeks'];
      const slots=['[topic]','[write/debug/explain]','[option A]','[duration]'];
      for(let i=0;i<4;i++){
        await input.fill('');await cards.nth(i).click();await firstPlaceholder(input,STARTER_SNIPPETS[i][1],slots[i]);
        await page.keyboard.insertText(replacements[i]);
        const edited=STARTER_SNIPPETS[i][1].replace(slots[i],replacements[i]);
        assert.equal(await input.inputValue(),edited);
        const remaining=edited.match(/\[[^\]]+\]/g)||[];assert.equal(remaining.length,[0,2,1,1][i]);
        await cards.nth((i+1)%4).click();const confirm=page.getByRole('dialog',{name:'Replace draft?'});
        await confirm.waitFor();await confirm.getByRole('button',{name:'Cancel',exact:true}).click();
        assert.equal(await input.inputValue(),edited);await page.reload();assert.equal(await input.inputValue(),edited);
      }
      assert.equal(posts,0);assert.equal(await page.locator('#conversation-id').inputValue(),'');
    });
    await scenario('late replacement confirmation never overwrites a newer draft',async(page,context)=>{
      await open(page,context);const input=page.locator('#prompt-input');
      await input.fill('Earlier draft');await page.locator('.starter-prompts button').first().click();
      const confirm=page.getByRole('dialog',{name:'Replace draft?'});await confirm.waitFor();
      const newer='  Newer draft\nkeep every byte.  ';
      await input.evaluate((e,value)=>{e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));},newer);
      await confirm.getByRole('button',{name:'Replace',exact:true}).click();await confirm.waitFor({state:'hidden'});
      assert.equal(await input.inputValue(),newer);await page.reload();assert.equal(await input.inputValue(),newer);
    });
    await scenario('unsupported native selection keeps the snippet editable and focused',async(page,context)=>{
      await open(page,context);const input=page.locator('#prompt-input');
      await input.evaluate(e=>{e.setSelectionRange=()=>{throw Error('Synthetic selection unsupported');};});
      await page.locator('.starter-prompts button').first().click();
      assert.equal(await input.inputValue(),STARTER_SNIPPETS[0][1]);
      assert.equal(await input.evaluate(e=>e===document.activeElement),true);
      assert.equal(await page.locator('#send-button').isEnabled(),true);
    });
    for(const complete of [false,true])await scenario((complete?'filled':'partially unfilled')+' comparison keeps normal keyboard editing and manual Send',async(page,context)=>{
      await open(page,context);const input=page.locator('#prompt-input');
      let posts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
      await page.getByRole('button',{name:/^Compare options/}).click();
      await firstPlaceholder(input,STARTER_SNIPPETS[2][1],'[option A]');await page.keyboard.insertText('SQLite');
      let expected=STARTER_SNIPPETS[2][1].replace('[option A]','SQLite');
      assert.equal(await input.inputValue(),expected);assert(expected.includes('[option B]'));
      assert.match(expected,/If one or both options are missing, ask only for them/);
      assert.equal(await page.locator('#send-button').isEnabled(),true);assert.equal(posts,0);
      if(complete){
        await input.evaluate(e=>{const start=e.value.indexOf('[option B]');e.setSelectionRange(start,start+'[option B]'.length);});
        await page.keyboard.insertText('PostgreSQL');expected=expected.replace('[option B]','PostgreSQL');
        assert.equal(await input.inputValue(),expected);assert(!expected.match(/\[[^\]]+\]/));
        assert.match(expected,/if both are filled, compare them immediately without asking their names again/);
        await input.press('Tab');assert.notEqual(await page.evaluate(()=>document.activeElement.id),'prompt-input');
        assert.equal(await input.inputValue(),expected);await input.focus();
        await input.evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));
        await input.press('Shift+Enter');assert.equal(await input.inputValue(),expected+'\n');
        assert.equal(posts,0);assert.equal(await page.locator('.message').count(),0);
      }
      await input.press('Enter');await page.getByText('browser reply',{exact:true}).waitFor();
      assert.equal(posts,1);assert.equal(await page.locator('.user-message p').textContent(),expected);
    });

    await scenario('identical authored starter and edit-return-to-template remain durable',async(page,context)=>{
      await open(page,context);const input=page.locator('#prompt-input'),cards=page.locator('.starter-prompts button');
      await input.fill(STARTER_SNIPPETS[0][1]);await page.reload();
      assert.equal(await input.inputValue(),STARTER_SNIPPETS[0][1]);
      await cards.first().click();
      await page.getByRole('dialog',{name:'Replace draft?'}).getByRole('button',{name:'Replace',exact:true}).click();
      await input.press('End');await input.press('Space');await input.press('Backspace');
      await page.reload();assert.equal(await input.inputValue(),STARTER_SNIPPETS[0][1]);
      await cards.last().click();assert.equal(await page.getByRole('dialog',{name:'Replace draft?'}).isVisible(),true);
    });
    await scenario('no-op storage blocks first generation before dispatch',async(page,context)=>{
      await open(page,context);let posts=0;
      page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
      await page.evaluate(()=>{Storage.prototype.setItem=function(){};});
      await page.locator('#prompt-input').fill('Keep this unprotected draft');
      await page.locator('#prompt-form').evaluate(f=>f.requestSubmit());
      await page.waitForTimeout(250);
      assert.equal(posts,0);assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this unprotected draft');
      assert.equal(await page.locator('.chat-send-error').isVisible(),true);
    });
    await scenario('identified first-send recovery stays compact while submitted snippet stays locked and durable',async(page,context)=>{
      await open(page,context);await page.clock.install({time:new Date('2026-11-18T00:00:00Z')});
      await page.clock.pauseAt(new Date('2026-11-18T00:00:01Z'));let posts=0;
      await page.route(base+'/chat/new-request-status?*',r=>r.fulfill({json:{state:'pending'}}));
      await page.route(base+'/',r=>{
        if(r.request().method()!=='POST')return r.continue();posts++;return r.abort();
      });
      await page.locator('.starter-prompts button').first().click();
      await page.locator('#prompt-input').press('Enter');await page.locator('.confirmed-progress').waitFor();
      assert.equal(await page.locator('.recovery-alert').count(),0);
      assert.equal(await page.locator('.recovery-notice').isVisible(),false);
      await page.clock.fastForward(4900);assert.equal(await page.locator('.recovery-alert').count(),0);
      await page.clock.fastForward(300);assert.equal(await page.locator('.recovery-alert').count(),0);
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      const record=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:new')));
      assert.equal(record.submitted,STARTER_SNIPPETS[0][1]);assert.equal(record.unknown,true);
      assert.match(record.requestId,/^[0-9a-f-]{36}$/);assert.equal(record.notificationShown,false);
      await page.reload();await page.locator('.confirmed-progress').waitFor();assert.equal(await page.locator('.recovery-alert').count(),0);
      assert.equal(await page.locator('#prompt-input').inputValue(),STARTER_SNIPPETS[0][1]);
      assert.equal(posts,1);
    });
    for(const newer of [false,true])await scenario('lost first response recovers exact receipt '+(newer?'with newer draft':'without newer draft'),async(page,context)=>{
      await open(page,context);let posts=0,saved,rid,arrived,release;
      const started=new Promise(r=>{arrived=r;}),gate=new Promise(r=>{release=r;});
      await page.route(base+'/chat/new-request-status?*',r=>{
        assert.equal(new URL(r.request().url()).searchParams.get('request_id'),rid);
        return r.fulfill({json:saved?{state:'saved',conversation_id:String(saved.conversation_id),prompt_id:String(saved.user_message_id),view:'active'}:{state:'not_found'}});
      });
      await page.route(base+'/',async route=>{
        if(route.request().method()!=='POST')return route.continue();posts++;
        // Read the protected browser receipt; the Python tests separately exercise the real status endpoint.
        rid=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:new')).requestId);
        const response=await route.fetch();saved=await response.json();assert.equal(saved.outcome,'saved');
        arrived();await gate;try {await route.abort();} catch (_) {}
      });
      try {
        const input=page.locator('#prompt-input');await input.fill('One durable first request');await input.press('Enter');await started;
        if(newer)await input.fill('Independent newer draft');
        await page.reload();release();
        if(newer){
          const link=page.getByRole('link',{name:'Open saved conversation',exact:true});await link.waitFor();
          assert.equal(await input.inputValue(),'Independent newer draft');
          assert.equal(await page.locator('#conversation-id').inputValue(),'');
          await page.reload();await link.waitFor();assert.equal(await input.inputValue(),'Independent newer draft');
          await link.click();
        }
        await page.waitForURL(u=>u.searchParams.get('conversation_id')===String(saved.conversation_id));
        assert.equal(await page.locator('.user-message p').textContent(),'One durable first request');
        assert.equal(posts,1);
      } finally {release();}
    });
    await scenario('late read-only status cannot override explicit Start fresh',async(page,context)=>{
      await open(page,context);let entered,release;const started=new Promise(r=>{entered=r;}),gate=new Promise(r=>{release=r;});
      await page.route(base+'/',r=>r.request().method()==='POST'?r.abort():r.continue());
      await page.route(base+'/chat/new-request-status?*',async r=>{
        entered();await gate;try {await r.fulfill({json:{state:'saved',conversation_id:'1',prompt_id:'1',view:'active'}});} catch (_) {}
      });
      try {
        await page.locator('#prompt-input').fill('Abandon only local recovery');await page.locator('#prompt-input').press('Enter');
        await started;await page.getByRole('button',{name:'Start fresh',exact:true}).click();
        await Promise.all([page.waitForEvent('load'),page.getByRole('dialog',{name:'Start fresh?'}).getByRole('button',{name:'Start fresh',exact:true}).click()]);
        release();await page.waitForTimeout(100);
        assert.equal(await page.locator('#conversation-id').inputValue(),'');assert.equal(await page.locator('#prompt-input').inputValue(),'');
        assert.equal(await page.locator('.recovery-notice,.recovery-verified').count(),0);
      } finally {release();}
    });
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])await scenario(theme+' compact recovery keeps lock at all viewport widths',async(page,context)=>{
      await open(page,context);const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
      await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:csrf}});
      await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:new',JSON.stringify({id:'',text:'Legacy protected draft',submitted:'Legacy protected draft',unknown:true,notificationShown:true})));
      for(const [width,height] of [[320,640],[390,360],[1366,768],[1648,900]]){
        await page.setViewportSize({width,height});await page.goto(base+'/new-chat');await minimalRecovery(page);await fits(page);
        const fresh=page.getByRole('button',{name:'Start fresh',exact:true});await fresh.focus();
        assert.equal(await fresh.evaluate(e=>e===document.activeElement),true);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
      }
    });

    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await scenario(theme+' starter cards and Help/About fit desktop and mobile',async(page,context)=>{
        await open(page,context);
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        const saved=await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:csrf}});
        assert.equal(saved.status(),200);
        const dialog=page.getByRole('dialog',{name:'Help & About'});
        const account=page.locator('#account-trigger');
        const openHelp=async()=>{
          await account.click();
          await page.getByRole('button',{name:'Help & About',exact:true}).click();
          await dialog.waitFor();
          assert.equal(await page.evaluate(()=>window.tarvxConfirm({
            title:'Blocked test dialog',message:'Should not stack',confirmLabel:'Continue'
          })),false);
          assert.equal(await page.locator('dialog[open]').count(),1);
          assert.equal(await account.getAttribute('aria-expanded'),'false');
          assert.equal(await dialog.getByRole('button',{name:'Close'}).evaluate(e=>e===document.activeElement),true);
        };
        for(const [width,height] of [[1366,768],[390,theme==='graphite'?360:844],[320,844]]) {
          await page.setViewportSize({width,height});
          await page.goto(base+'/new-chat');
          assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
          const cards=page.locator('.starter-prompts button');
          assert.equal(await cards.count(),4);
          const positions=await cards.evaluateAll(ns=>ns.map(n=>({x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y})));
          if(width>480){assert(Math.abs(positions[0].y-positions[1].y)<=1);assert(positions[2].y>positions[0].y);}
          else{assert(positions.every(p=>Math.abs(p.x-positions[0].x)<=1));assert(positions[1].y>positions[0].y);}
          const cardBounds=await cards.evaluateAll(es=>es.map(e=>[e.getBoundingClientRect().left,e.getBoundingClientRect().right,e.scrollWidth,e.clientWidth]));
          const composer=await page.locator('#prompt-form').boundingBox();
          for(const [left,right,scrollWidth,clientWidth] of cardBounds) {
            assert.ok(left>=composer.x-1&&right<=composer.x+composer.width+1);
            assert.ok(scrollWidth<=clientWidth+1,'starter card content clips');
          }
          await page.locator('#send-button').scrollIntoViewIfNeeded();
          const send=await page.locator('#send-button').boundingBox();
          assert.ok(send.y>=0&&send.y+send.height<=height);
          await fits(page);
          const confirm=page.getByRole('dialog',{name:'Replace draft?'});
          const input=page.locator('#prompt-input');
          await input.fill('Synthetic theme draft');
          await cards.first().click();
          const confirmBox=await confirm.boundingBox();
          assert.ok(confirmBox.x>=0&&confirmBox.y>=0&&confirmBox.x+confirmBox.width<=width&&confirmBox.y+confirmBox.height<=height);
          assert.equal(await confirm.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
          assert.equal(await confirm.evaluate(e=>getComputedStyle(e).backgroundColor),
            await page.evaluate(()=>getComputedStyle(document.querySelector('#help-about-dialog')).backgroundColor));
          const replace=await confirm.getByRole('button',{name:'Replace'}).boundingBox();
          assert.ok(replace.y+replace.height<=height);
          if(width>=700)await page.mouse.click(2,2);
          else await page.keyboard.press('Escape');
          await confirm.waitFor({state:'hidden'});
          await page.waitForFunction(()=>document.activeElement.id==='prompt-input');
          assert.equal(await input.inputValue(),'Synthetic theme draft');
          await input.fill('');await cards.nth(1).click();
          assert.equal(await input.inputValue(),STARTER_SNIPPETS[1][1]);await firstPlaceholder(input,STARTER_SNIPPETS[1][1],'[write/debug/explain]');
          await fits(page);await input.fill('');
          if(width<700)await page.locator('#sidebar-toggle').click();
          await openHelp();
          const box=await dialog.boundingBox();
          assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height);
          assert.equal(await dialog.getByRole('button',{name:'Help',exact:true}).getAttribute('aria-pressed'),'true');
          assert.equal(await dialog.locator('#help-section .help-topic').count(),11);
          assert.equal(await dialog.locator('#help-section details[open]').count(),0);
          await page.keyboard.press('Tab');
          assert.equal(await dialog.getByRole('button',{name:'Help',exact:true}).evaluate(e=>e===document.activeElement),true);
          if(height===360){
            const scroll=dialog.getByRole('region',{name:'Guide content'});
            assert.ok(await scroll.evaluate(e=>e.scrollHeight>e.clientHeight));
            await scroll.focus();await page.keyboard.press('End');
            await page.waitForFunction(()=>document.querySelector('.help-about-content').scrollTop>0);
            const close=await dialog.getByRole('button',{name:'Close'}).boundingBox();
            assert.ok(close.y>=0&&close.y+close.height<=height);
          }
          const about=dialog.getByRole('button',{name:'About',exact:true});
          await about.focus();await page.keyboard.press('Space');
          assert.equal(await about.getAttribute('aria-pressed'),'true');
          assert.equal(await dialog.getByRole('heading',{name:'Multi-Provider AI Workspace'}).isVisible(),true);
          assert.equal(await dialog.locator('.about-stack li').count(),6);
          assert.equal(await dialog.getByRole('region',{name:'Guide content'}).evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
          await page.keyboard.press('Alt+/');
          assert.equal(await page.locator('dialog[open]').count(),1);
          await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
          await page.waitForFunction(()=>document.activeElement.id==='account-trigger');
          await openHelp();
          assert.equal(await dialog.getByRole('button',{name:'Help',exact:true}).getAttribute('aria-pressed'),'true');
          await dialog.getByRole('button',{name:'Close'}).click();await dialog.waitFor({state:'hidden'});
          await page.waitForFunction(()=>document.activeElement.id==='account-trigger');
          if(width<700)await page.locator('#sidebar-close').click();
          await page.keyboard.press('Alt+/');
          await page.locator('#tools-sidebar').waitFor();
          assert.equal(await page.locator('#keyboard-shortcuts-guide').evaluate(e=>e.open),true);
          assert.deepEqual(await page.locator('dialog[open]').evaluateAll(items=>items.map(item=>item.id)),['tools-window']);
          await page.keyboard.press('Escape');
        }
      });
    }
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
