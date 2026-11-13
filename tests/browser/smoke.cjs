/* Optional Playwright smoke tests: no package install, credentials or live services.
 * Exit 2 = missing prerequisite; exit 1 = real test failure; exit 0 = all passed.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');

async function main() {
  let chromium;
  try { ({chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')); }
  catch (_) { console.error('NOT RUN: existing Playwright module required (PLAYWRIGHT_MODULE).'); return 2; }
  const assetDir = process.env.BROWSER_ASSET_DIR;
  const files = {marked:'marked/lib/marked.umd.js',dompurify:'dompurify/dist/purify.min.js'};
  if (!assetDir || !Object.values(files).every(f => fs.existsSync(path.join(assetDir,f)))) {
    console.error('NOT RUN: BROWSER_ASSET_DIR must contain existing pinned marked/DOMPurify packages.'); return 2;
  }
  const server = spawn(process.env.TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-u',path.join(__dirname,'server.py')],{stdio:['ignore','pipe','pipe']});
  let browser, stderr = '', readyTimer;
  server.stderr.on('data', b => {stderr += b.toString();});
  let passed = 0, failed = 0;
  try {
    const base = await new Promise((resolve,reject) => {
      let buffer=''; readyTimer=setTimeout(() => reject(new Error('Fake server startup timed out')),15000);
      server.once('error',reject);
      server.once('exit',() => reject(new Error('Fake server exited before ready: '+stderr)));
      server.stdout.on('data',chunk => {
        buffer += chunk.toString();
        const line=buffer.split('\n').find(s => s.startsWith('{"url":'));
        if (line) {clearTimeout(readyTimer);resolve(JSON.parse(line).url);}
      });
    });
    assert.equal(new URL(base).hostname,'127.0.0.1');
    const args = process.env.CHROMIUM_ARGS_JSON ? JSON.parse(process.env.CHROMIUM_ARGS_JSON) : [];
    try { browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,args}); }
    catch (_) {console.error('NOT RUN: existing Chromium binary required (CHROMIUM_EXECUTABLE or Playwright cache).'); return 2;}
    let fakeCookies;
    async function scenario(name, execute) {
      const context = await browser.newContext({viewport:{width:390,height:844}});
      const errors=[];
      try {
        await context.route('**/*',route => {
          const url=new URL(route.request().url());
          if (url.origin===base) return route.continue();
          if (url.href==='https://cdn.jsdelivr.net/npm/marked@15.0.12/lib/marked.umd.js' ||
              url.href==='https://cdn.jsdelivr.net/npm/dompurify@3.4.17/dist/purify.min.js') {
            return route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},
              body:fs.readFileSync(path.join(assetDir,url.href.includes('marked@')?files.marked:files.dompurify))});
          }
          return route.abort(); // Never allow an external provider/CDN/network call.
        });
        const page=await context.newPage();page.on('pageerror',e => errors.push(e.message));
        if (fakeCookies) await context.addCookies(fakeCookies);
        else {
          await page.goto(base+'/login');
          await page.locator('[name=username]').fill('Account 1');
          await page.locator('[name=password]').fill('offline-browser-only');
          await page.locator('button[type=submit]').click();await page.waitForURL(base+'/');
          fakeCookies=await context.cookies(); // Synthetic local session only; never printed.
        }
        await page.goto(base+'/?conversation_id=1');
        assert.equal(await page.evaluate(() => DOMPurify.version),'3.4.17');
        await execute(page,context);
        assert.deepEqual(errors,[]);passed++;console.log('PASS '+name);
      } catch (error) {failed++;console.error('FAIL '+name+': '+error.message);}
      finally {await context.close();}
    }
    const submit = async page => {
      await page.locator('#prompt-input').fill('Synthetic unsaved draft');
      await page.locator('#prompt-form').evaluate(f => {f.requestSubmit();f.requestSubmit();});
      await page.waitForSelector('.error-message');
      await page.waitForFunction(() => document.querySelector('#loading').style.display==='none');
    };
    await scenario('saved normal chat persists on reload',async page => {
      await page.locator('#prompt-input').fill('Synthetic normal prompt');
      await page.locator('#prompt-form').evaluate(f => f.requestSubmit());
      await page.waitForFunction(() => document.querySelector('#prompt-input').value==='');
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
      await page.reload();assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
    });
    async function refreshChat(page) {
      await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
      await page.waitForFunction(() => document.querySelector('.recovery-notice strong')?.textContent==='Check your message');
    }
    async function stepOne(page) {
      assert.equal(await page.getByRole('button',{name:'Start fresh',exact:true}).isVisible(),false,
        'existing conversation recovery must not be disposable New Chat recovery');
      assert.equal(await page.locator('.recovery-notice strong').textContent(),'Connection interrupted');
      assert.equal(await page.locator('.error-message').count(),1,'one failure should render one notice');
      assert.equal(await page.getByRole('button',{name:'Try again',exact:true}).count(),0);
      assert.equal(await page.getByRole('button',{name:'Close',exact:true}).count(),0);
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth+1));
    }
    await scenario('legacy recovery stays with its conversation across navigation',async page => {
      let posts=0;
      page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
      await page.goto(base+'/new-chat');
      const token='d8570c6b-539f-4996-ad85-2fe1fd9b8175';
      await page.evaluate(token=>{
        sessionStorage.setItem('chat-recovery-1',JSON.stringify({
          id:'1',text:'Newer legacy draft',submitted:'Earlier legacy submission',unknown:true,refreshToken:token
        }));
      },token);
      await page.reload();
      const input=page.locator('#prompt-input');
      assert.equal(await input.inputValue(),'');
      await input.fill('Independent New Chat draft');
      await page.goto(base+'/?conversation_id=1&_chat_recovery='+token);
      assert.equal(await input.inputValue(),'Newer legacy draft');
      assert.equal(await page.locator('.recovery-notice strong').textContent(),'Check your message');
      assert.equal(await page.locator('.recovery-notice pre').textContent(),'Earlier legacy submission');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('chat-recovery-1')),null);
      await page.goto(base+'/new-chat');
      assert.equal(await input.inputValue(),'Independent New Chat draft');
      assert.equal(await page.locator('.recovery-notice').count(),0);
      await page.goto(base+'/?conversation_id=1');
      await stepOne(page);
      assert.equal(await input.inputValue(),'Newer legacy draft');
      await page.goto(base+'/?conversation_id=1&_chat_recovery='+token);
      assert.equal(await page.locator('.recovery-notice strong').textContent(),'Check your message');
      assert.equal(posts,0);
    });
    for (const mode of ['unknown','failed','conflict','network','html']) {
      await scenario(mode+' outcome and recovery',async (page,context) => {
        let calls=0, retryUnknown=false;
        const native=[];page.on('dialog',d=>{native.push(d.type());return d.dismiss();});
        const replacement=page.getByRole('dialog',{name:'Replace draft?'});
        const bodies=[];
        await page.route(base+'/',route => {
          // Recovery checks/navigation are GET-only and must never count as sends.
          if (route.request().method()!=='POST') return route.continue();
          calls++;bodies.push(route.request().postData());
          if (mode==='network') return route.abort();
          if (mode==='html') return route.fulfill({status:502,contentType:'text/html',body:'Synthetic gateway failure'});
          const result=(mode==='unknown'||retryUnknown)?{outcome:'unknown',retry_allowed:false,error:'Synthetic unknown outcome'}:
            mode==='failed'?{outcome:'failed',retry_allowed:true,conversation_id:1,user_message:'Synthetic unsaved draft',error:'Synthetic failed'}:
            {error_code:'request_in_progress',error:'Synthetic conflict'};
          return route.fulfill({status:mode==='conflict'?409:503,contentType:'application/json',body:JSON.stringify(result)});
        });
        await submit(page);assert.equal(calls,1,'double submit made more than one request');
        assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic unsaved draft');
        assert.equal(await page.locator('#model-selector').isDisabled(),false);
        if (mode==='failed') {
          const retry=page.locator('.retry-button');
          assert.equal(await retry.count(),1);assert.equal(await retry.isDisabled(),false);
          const other='  A competing failed-retry draft  ';
          await page.locator('#prompt-input').fill(other);
          await retry.click();await replacement.getByRole('button',{name:'Cancel'}).click();
          assert.equal(calls,1);assert.equal(await page.locator('#prompt-input').inputValue(),other);
          retryUnknown=true;await retry.click();await replacement.getByRole('button',{name:'Replace'}).click();
          await page.waitForSelector('.recovery-notice');
          await page.waitForFunction(() => document.querySelector('#loading').style.display==='none');
          assert.equal(calls,2);assert.equal(await retry.isDisabled(),true);
          await stepOne(page);
          await refreshChat(page);assert.equal(calls,2);
          await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(calls,2);
          assert.equal(await page.locator('#send-button').isDisabled(),false);
          assert.deepEqual(native,[]);
          return;
        }
        assert.equal(await page.locator('.retry-button').count(),0);
        if (mode==='conflict') return;
        await stepOne(page);
        assert.equal(await page.locator('.recovery-notice summary').textContent(),'Your message');
        assert.equal(await page.locator('.recovery-notice pre').textContent(),'Synthetic unsaved draft');
        await page.locator('#prompt-input').fill('A newer unsent draft');
        assert.equal(await page.locator('#send-button').isDisabled(),true,'editing must retain unknown lock');
        await page.locator('#prompt-form').evaluate(f => f.requestSubmit());assert.equal(calls,1);

        // Failed/offline GET must leave Step 1, its draft, and its lock intact.
        await context.setOffline(true);
        await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
        await page.getByText("Couldn't refresh the chat. Check your connection and try again.",{exact:true}).waitFor();
        await stepOne(page);assert.equal(calls,1);
        await context.setOffline(false);
        if (mode==='unknown') {
          const badRefresh=route => route.fulfill({status:200,contentType:'text/html',body:'<form id="prompt-form"></form>'});
          await page.route('**/*_chat_recovery*',badRefresh);
          await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
          await page.getByText("Couldn't refresh the chat. Check your connection and try again.",{exact:true}).waitFor();
          await stepOne(page);assert.equal(calls,1);
          await page.unroute('**/*_chat_recovery*',badRefresh);
          await page.evaluate(() => {
            window.savedStorageWriter=Storage.prototype.setItem;
            Storage.prototype.setItem=() => {throw new Error('Synthetic storage denied');};
          });
          await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
          await page.getByText("Your browser couldn't keep your message for refresh. Copy it before reloading.",{exact:true}).waitFor();
          await stepOne(page);assert.equal(calls,1);
          await page.evaluate(() => {Storage.prototype.setItem=window.savedStorageWriter;delete window.savedStorageWriter;});
        }
        await refreshChat(page);assert.equal(calls,1,'refresh must not send');
        assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
        assert.equal(await page.locator('#prompt-input').inputValue(),'A newer unsent draft');
        assert.equal(await page.locator('.recovery-notice pre').textContent(),'Synthetic unsaved draft');
        assert.equal(await page.locator('.error-message').count(),1);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal(await page.getByRole('button',{name:'Refresh chat',exact:true}).count(),0);
        await page.reload();assert.equal(calls,1,'reload must not replay');
        assert.equal(await page.locator('.recovery-notice strong').textContent(),'Check your message');
        await page.getByRole('button',{name:'Try again',exact:true}).click();
        await replacement.getByRole('button',{name:'Cancel'}).click();
        assert.equal(await page.locator('.recovery-notice').count(),1);
        assert.equal(calls,1,'declining draft replacement must not send');
        assert.equal(await page.locator('#prompt-input').inputValue(),'A newer unsent draft');
        await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(calls,1);
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(await page.locator('#send-button').isDisabled(),false);
        await page.reload();assert.equal(calls,1);
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(await page.locator('#prompt-input').inputValue(),'A newer unsent draft');

        // Explicit Try again sends only the original text, once even on double click.
        await submit(page);assert.equal(calls,2);await stepOne(page);
        await page.locator('#prompt-input').fill('Another newer draft');
        await refreshChat(page);assert.equal(calls,2);
        await page.getByRole('button',{name:'Try again',exact:true}).evaluate(button => {button.click();button.click();});
        assert.equal(await page.locator('dialog[open]').count(),1);
        await replacement.getByRole('button',{name:'Replace'}).click();
        await page.waitForFunction(() => document.querySelector('.recovery-notice strong')?.textContent==='Connection interrupted');
        await page.waitForFunction(() => document.querySelector('#loading').style.display==='none');
        assert.equal(calls,3,'explicit retry must send once');
        assert.deepEqual(native,[]);
        assert.ok(bodies[2].includes('Synthetic unsaved draft'));
        assert.ok(!bodies[2].includes('Another newer draft'));
        await stepOne(page);
        await page.reload();assert.equal(calls,3);
        await stepOne(page); // The failed retry invalidated the previous refresh token.
        await refreshChat(page);assert.equal(calls,3);
        await page.locator('#prompt-input').fill('');
        await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(calls,3);
        assert.equal(await page.locator('.recovery-notice').count(),0);
        assert.equal(await page.locator('#send-button').isDisabled(),true,'empty composer stays disabled');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth+1));
      });
    }
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes',viewport:390}));
    return failed ? 1 : 0;
  } finally {
    clearTimeout(readyTimer);
    if (browser) await browser.close();
    server.kill();
    await new Promise(resolve => {if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code => {process.exitCode=code;}).catch(error => {console.error(error.message);process.exitCode=1;});
