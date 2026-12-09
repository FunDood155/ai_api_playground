/* Optional regeneration UI checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; no new dependencies required.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
async function main(exchangeScenarios, options={}) {
  let chromium;
  try {({chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'));}
  catch (_) {console.error('NOT RUN: existing Playwright module required.');return 2;}
  const server=spawn(process.env.TEST_PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-u',path.join(__dirname,'server.py'),options.final?'--final-regressions':exchangeScenarios?'--exchanges':'--regeneration',...(options.groq?['--groq']:[]),...(options.openrouter?['--openrouter']:[]),...(options.legacyRegeneration?['--legacy-regeneration']:[]),...(options.speech?['--speech']:[]),...(options.voice?['--voice']:[])],{stdio:['ignore','pipe','pipe']});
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
      if(!exchangeScenarios||options.legacyRegeneration) {
        await page.goto(base+'/');
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        const reset=await context.request.post(base+'/__test__/regeneration',{form:{reset:'1',csrf_token:csrf}});
        assert.equal(reset.status(),204);
      }
      await page.goto(base+(options.final?'/':'/?conversation_id=1'));
    }
    async function sameActionRow(reply) {
      const copy=await reply.getByRole('button',{name:'Copy AI response'}).boundingBox();
      const regenerate=await reply.getByRole('button',{name:'Regenerate Response',exact:true}).boundingBox();
      const button=reply.getByRole('button',{name:'Regenerate Response',exact:true});assert.equal((await button.innerText()).trim(),'');assert.equal(await button.locator('svg[aria-hidden=true]').count(),1);assert.equal(await button.getAttribute('title'),'Regenerate Response');
      assert.ok(Math.abs(copy.y+copy.height/2-regenerate.y-regenerate.height/2)<=1,'actions must share a centerline');
      assert.ok(regenerate.x>=copy.x+copy.width&&regenerate.x-copy.x-copy.width<=10,'Regenerate must sit beside Copy');
    }
    if (exchangeScenarios) {
      await exchangeScenarios({scenario,open,base});
    } else {
    // Delay only the reply to the existing GET: guards and resume triggers must still run.
    async function delayedStatus(page) {
      const held=[];let reads=0,mutations=0,arrive;let fail=false;
      await page.route('**/conversation/1/regeneration',async route=>{
        if(route.request().method()!=='GET'){mutations++;return route.continue();}
        reads++;
        const response=await route.fetch();
        await new Promise(resolve=>{held.push(resolve);if(arrive){const ready=arrive;arrive=null;ready();}});
        if(fail)await route.fulfill({status:503,json:{error:'Synthetic status unavailable'}});
        else await route.fulfill({response});
      });
      return {
        next:()=>held.length?Promise.resolve():new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('Expected the existing response-status GET')),10000);
          arrive=()=>{clearTimeout(timer);resolve();};
        }),
        release:()=>{assert.equal(held.length,1);held.shift()();},
        count:()=>reads,mutations:()=>mutations,fail:value=>fail=value
      };
    }
    async function settled(page) {
      await page.waitForFunction(()=>!window.tarvxConversationSendGuard.blocked('1'));
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    async function silent(page,position) {
      assert.equal(await page.locator('.regeneration-status:visible').count(),0);
      // No detached placeholder or reserved space should be inserted for routine reads.
      assert.equal(await page.locator('.chat > .regeneration-status').count(),0);
      if(position){const box=await page.locator('#prompt-form').boundingBox();assert(Math.abs(box.y-position.y)<1&&Math.abs(box.height-position.height)<1);}
    }
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1648,1366,390,320]) {
      await scenario(theme+' silent initial/focus/visibility/online/restored-page status checks '+width,async(page,context)=>{
        const status=await delayedStatus(page);await open(page,context);await status.next();
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
        await silent(page);assert.equal(await page.evaluate(()=>tarvxConversationSendGuard.blocked('1')),true);
        status.release();await settled(page);await silent(page);assert.equal(status.count(),1);
        const position=await page.locator('#prompt-form').boundingBox();
        for(const type of ['focus','visibility','focus','visibility','online']){
          const before=status.count();
          await page.evaluate(type=>{
            if(type==='visibility'){
              Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
              Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;
            }else window.dispatchEvent(new Event(type));
          },type);
          await status.next();assert.equal(status.count(),before+1);
          assert.equal(await page.evaluate(()=>tarvxConversationSendGuard.blocked('1')),false);
          await silent(page,position);status.release();await settled(page);await silent(page,position);
        }
        // A persisted pageshow deliberately reloads to revalidate the session.
        assert.equal(status.mutations(),0);
        await page.unroute('**/conversation/1/regeneration');
        const requests=[];
        page.on('request',request=>requests.push(request.method()));
        await page.evaluate(()=>{
          window.testRestoreSource=true;
          setTimeout(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})),0);
        });
        await page.waitForFunction(()=>!window.testRestoreSource&&window.tarvxConversationSendGuard);
        await settled(page);
        await silent(page);
        assert.equal(await page.evaluate(()=>performance.getEntriesByName(
          location.origin+'/conversation/1/regeneration').length),1);
        assert.equal(requests.includes('POST'),false);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      },{viewport:{width,height:844},hasTouch:width<700});
    }
    await scenario('silent interim reads still report real verification failures and preserve explicit recovery',async(page,context)=>{
      const status=await delayedStatus(page);await open(page,context);await status.next();status.release();await settled(page);
      status.fail(true);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await status.next();await silent(page);
      status.release();await page.locator('.regeneration-status').getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>tarvxConversationSendGuard.blocked('1')),true);
      const recovery=page.locator('.regeneration-status').getByRole('button',{name:'Check status',exact:true});await recovery.click();await status.next();
      assert.equal(await page.locator('.regeneration-status').isVisible(),true);
      assert.equal(await page.locator('.regeneration-status > [role=status]').innerText(),'Unable to check saved response status. Check again to continue.');
      assert.equal(await page.evaluate(()=>tarvxConversationSendGuard.blocked('1')),true);
      status.fail(false);status.release();await settled(page);
      assert.equal(await page.locator('.regeneration-status').isVisible(),false);assert.equal(status.mutations(),0);
    });

    await scenario('Only regeneration is unavailable when ordinary sending is verified clear',async(page,context)=>{
      let degraded=true,holdRecheck=false,releaseRecheck,arriveRecheck;
      const recheckArrived=new Promise(resolve=>arriveRecheck=resolve);
      const recheckGate=new Promise(resolve=>releaseRecheck=resolve);
      await page.route('**/conversation/1/regeneration',async route=>{
        if(degraded&&route.request().method()==='GET'){
          if(holdRecheck){arriveRecheck();await recheckGate;}
          return route.fulfill({status:503,
            json:{state:'status_unverified',send_safe:true,error_code:'regeneration_status_unverified'}});
        }
        return route.continue();
      });
      await open(page,context);
      await page.locator('#prompt-input').fill('Ordinary send while response history is unavailable');
      await settled(page);
      await silent(page);
      assert.equal(await page.locator('#send-button').isEnabled(),true);
      holdRecheck=true;
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await recheckArrived;
      assert.equal(await page.locator('#send-button').isEnabled(),true);
      assert.equal(await page.locator('.regenerate-response-button').getAttribute('aria-disabled'),'true');
      holdRecheck=false;
      releaseRecheck();
      await settled(page);
      await page.locator('#send-button').click();
      await page.getByText('Ordinary send while response history is unavailable',{exact:true}).first().waitFor();
      await page.waitForFunction(()=>!window.tarvxChat.state().busy);
      degraded=false;
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.getByRole('button',{name:'Regenerate Response',exact:true}).waitFor({state:'attached'});
      await settled(page);
      await silent(page);
    });

    await scenario('Regenerate remains attached and disabled while initial and pending status are unverified',async(page,context)=>{
      const status=await delayedStatus(page);
      await open(page,context);
      await status.next();
      const reply=page.locator('#message-2'),button=reply.getByRole('button',{name:'Regenerate Response',exact:true});
      await button.waitFor({state:'attached'});
      assert.equal(await button.getAttribute('aria-disabled'),'true');
      await button.evaluate(node=>{window.initialRegenerate=node;node.click();});
      assert.equal(status.mutations(),0);
      status.release();await settled(page);
      assert.equal(await button.getAttribute('aria-disabled'),'false');
      assert.equal(await button.evaluate(node=>node===window.initialRegenerate),true);
      await page.unroute('**/conversation/1/regeneration');
      let pending=true,posts=0;
      await page.route('**/conversation/1/regeneration',async route=>{
        if(route.request().method()==='POST'){posts++;return route.continue();}
        const response=await route.fetch();
        const data=await response.json();
        return route.fulfill({response,json:pending?{...data,pending_send:true,answer_id:null,prompt_id:null}:data});
      });
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await button.waitFor({state:'attached'});
      await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='true');
      await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.title.includes('pending')||document.querySelector('.regenerate-response-button')?.title.includes('Check saved status'));
      assert.equal(await button.evaluate(node=>node===window.initialRegenerate&&!node.hidden),true);
      await page.locator('#prompt-input').fill('Retain a pending draft');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      await button.evaluate(node=>node.click());
      assert.equal(posts,0);
      pending=false;
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await settled(page);
      assert.equal(await button.getAttribute('aria-disabled'),'false');
      assert.equal(await button.evaluate(node=>node===window.initialRegenerate),true);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Retain a pending draft');
    });

    await scenario('Verified send stays available while saved-response status is held',async(page,context)=>{
      await open(page,context);await settled(page);
      const status=await delayedStatus(page);
      const input=page.locator('#prompt-input');
      await input.fill('First QA reliability prompt');
      await page.locator('#send-button').click();
      await status.next();
      await page.waitForFunction(()=>!window.tarvxChat.state().busy);
      await input.fill('Second QA reliability prompt');
      assert.equal(await page.locator('#send-button').isEnabled(),true);
      const latest=page.locator('.ai-message').last().getByRole('button',{name:'Regenerate Response',exact:true});
      assert.equal(await latest.getAttribute('aria-disabled'),'true');
      const read=page.waitForResponse(r=>r.url().includes('/regeneration')&&r.request().method()==='GET');
      status.release();await read;
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.ai-message')).at(-1)?.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='false');
      assert.equal(await input.inputValue(),'Second QA reliability prompt');
      assert.equal(status.mutations(),0);
    });

    await scenario('Clean transient status failures retry safely and repeated failures expose recovery',async(page,context)=>{
      await open(page,context);await settled(page);
      const reply=page.locator('#message-2'),button=reply.getByRole('button',{name:'Regenerate Response',exact:true});
      await reply.hover();await button.click();
      await reply.getByText('2 / 2',{exact:true}).waitFor();await settled(page);
      await button.evaluate(node=>window.confirmedRegenerate=node);
      let failures=1,reads=0,posts=0;const urls=[];
      await page.route('**/conversation/1/regeneration**',async route=>{
        if(route.request().method()==='POST'){posts++;return route.continue();}
        reads++;urls.push(route.request().url());
        if(failures>0){failures--;return route.fulfill({status:503,json:{
          state:'status_unverified',send_safe:false,error_code:'regeneration_status_unverified'
        }});}
        return route.continue();
      });
      const failed=page.waitForResponse(r=>r.url().includes('/regeneration')&&r.status()===503);
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await failed;
      await page.waitForFunction(()=>document.querySelector('.regenerate-response-button').getAttribute('aria-disabled')==='true');
      assert.equal(await page.locator('.regeneration-status:visible').count(),0);
      assert.equal(await button.evaluate(node=>node===window.confirmedRegenerate&&!node.hidden),true);
      await page.locator('#prompt-input').fill('Keep draft during retry');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      await button.evaluate(node=>node.click());assert.equal(posts,0);
      await settled(page);
      assert.equal(reads,2);
      assert.ok(urls.every(url=>!new URL(url).searchParams.has('request_id')));
      assert.equal(await button.getAttribute('aria-disabled'),'false');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft during retry');
      assert.equal(await page.locator('.regeneration-status:visible').count(),0);
      failures=2;
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await page.getByText('Unable to check saved response status. Check again to continue.',{exact:true}).waitFor();
      assert.equal(await button.getAttribute('aria-disabled'),'true');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      await page.getByRole('button',{name:'Check status',exact:true}).click();
      await settled(page);
      assert.equal(await button.getAttribute('aria-disabled'),'false');
      assert.equal(await page.locator('.regeneration-status:visible').count(),0);
      assert.equal(posts,0);
      await page.reload();await settled(page);
      assert.equal(await reply.getByText('2 / 2',{exact:true}).isVisible(),true);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft during retry');
    });

    await scenario('Unverified mutation stays locked even if ordinary send readiness reports clear',async(page,context)=>{
      await open(page,context);await settled(page);
      const reply=page.locator('#message-2'),button=reply.getByRole('button',{name:'Regenerate Response',exact:true});
      let outage=false,mutations=0;
      await page.route('**/conversation/1/regeneration**',async route=>{
        if(route.request().method()==='POST'){
          mutations++;outage=true;return route.abort();
        }
        if(outage)return route.fulfill({status:503,json:{
          state:'status_unverified',send_safe:true,error_code:'regeneration_status_unverified'
        }});
        return route.continue();
      });
      await page.locator('#prompt-input').fill('Draft beside an unresolved regeneration');
      await reply.hover();await button.click();
      await page.waitForFunction(()=>document.querySelector('.regeneration-status')?.textContent.includes('result is unclear'));
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      assert.equal(await button.getAttribute('aria-disabled'),'true');
      await button.evaluate(node=>node.click());
      assert.equal(mutations,1);
      outage=false;
      await page.getByRole('button',{name:'Check status',exact:true}).click();
      await settled(page);
      assert.equal(await page.locator('#send-button').isEnabled(),true);
      assert.equal(await button.getAttribute('aria-disabled'),'false');
      assert.equal(await reply.locator('.regeneration-controls').isHidden(),true);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Draft beside an unresolved regeneration');
      assert.equal(mutations,1);
    });

    await scenario('desktop Regenerate shares the Copy row and reveals on hover or keyboard focus',async(page,context)=>{
      await open(page,context);
      const reply=page.locator('#message-2'),regenerate=reply.getByRole('button',{name:'Regenerate Response',exact:true});
      await regenerate.waitFor();
      const opacity=()=>regenerate.evaluate(e=>getComputedStyle(e).opacity);
      await page.mouse.move(0,0);
      assert.equal(await opacity(),'0');
      assert.equal(await regenerate.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
      await reply.hover();
      assert.equal(await opacity(),'1');
      await sameActionRow(reply);
      await page.mouse.move(0,0);
      assert.equal(await opacity(),'0');
      await reply.getByRole('button',{name:'Copy AI response'}).focus();
      await page.keyboard.press('Tab');
      assert.equal(await regenerate.evaluate(e=>e===document.activeElement),true);
      assert.equal(await opacity(),'1');
    });

    await scenario('regeneration persists, browses and copies versions without duplicating a turn',async(page,context)=>{
      await open(page,context);
      const original=page.locator('#message-2'), input=page.locator('#prompt-input');
      await input.fill('draft survives regeneration');
      await original.getByRole('button',{name:'Regenerate Response',exact:true}).tap();
      await original.getByText('2 / 2',{exact:true}).waitFor();
      await sameActionRow(original);
      assert.equal(await original.locator('.ai-response strong').textContent(),'browser reply');
      assert.match(await original.locator('.ai-model-label').getAttribute('title'),/offline/);
      assert.equal(await page.locator('.message').count(),2);
      assert.equal(await input.inputValue(),'draft survives regeneration');
      await page.evaluate(()=>{
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
      });
      await original.getByRole('button',{name:'Copy AI response'}).click();
      assert.equal(await page.evaluate(()=>window.copied),'Synthetic **browser reply**');
      await page.reload();await original.getByText('2 / 2',{exact:true}).waitFor();
      await original.getByRole('button',{name:'Previous response version'}).click();
      await original.getByText('1 / 2',{exact:true}).waitFor();
      assert.equal(await original.locator('.ai-response').innerText(),'Synthetic saved reply');
      await page.reload();await original.getByText('1 / 2',{exact:true}).waitFor();
      await original.getByRole('button',{name:'Regenerate Response',exact:true}).click();
      await original.getByText('3 / 3',{exact:true}).waitFor();
      await input.press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.ai-message').length===2);
      await original.getByRole('button',{name:'Regenerate Response',exact:true}).waitFor({state:'hidden'});
      const latest=page.locator('.ai-message').last();
      await latest.getByRole('button',{name:'Regenerate Response',exact:true}).waitFor();
      await sameActionRow(latest);
      assert.equal(await original.getByText('3 / 3',{exact:true}).isVisible(),true);
      await original.getByRole('button',{name:'Previous response version'}).click();
      await original.getByText('2 / 3',{exact:true}).waitFor();
      await page.reload();
      await latest.getByRole('button',{name:'Regenerate Response',exact:true}).waitFor();
      await sameActionRow(latest);
      await original.getByText('3 / 3',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    },{viewport:{width:390,height:844},hasTouch:true});

    await scenario('unknown regeneration never replays and cooldown retry requires explicit acknowledgment',async(page,context)=>{
      await open(page,context);
      const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
      const control=async form=>assert.equal((await page.request.post(base+'/__test__/regeneration',{
        form:{...form,csrf_token:csrf}
      })).status(),204);
      await control({});
      let starts=0;
      page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/regeneration'))starts++;});
      await page.locator('.ai-message').last().hover();
      await page.getByRole('button',{name:'Regenerate Response',exact:true}).click();
      await page.getByText(/result is unclear/).waitFor();
      await page.reload();await page.getByText(/result is unclear/).waitFor();
      const status=await delayedStatus(page);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await status.next();
      assert.match(await page.locator('.regeneration-status > [role=status]').innerText(),/result is unclear/);
      assert.equal(await page.evaluate(()=>tarvxConversationSendGuard.blocked('1')),true);
      status.release();await page.getByRole('button',{name:'Check status',exact:true}).waitFor();
      await page.unroute('**/conversation/1/regeneration');
      assert.equal(starts,1);
      assert.equal(await page.getByRole('button',{name:'Retry regeneration',exact:true}).isVisible(),false);
      await control({advance:'yes'});
      await page.getByRole('button',{name:'Check status',exact:true}).click();
      const retry=page.locator('.regeneration-status').getByRole('button',{name:'Retry regeneration'});
      await retry.click();
      const warning=page.getByRole('dialog',{name:'Retry unresolved regeneration?'});
      assert.match(await warning.innerText(),/may overlap.*usage or quota/);
      await warning.getByRole('button',{name:'Cancel'}).click();
      assert.equal(starts,1);
      await retry.click();await warning.getByRole('button',{name:'Retry regeneration'}).click();
      await page.locator('.regeneration-controls').getByText('2 / 2',{exact:true}).waitFor();
      assert.equal(starts,2);
    });

    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await scenario(theme+' version controls fit and accept keyboard focus at 320px',async(page,context)=>{
        await open(page,context);
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{
          form:{action:'appearance',appearance:theme,csrf_token:csrf}
        })).status(),200);
        await page.reload();
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        const control=page.getByRole('button',{name:'Regenerate Response',exact:true});
        await control.waitFor();
        assert.equal(await control.evaluate(e=>getComputedStyle(e).opacity),'1');
        assert.ok((await control.boundingBox()).height>=44);
        const reply=page.locator('.ai-message').last();
        await sameActionRow(reply);
        await control.tap();
        await reply.getByText('2 / 2',{exact:true}).waitFor();
        const navigator=reply.locator('.regeneration-controls');
        assert.equal(await navigator.evaluate(e=>getComputedStyle(e).opacity),'1');
        const previous=reply.getByRole('button',{name:'Previous response version'});
        assert.ok((await previous.boundingBox()).height>=44);
        await control.focus();
        assert.equal(await control.evaluate(e=>e===document.activeElement),true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      },{viewport:{width:320,height:700},hasTouch:true});
    }
    for(const theme of ['graphite','porcelain']) {
      await scenario(theme+' desktop version navigation reveals below the reply actions',async(page,context)=>{
        await open(page,context);
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{
          form:{action:'appearance',appearance:theme,csrf_token:csrf}
        })).status(),200);
        await page.reload();
        const reply=page.locator('.ai-message').last();
        const navigator=reply.locator('.regeneration-controls');
        const copy=reply.getByRole('button',{name:'Copy AI response'});
        const regenerate=reply.getByRole('button',{name:'Regenerate Response',exact:true});
        const readAloud=reply.getByRole('button',{name:'Read Aloud',exact:true});
        const previous=reply.getByRole('button',{name:'Previous response version'});
        const next=reply.getByRole('button',{name:'Next response version'});
        const opacity=()=>navigator.evaluate(e=>getComputedStyle(e).opacity);
        await reply.hover();
        await regenerate.click();
        await reply.getByText('2 / 2',{exact:true}).waitFor();
        await page.reload();
        await reply.getByText('2 / 2',{exact:true}).waitFor();
        await reply.scrollIntoViewIfNeeded();
        await page.mouse.move(0,0);
        assert.equal(await opacity(),'0');
        assert.equal(await previous.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
        const idle=await reply.boundingBox();
        await reply.hover();
        assert.equal(await opacity(),'1');
        await sameActionRow(reply);
        const regenBox=await regenerate.boundingBox(), navBox=await navigator.boundingBox();
        assert.ok(navBox.y>=regenBox.y+regenBox.height);
        assert.deepEqual(await reply.boundingBox(),idle);
        await page.mouse.move(0,0);
        assert.equal(await opacity(),'0');
        await copy.focus();
        await page.keyboard.press('Tab');
        assert.equal(await regenerate.evaluate(e=>e===document.activeElement),true);
        await page.keyboard.press('Tab');
        assert.equal(await readAloud.evaluate(e=>e===document.activeElement),true);
        await page.keyboard.press('Tab');
        assert.equal(await previous.evaluate(e=>e===document.activeElement),true);
        assert.equal(await opacity(),'1');
        assert.equal(await next.getAttribute('aria-disabled'),'true');
        await page.keyboard.press('Enter');
        await reply.getByText('1 / 2',{exact:true}).waitFor();
        assert.equal(await previous.getAttribute('aria-disabled'),'true');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await readAloud.evaluate(e=>e===document.activeElement),true);
        await page.keyboard.press('Shift+Tab');
        assert.equal(await regenerate.evaluate(e=>e===document.activeElement),true);
        assert.equal(await opacity(),'1');
        await page.reload();
        await reply.getByText('1 / 2',{exact:true}).waitFor();
        assert.equal(await opacity(),'0');
        await reply.hover();
        await next.click();
        await reply.getByText('2 / 2',{exact:true}).waitFor();
      },{reducedMotion:'reduce'});
    }
    }
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
module.exports = main;
if (require.main === module) main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
