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
    ['-u',path.join(__dirname,'server.py'),options.final?'--final-regressions':exchangeScenarios?'--exchanges':'--regeneration',...(options.groq?['--groq']:[]),...(options.openrouter?['--openrouter']:[]),...(options.speech?['--speech']:[]),...(options.voice?['--voice']:[])],{stdio:['ignore','pipe','pipe']});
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

    for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum']) {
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
        const navigator=reply.locator('.regeneration-controls');
        assert.equal(await navigator.evaluate(e=>getComputedStyle(e).opacity),'1');
        const previous=reply.getByRole('button',{name:'Previous response version'});
        assert.ok((await previous.boundingBox()).height>=44);
        await control.focus();
        assert.equal(await control.evaluate(e=>e===document.activeElement),true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      },{viewport:{width:320,height:700},hasTouch:true});
    }
    for(const theme of ['tarvx','light']) {
      await scenario(theme+' desktop version navigation reveals with all reply actions',async(page,context)=>{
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
        const previous=reply.getByRole('button',{name:'Previous response version'});
        const next=reply.getByRole('button',{name:'Next response version'});
        const opacity=()=>navigator.evaluate(e=>getComputedStyle(e).opacity);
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
        assert.ok(Math.abs(regenBox.y+regenBox.height/2-navBox.y-navBox.height/2)<=1);
        assert.deepEqual(await reply.boundingBox(),idle);
        await page.mouse.move(0,0);
        assert.equal(await opacity(),'0');
        await copy.focus();
        await page.keyboard.press('Tab');
        assert.equal(await regenerate.evaluate(e=>e===document.activeElement),true);
        await page.keyboard.press('Tab');
        assert.equal(await previous.evaluate(e=>e===document.activeElement),true);
        assert.equal(await opacity(),'1');
        assert.equal(await next.getAttribute('aria-disabled'),'true');
        await page.keyboard.press('Enter');
        await reply.getByText('1 / 2',{exact:true}).waitFor();
        assert.equal(await previous.getAttribute('aria-disabled'),'true');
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
