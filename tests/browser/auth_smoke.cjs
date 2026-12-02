/* Optional auth UI checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; AUTH_SCREENSHOT_DIR is optional.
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
    async function fill(page,register=false) {
      await page.getByLabel('Username',{exact:true}).fill(register?'Synthetic Auth User':'Account 1');
      await page.getByLabel('Password',{exact:true}).fill('synthetic-wrong-password');
    }
    async function submit(page) {await page.locator('.auth-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});}
    async function restored(page,label) {
      await page.waitForFunction(()=>!document.querySelector('.auth-submit').disabled);
      assert.equal(await page.locator('.auth-submit-label').textContent(),label);
      assert.equal(await page.locator('.auth-form').getAttribute('aria-busy'),'false');
      assert.equal(await page.locator('.auth-spinner').isVisible(),false);
    }
    for(const route of ['login','register']) {
      await scenario(route+' desktop/mobile layout and controls',async page=>{
        await page.goto(base+'/'+route);
        assert.equal(await page.locator('.auth-form').count(),1);
        assert.equal(await page.locator('[name=csrf_token]').inputValue().then(Boolean),true);
        assert.equal(await page.locator('[name=password]').getAttribute('autocomplete'),route==='login'?'current-password':'new-password');
        if(route==='register') {
          assert.equal(await page.locator('[name=username]').getAttribute('maxlength'),'50');
          assert.equal(await page.locator('[name=password]').getAttribute('minlength'),'8');
          assert.equal(await page.locator('[name=password]').getAttribute('maxlength'),'128');
        }
        await page.waitForFunction(()=>[...document.images].every(i=>i.complete&&i.naturalWidth>0));
        const art=await page.locator('.auth-identity').boundingBox(),panel=await page.locator('.auth-panel').boundingBox();
        assert.ok(route==='login'?art.x<panel.x:panel.x<art.x);
        assert.equal(await page.locator('script[src*=theme]').count(),0);
        assert.equal(await page.locator('html').getAttribute('data-theme'),null);
        assert.equal(await page.locator('link[href$="/static/themes.css"]').count(),0);
        const artUrl=await page.locator('.auth-identity').evaluate(node=>getComputedStyle(node,'::before').backgroundImage);
        assert.match(artUrl,/tarvx-auth-geometry[.]svg/);
        assert.equal((await page.request.get(base+'/static/tarvx-auth-geometry.svg')).ok(),true);
        assert.equal(await page.locator('.auth-panel').evaluate(node=>getComputedStyle(node).backgroundImage),'none');
        assert.deepEqual(await page.locator('.auth-submit').evaluate(node=>{
          const css=getComputedStyle(node);return [css.backgroundColor,css.color];}),
          ['rgb(222, 222, 222)','rgb(20, 20, 20)']);
        assert.equal(await page.locator('.auth-panel h1').textContent(),route==='login'?'Welcome back':'Create account');
        if(process.env.AUTH_SCREENSHOT_DIR){fs.mkdirSync(process.env.AUTH_SCREENSHOT_DIR,{recursive:true});
          await page.screenshot({path:path.join(process.env.AUTH_SCREENSHOT_DIR,route+'-desktop.png')});}
        // Keyboard traversal visits the fields, visibility control, submit and switch.
        await page.getByLabel('Username',{exact:true}).focus();await page.keyboard.press('Tab');
        assert.equal(await page.locator('[name=password]').evaluate(e=>e===document.activeElement),true);
        await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Show password'}).evaluate(e=>e===document.activeElement),true);
        let posts=0;await page.route(base+'/'+route,r=>{if(r.request().method()==='POST')posts++;return r.continue();});
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('[name=password]').getAttribute('type'),'text');
        assert.equal(await page.getByRole('button',{name:'Hide password'}).getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Enter');assert.equal(posts,0);
        assert.equal(await page.locator('[name=password]').getAttribute('type'),'password');
        await page.evaluate(()=>document.activeElement.blur());
        for(const width of [768,390,320]){
          await page.setViewportSize({width,height:844});
          const identity=await page.locator('.auth-identity').boundingBox();
          const form=await page.locator('.auth-panel').boundingBox();
          assert.ok(width<=700 ? identity.y+identity.height<=form.y+1 :
            route==='login' ? identity.x<form.x : form.x<identity.x);
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          if(width<=700)assert.equal(await page.locator('.auth-identity').evaluate(node=>getComputedStyle(node,'::before').display),'none');
          if(process.env.AUTH_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.AUTH_SCREENSHOT_DIR,route+'-'+width+'.png')});
        }
        await page.setViewportSize({width:320,height:340});
        await page.locator('.auth-switch').scrollIntoViewIfNeeded();
        const footer=await page.locator('.auth-switch').boundingBox();
        assert(footer.y>=0&&footer.y+footer.height<=340);
        await page.locator('.auth-switch a').click();await page.waitForURL(base+'/'+(route==='login'?'register':'login'));
      });
    }
    for(const route of ['login','register']) {
      await scenario(route+' rejection preserves live inputs without reflecting password',async page=>{
        await page.goto(base+'/'+route);await fill(page);
        if(route==='register') {
          // Exercise the real server validation; this fake DB has no UNIQUE constraint.
          await page.locator('.auth-form').evaluate(f=>{f.noValidate=true;});
          await page.getByLabel('Password',{exact:true}).fill('short');
        }
        await submit(page);await page.locator('.auth-error').waitFor();
        await restored(page,route==='login'?'Log in':'Create account');
        assert.ok((await page.locator('.auth-error').textContent()).includes(route==='login'?'Invalid username or password':'Password must be'));
        assert.equal(await page.locator('[name=username]').inputValue(),'Account 1');
        assert.equal(await page.locator('[name=password]').inputValue(),route==='login'?'synthetic-wrong-password':'short');
        assert.equal(await page.locator('[name=password]').getAttribute('value'),null);
        assert.ok(!(await page.content()).includes('synthetic-wrong-password'));
        assert.equal(await page.evaluate(()=>JSON.stringify({...sessionStorage,...localStorage}).includes('synthetic-wrong-password')),false);
      });
      await scenario(route+' spinner, single POST and network recovery',async page=>{
        await page.goto(base+'/'+route);await fill(page,route==='register');
        let calls=0,release;const gate=new Promise(r=>{release=r;});
        await page.route(base+'/'+route,async r=>{calls++;await gate;return r.abort();});
        await submit(page);
        await page.waitForFunction(()=>document.querySelector('.auth-submit').disabled);
        assert.equal(await page.locator('.auth-submit-label').textContent(),route==='login'?'Logging in…':'Creating account…');
        assert.equal(await page.locator('.auth-form').getAttribute('aria-busy'),'true');
        assert.equal(await page.locator('.auth-spinner').isVisible(),true);
        assert.equal(await page.locator('.auth-spinner').evaluate(e=>getComputedStyle(e).animationName),'none');
        assert.equal(calls,1);release();await page.locator('.auth-error').waitFor();
        await restored(page,route==='login'?'Log in':'Create account');assert.equal(calls,1);
        assert.equal(await page.locator('[name=password]').inputValue(),'synthetic-wrong-password');
      },{reducedMotion:'reduce'});
    }
    await scenario('Long validation notices leave fields and submit reachable on a short screen',async page=>{
      for(const route of ['login','register']){
        await page.goto(base+'/'+route);await fill(page,route==='register');
        await page.route(base+'/'+route,request=>request.request().method()==='POST'
          ? request.fulfill({status:400,contentType:'text/html',body:'<p class="auth-error">'+'Synthetic validation notice. '.repeat(30)+'</p>'})
          : request.continue(),{times:1});
        await page.locator('.auth-submit').click();
        await page.getByRole('alert').waitFor();
        assert(await page.getByRole('alert').evaluate(n=>n.textContent.length>700&&n.scrollWidth<=n.clientWidth),route+' validation notice fits');
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route+' short page does not overflow horizontally');
        const username=page.getByLabel('Username',{exact:true}),submit=page.locator('.auth-submit');
        await username.scrollIntoViewIfNeeded();
        const field=await username.boundingBox();assert(field.y>=-1&&field.y+field.height<=341,route+' username is on screen: '+JSON.stringify(field));
        await submit.scrollIntoViewIfNeeded();
        const button=await submit.boundingBox();
        assert(button.y>=-1&&button.y+button.height<=341,route+' submit is on screen: '+JSON.stringify(button));
        await page.waitForFunction(()=>!document.querySelector('.auth-submit').disabled);
      }
    },{viewport:{width:320,height:340}});
    await scenario('CSRF rejection refreshes token and retains inputs',async page=>{
      await page.goto(base+'/login');await fill(page);
      await page.locator('[name=csrf_token]').evaluate(e=>{e.value='synthetic-invalid-token';});
      await submit(page);await page.locator('.auth-error').waitFor();await restored(page,'Log in');
      assert.notEqual(await page.locator('[name=csrf_token]').inputValue(),'synthetic-invalid-token');
      assert.equal(await page.locator('[name=password]').inputValue(),'synthetic-wrong-password');
    });
    await scenario('successful login uses normal same-origin redirect',async page=>{
      await page.goto(base+'/login');await page.getByLabel('Username',{exact:true}).fill('Account 1');
      await page.getByLabel('Password',{exact:true}).fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      assert.equal(await page.locator('.auth-card').count(),0);
      assert.equal(await page.locator('body').evaluate(node=>getComputedStyle(node).backgroundImage),'none');
      await page.locator('form[action="/logout"]').evaluate(form=>form.requestSubmit());
      await page.waitForURL(base+'/login');
      assert.equal(await page.locator('html').getAttribute('data-theme'),null);
    });
    await scenario('successful registration uses normal same-origin redirect',async page=>{
      await page.goto(base+'/register');await fill(page,true);await page.locator('.auth-submit').click();
      await page.waitForURL(base+'/login');assert.equal(await page.locator('.auth-panel h1').textContent(),'Welcome back');
    });
    await scenario('native fallback retains usable form without JavaScript',async page=>{
      await page.goto(base+'/register');assert.equal(await page.locator('.auth-password-toggle').isVisible(),false);
      assert.equal(await page.locator('.auth-form').getAttribute('method'),'POST');
      assert.equal(await page.locator('[name=csrf_token]').inputValue().then(Boolean),true);
    },{javaScriptEnabled:false});
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
