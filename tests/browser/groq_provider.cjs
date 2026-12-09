/* Focused Groq provider boundary checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; no new dependencies required.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
async function main(options={}) {
  const isOpenRouter=options.openrouter===true;
  const provider=isOpenRouter?"OpenRouter":"Groq", controlPath=isOpenRouter?"openrouter":"groq";
  let chromium;
  try {({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'));}
  catch (_) {console.error('NOT RUN: existing Playwright module required.');return 2;}
  const server=spawn(process.env.TEST_PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization','--automation','--groq',...(isOpenRouter?['--openrouter']:[]),...(options.apiKeys?['--api-keys']:[]),...(options.mixed?['--mixed','--exchanges']:[]),...(options.workspaces?['--workspaces','--exchanges']:[]),...(options.regeneration?['--regeneration']:[]),...(options.voice?['--voice']:[]),...(options.assistant?['--assistant']:[])],{stdio:['ignore','pipe','pipe']});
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
      name=name.replaceAll("Groq",provider).replace("20B to 120B to Qwen",isOpenRouter?"ERNIE to Nemotron to Particle":"20B to 120B to Qwen");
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
    const orModels=['openrouter:baidu/ernie-5.5-flash-preview:free','openrouter:nvidia/nemotron-3.5-lightning:free','openrouter:particle-ai/particle-1:free'];
    const GROQ=isOpenRouter?orModels[0]:'groq:openai/gpt-oss-20b', GEMINI='gemini-3.6-flash';
    const groqModels=['groq:openai/gpt-oss-20b','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b'];
    const models=isOpenRouter?orModels:groqModels;
    const labels=isOpenRouter?['OpenRouter · ERNIE 5.5 Flash Preview','OpenRouter · Nemotron 3.5 Lightning','OpenRouter · Particle-1']:['Groq · GPT-OSS 20B','Groq · GPT-OSS 120B','Groq · Qwen 3.8 27B'];
    async function control(page,mode='reset') {
      return page.evaluate(async ({mode,controlPath})=>(await fetch('/__test__/'+controlPath,{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode})})).json(),{mode,controlPath});
    }
    async function login(page,saved=false) {
      if(cookies)await page.context().addCookies(cookies);
      else {await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');await page.locator('[name=password]').fill('offline-browser-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies();}
      await page.goto(base+'/');
      const reset=await page.evaluate(async()=>fetch('/__test__/provider-scenario-reset',{
        method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken}
      }).then(r=>r.status));
      assert.equal(reset,204);
      await control(page);
      const savedSettings=await page.evaluate(async()=>{
        const r=await (await fetch('/models/settings')).json();
        return (await fetch('/models/settings',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({primary:'gemini-3.6-flash',mode:'off',backups:[],max_attempts:3,revision:r.revision,key_revision:r.key_revision,confirmed_models:['gemini-3.6-flash']})})).status;
      });
      assert.equal(savedSettings,200);
      await page.goto(base+(saved?'/?conversation_id=1':'/'));
      await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
    }
    async function choose(page,model=GROQ) {
      if(await page.locator('#tools-sidebar').isVisible())await page.locator('#tools-close').click();
      if(await page.locator('#model-selector').inputValue()===model)return;
      await page.locator('#model-selector').selectOption(model);
      await page.waitForFunction(id=>!modelSaving && chatPageConfig.globalRouting.primary===id,model);
      assert.equal(await page.locator('#tarvx-confirm[open]').count(),0);
      assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
    }
    async function send(page,text) {await page.locator('#prompt-input').fill(text);await page.locator('#send-button').click();
      await page.waitForFunction(()=>!window.tarvxChat.state().busy);

    }
    if(options.run) {
      await options.run({scenario,login,choose,send,base});
      console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
    }
    await scenario('three Gemini models/default intact, three Groq choices, skipped 12A absent',async page=>{
      await login(page);assert.equal(await page.locator('#model-selector').inputValue(),GEMINI);
      assert.deepEqual(new Set(await page.locator('#model-selector option').evaluateAll(ns=>ns.map(n=>n.value))),new Set([GEMINI,'gemini-3.8-flash','gemini-3.5-flash-lite',...groqModels,...(isOpenRouter?orModels:[])]));
      const summary=page.locator('#route-details > summary');
      assert.match(await summary.innerText(),/^1 model recipient\s+Details\s*⌄$/);
      await choose(page);
      assert.match(await summary.innerText(),/^1 model recipient\s+Details\s*⌄$/);
      assert.equal(await page.locator('#provider-note').isVisible(),false);
      await summary.click();
      if(isOpenRouter)assert.match(await page.locator('#provider-note').textContent(),/NVIDIA logging/);
      assert.equal(await page.locator('#provider-note').isVisible(),true);
      assert.equal(await page.locator('#composer-route-order li').count(),1);
      await page.evaluate(()=>revealOpenFallbackPanel());assert.equal(await page.locator('#fallback-mode').isDisabled(),false);assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'saved');
      assert(!(await page.locator('#fallback-order-preview').textContent()).includes(' → '));
    });
    await scenario('Groq sends a saved reply and follow-up, then Gemini switch preserves attribution',async page=>{
      await login(page);await choose(page);await send(page,'First Groq request');assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),labels[0]);
      await send(page,'Follow-up');assert.equal((await control(page,'inspect')).calls,2);
      const url=page.url();await page.reload();assert.equal(await page.locator('#model-selector').inputValue(),GROQ);assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),labels[0]);
      await page.waitForFunction(()=>!window.tarvxChat.state().blocked);await choose(page,GEMINI);await send(page,'Back to Gemini');assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),'Gemini 3.6 Flash');
      assert.equal(await page.locator('.ai-model-label').filter({hasText:provider}).count(),2);assert.equal(page.url(),url);
    });
    await scenario('20B to 120B to Qwen to Gemini retains history, labels and selected model after refresh',async page=>{
      await login(page);
      for(let i=0;i<models.length;i++) {
        await choose(page,models[i]);await send(page,'Turn for '+labels[i]);await send(page,'Follow-up '+i);
        assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),labels[i]);
        await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
        assert.equal(await page.locator('#model-selector').inputValue(),models[i]);
        assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),labels[i]);
      }
      for(const label of labels)assert.equal(await page.locator('.ai-model-label').filter({hasText:label}).count(),2);
      assert.equal((await control(page,'inspect')).calls,6);
      await choose(page,GEMINI);await send(page,'Return to Gemini');
      assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),'Gemini 3.6 Flash');
    });
    for(const model of models)await scenario('missing Groq key blocks local send without disabling Gemini or creating requests '+model,async page=>{
      await login(page,true);await choose(page,model);await control(page,'missing');await page.reload();await page.locator('#prompt-input').fill('Keep this draft');
      assert.equal(await page.locator('#send-button').isDisabled(),true);assert.match(await page.locator('#composer-model-gate-reason').innerText(),/unavailable/);
      let posts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});await page.locator('#prompt-form').evaluate(n=>n.requestSubmit());assert.equal(posts,0);
      await choose(page,GEMINI);assert.equal(await page.locator('#send-button').isEnabled(),true);await send(page,'Gemini still works');assert.equal(posts,1);
    });
    for(const model of models)await scenario('switching providers preserves Custom backups and discloses the current route '+model,async page=>{
      await login(page,true);await page.locator('#prompt-input').fill('Unsent draft');await page.evaluate(()=>revealOpenFallbackPanel());await page.getByRole('radio',{name:'Custom',exact:true}).check();await page.locator('#fallback-add-backup').click();await page.locator('#fallback-first').selectOption('gemini-3.8-flash');await page.locator('#fallback-add-backup').click();await page.locator('#fallback-second').selectOption('gemini-3.5-flash-lite');await page.locator('#tools-close').click();await page.locator('#tools-window').waitFor({state:'hidden'});
      await choose(page,model);await page.reload();await page.waitForFunction(()=>!modelSaving);await page.locator('#route-details > summary').click();assert.match(await page.locator('#composer-route-order').innerText(),/Gemini/);await page.evaluate(()=>revealOpenFallbackPanel());assert.equal(await page.locator('#fallback-mode').isDisabled(),false);assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'saved');
      await page.locator('#tools-close').click();await page.locator('#tools-window').waitFor({state:'hidden'});
      await choose(page,GEMINI);assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');assert.equal(await page.locator('#fallback-first').inputValue(),'gemini-3.8-flash');assert.equal(await page.locator('#prompt-input').inputValue(),'Unsent draft');
    });
    for(const model of models)await scenario('Groq rewrite available while static suggestions and Undo remain intact '+model,async page=>{
      await login(page);await choose(page,model);await page.locator('#prompt-input').fill('  Keep draft\n');assert.equal(await page.locator('#improve-prompt').isDisabled(),false);
      await page.locator('#prompt-suggestions-toggle').click();await page.locator('[data-suggestion="0"]').click();await page.locator('#prompt-assistance-undo').click();assert.equal(await page.locator('#prompt-input').inputValue(),'  Keep draft\n');
      let rewrites=0;page.on('request',r=>{if(r.url()===base+'/prompt-assistance/rewrite')rewrites++;});await page.locator('#improve-prompt').click();await page.waitForFunction(()=>!document.querySelector('#improve-prompt').disabled);assert.equal(rewrites,1);await page.locator('#prompt-assistance-undo').click();assert.equal(await page.locator('#prompt-input').inputValue(),'  Keep draft\n');
      await choose(page,GEMINI);assert.equal(await page.locator('#improve-prompt').isEnabled(),true);
    });
    for(const model of models)await scenario('availability reports Groq configuration without checking access or calling Gemini with a Groq ID '+model,async page=>{
      await login(page);await choose(page,model);await page.evaluate(()=>revealOpenFallbackPanel());if(!await page.locator('#fallback-provider-details').evaluate(n=>n.open))await page.locator('#fallback-provider-details > summary').click();await page.locator('#model-availability-check').click();await page.waitForFunction(provider=>document.querySelector('#model-availability-results').textContent.includes(provider+' configured'),provider);
      assert((await page.locator('#model-availability-results').textContent()).includes('access and quota not checked'));
    });
    for(const model of models)for(const code of (isOpenRouter?['400','401','402','403','404','422','429','500','502','503','504','empty','unknown']:['401','403','404','429','503','empty','unknown'])) await scenario('Groq '+model+' '+code+' failure has one attempt, no cross-provider fallback and safe recovery',async page=>{
      await login(page,true);await choose(page,model);await control(page,code);await send(page,'Synthetic failure request');
      const state=await control(page,'inspect');assert.equal(state.calls,1);
      if(code==='unknown') {
        assert.equal(await page.locator('.recovery-notice').count(),1);
        await page.reload();
        await page.locator('.status-pending').waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal((await control(page,'inspect')).calls,1);
      } else {
        assert.equal(await page.locator('.status-failed').count()>=1,true);
      }
      assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic failure request');
    });
    for(const model of models)await scenario('Quick Prompt and two Auto Repeat steps use Groq and keep draft unchanged '+model,async page=>{
      await login(page,true);await choose(page,model);await page.evaluate(async()=>{await fetch('/conversation/1/tools',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({quick_prompts:[{label:'Next',prompt:'Quick next'}],auto_repeat:{prompt:'Auto next',count:2,retry_once:false}})});});
      await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);await page.locator('#prompt-input').fill('Unsent stays here');await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-quick-section').click();await page.locator('.quick-send').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);
      await page.locator('#tools-tab-tools-auto-section').click();assert.equal(await page.locator('#auto-repeat-retry').isDisabled(),true);await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);await page.locator('#auto-repeat-start').click();await page.waitForFunction(()=>document.querySelector('#auto-repeat-status').textContent.startsWith('Finished'));
      assert.equal((await control(page,'inspect')).calls,3);assert.equal(await page.locator('#prompt-input').inputValue(),'Unsent stays here');assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),labels[models.indexOf(model)]);assert.equal(await page.locator('#fallback-mode').isDisabled(),false);
    });
    if(isOpenRouter)for(const model of models)await scenario('OpenRouter Auto Repeat stops on quota failure without automatic retry '+model,async page=>{
      await login(page,true);await choose(page,model);
      await page.evaluate(()=>fetch('/conversation/1/tools',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({quick_prompts:[],auto_repeat:{prompt:'Next',count:3,retry_once:true}})}));
      await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
      await page.locator('#prompt-input').fill('Keep unsent draft');await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-auto-section').click();
      await control(page,'429');assert.equal(await page.locator('#auto-repeat-retry').isDisabled(),true);
      await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);await page.locator('#auto-repeat-start').click();
      await page.waitForFunction(()=>!window.tarvxAutomationActive&&!window.tarvxChat.state().busy);
      assert.equal((await control(page,'inspect')).calls,1);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep unsent draft');
      assert.equal(await page.locator('.status-failed').count()>=1,true);
    });
    await scenario('Stop during Groq request allows saved completion but prevents the next step',async page=>{
      await login(page,true);await choose(page);await page.evaluate(()=>fetch('/conversation/1/tools',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({quick_prompts:[],auto_repeat:{prompt:'Next',count:3,retry_once:false}})}));
      await page.reload();await page.waitForFunction(()=>!window.tarvxChat.state().blocked);await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-auto-section').click();await control(page,'delay');await page.waitForFunction(()=>!document.querySelector('#auto-repeat-start').disabled);await page.locator('#auto-repeat-start').click();await page.waitForFunction(()=>window.tarvxChat.state().busy);await page.locator('#auto-repeat-stop').click();
      assert((await page.locator('#auto-repeat-status').textContent()).startsWith('Stopping'));await control(page,'release');await page.waitForFunction(()=>document.querySelector('#auto-repeat-status').textContent.startsWith('Stopped'));assert.equal((await control(page,'inspect')).calls,1);
    });
    for(const model of models)await scenario('Profile links to global settings shared by new and existing chats '+model,async page=>{
      await login(page,true);await page.goto(base+'/dashboard?tab=profile');assert.equal(await page.locator('#default-model,#default-fallback-mode').count(),0);
      await page.getByRole('link',{name:'Open global Models & Fallback in chat',exact:true}).click();await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor({state:'visible'});await choose(page,model);
      await page.goto(base+'/');assert.equal(await page.locator('#model-selector').inputValue(),model);
      await page.goto(base+'/?conversation_id=1');assert.equal(await page.locator('#model-selector').inputValue(),model);
    });
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1366,320,390])await scenario(theme+' Groq selector, explanation and Custom controls fit '+width+'px',async page=>{
      await login(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);await choose(page,models[width===320?1:2]);await page.locator('#model-info-toggle').click();await page.locator('#prompt-input').fill('Typed draft');
      assert.equal(await page.locator('#improve-prompt').isDisabled(),false);await page.evaluate(()=>revealOpenFallbackPanel());
      assert.equal(await page.locator('#improve-prompt').isDisabled(),true);assert.equal(await page.locator('#fallback-mode').isDisabled(),false);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      const box=await page.locator('#model-selector').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
      if(process.env.GROQ_SCREENSHOT_DIR&&['graphite','porcelain'].includes(theme)){await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:path.join(process.env.GROQ_SCREENSHOT_DIR,theme+'-'+width+'.png'),fullPage:true});}
    },{viewport:{width,height:844}});
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  }finally{clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
module.exports=main;
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
