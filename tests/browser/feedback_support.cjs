/* Focused Feedback & Support UI checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization','--automation','--support'],{stdio:['ignore','pipe','pipe']});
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
    async function login(page) {
      if(cookies)await page.context().addCookies(cookies);
      else {await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');await page.locator('[name=password]').fill('offline-browser-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies();}
      await page.goto(base+'/?conversation_id=1');
      await page.evaluate(()=>fetch('/__test__/support-reset',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken}}));
    }
    async function open(page) {await login(page);await page.goto(base+'/support');await page.locator('#support-title').waitFor();}
    async function fill(page,kind='error') {
      if(kind==='error')await page.locator('#support-feature').selectOption('chat');
      else {await page.locator('#share-feedback').click();await page.locator('#support-kind').selectOption(kind);}
      await page.locator('#support-title').fill(kind+' title');await page.locator('#support-details').fill('Synthetic user-provided details.');
      if(kind==='review')await page.locator('[name=rating][value="5"]').check();
    }
    async function reset(page,mode) {
      return page.evaluate(async mode=>(await fetch('/__test__/support-reset',{method:'POST',headers:{'X-CSRF-Token':document.querySelector('#support-csrf').value},body:new URLSearchParams({mode})})).status,mode);
    }
    await scenario('account Support entry preserves saved conversation draft and has no chat/provider submissions',async page=>{
      await login(page);await page.locator('#prompt-input').fill('Protected unsent draft');
      const posts=[];page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
      await page.locator('#account-trigger').click();await page.locator('#account-menu a[href="/support"]').click();await page.waitForURL(base+'/support');
      assert.equal(await page.locator('h1').textContent(),'Feedback & Support');assert.deepEqual(posts,[]);
      await page.goBack();assert.equal(await page.locator('#prompt-input').inputValue(),'Protected unsent draft');
    });
    for(const width of [320,390])await scenario('mobile account entry opens Support without conflicting overlays at '+width,async page=>{
      await login(page);await page.locator('#prompt-input').fill('Mobile draft');await page.locator('#sidebar-toggle').click();await page.locator('#account-trigger').click();
      await page.locator('#account-menu a[href="/support"]').click();await page.waitForURL(base+'/support');assert.equal(await page.locator('#support-form').isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.goBack();assert.equal(await page.locator('#prompt-input').inputValue(),'Mobile draft');
    },{viewport:{width,height:844}});
    for(const kind of ['error','feedback','suggestion','review']) await scenario(kind+' category and private saved receipt',async page=>{
      await open(page);await fill(page,kind);assert.equal(await page.locator('#support-preview, .preview, pre').count(),0);
      let payload;page.on('request',r=>{if(r.url()===base+'/support/submissions')payload=r.postDataJSON();});
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();
      assert.match(await page.locator('#support-success').textContent(),/Saved. Reference: [0-9a-f-]{36}/);
      assert.equal(await page.locator('#support-success-done').evaluate(n=>n===document.activeElement),true);
      assert.equal(await page.locator('#support-success-dialog').evaluate(n=>n.open),true);
      assert.equal(await page.locator('#support-another').count(),0);
      assert.equal(await page.locator('#support-submit').isDisabled(),true);
      assert.equal(payload.kind,kind);assert.equal(payload.rating,kind==='review'?5:null);assert.equal(payload.feature,kind==='error'?'chat':null);
      assert(!('user_id' in payload));assert(!('status' in payload));assert(!('diagnostics' in payload));
      assert.equal(payload.include_diagnostics,kind==='error');assert.equal(await page.locator('#support-title').inputValue(),kind+' title');
    });
    await scenario('review requires a star and other categories never submit one',async page=>{
      await open(page);await page.locator('#share-feedback').click();await page.locator('#support-kind').selectOption('review');await page.locator('#support-title').fill('Review');await page.locator('#support-details').fill('Details');
      let posts=0;page.on('request',r=>{if(r.url()===base+'/support/submissions')posts++;});
      await page.locator('#support-submit').click();assert.equal(posts,0);
      await page.locator('[name=rating][value="1"]').check();await page.locator('#support-kind').selectOption('suggestion');
      assert.equal(await page.locator('#review-rating').isVisible(),false);assert.equal(await page.locator('[name=rating][value="1"]').isDisabled(),true);
      let sent;page.on('request',r=>{if(r.url()===base+'/support/submissions')sent=r.postDataJSON();});
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert.equal(sent.rating,null);
    });
    await scenario('diagnostics remain optional and opt-out omits all context',async page=>{
      await open(page);await fill(page);
      assert.equal(await page.locator('#conversation-consent').isVisible(),false);
      await page.locator('#include-diagnostics').uncheck();assert.equal(await page.locator('#include-conversation').isDisabled(),true);
      let sent;page.on('request',r=>{if(r.url()===base+'/support/submissions')sent=r.postDataJSON();});
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert.equal(sent.include_diagnostics,false);assert.equal(sent.include_conversation,false);
    });
    await scenario('contextual recovery Report action is manual, bounded and has no sensitive URL',async page=>{
      await login(page);await saveGraphite(page);let submissions=0;page.on('request',r=>{if(r.url()===base+'/support/submissions')submissions++;});
      await page.evaluate(()=>{const n=document.createElement('div');n.className='recovery-notice';n.textContent='Private prompt and stack must not be attached';document.querySelector('.chat').append(n);});
      await page.locator('.report-support-issue').waitFor();assert.equal(submissions,0);
      await page.locator('.report-support-issue').click();await page.waitForURL(base+'/support/context');
      assert.deepEqual(await pagePaint(page),['none','rgb(20, 20, 20)']);
      assert.equal(await page.locator('#support-feature').inputValue(),'chat');assert.equal(await page.locator('#include-conversation').isChecked(),false);
      await page.locator('#include-conversation').check();assert.equal(submissions,0);
      let sent;page.on('request',r=>{if(r.url()===base+'/support/submissions')sent=r.postDataJSON();});
      await fill(page);await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert.equal(submissions,1);assert.equal(sent.include_conversation,true);assert(!JSON.stringify(sent).includes('Private prompt'));assert(!('diagnostics' in sent));
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#support-success-done').click()]);
      assert.equal(page.url(),base+'/support');assert.equal(submissions,1);
      assert.equal(await page.locator('#conversation-consent').isVisible(),false);
      assert.equal(await page.locator('#support-feature').inputValue(),'');
    });
    for(const kind of ['error','feedback','suggestion','review']) await scenario(kind+' accepts blank Details while required fields stay enforced',async page=>{
      await open(page);await fill(page,kind);
      assert.equal(await page.locator('#support-title').getAttribute('required'),'');
      assert.equal(await page.locator('#support-details').getAttribute('required'),null);
      assert.match(await page.locator('label[for=support-details]').textContent(),/Optional/);
      await page.locator('#support-details').fill(' \t ');await page.locator('#support-title').fill('   ');
      let sent,posts=0;page.on('request',r=>{if(r.url()===base+'/support/submissions'){sent=r.postDataJSON();posts++;}});
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();assert.equal(posts,0);
      await page.locator('#support-title').fill('Required title');
      if(kind==='error'){
        await page.locator('#support-feature').selectOption('');await page.locator('#support-submit').click();assert.equal(posts,0);
        await page.locator('#support-feature').selectOption('other');
      }
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert.equal(sent.details,'');assert.equal(posts,1);
    });
    await scenario('category switches preserve entered text and required labels',async page=>{
      await open(page);await fill(page);const labels={feedback:'Feedback title',suggestion:'Feature idea',review:'Review title'};
      await page.locator('#share-feedback').click();
      for(const kind of ['feedback','suggestion','review']){
        await page.locator('#support-kind').selectOption(kind);assert.equal(await page.locator('#support-title-label').textContent(),labels[kind]);
        assert.equal(await page.locator('#support-title').inputValue(),'error title');assert.equal(await page.locator('#support-details').inputValue(),'Synthetic user-provided details.');
        assert.equal(await page.locator('#support-diagnostics').isVisible(),false);assert.equal(await page.locator('#support-feature').isDisabled(),true);
      }
      await page.locator('#report-error').click();assert.equal(await page.locator('#support-feature').inputValue(),'chat');assert.equal(await page.locator('#support-title-label').textContent(),'What went wrong?');
      assert.equal(await page.locator('#support-preview, .preview, pre').count(),0);
    });
    for(const kind of ['error','feedback','suggestion','review']) for(const dismissal of ['done','close','escape']) await scenario(kind+' success '+dismissal+' loads fresh form and permits a distinct submission',async page=>{
      await open(page);await fill(page,kind);
      const token=await page.locator('#support-config').evaluate(n=>JSON.parse(n.textContent).token);
      const submitted=[];page.on('request',r=>{if(r.url()===base+'/support/submissions')submitted.push(r.postDataJSON());});
      await page.locator('#support-submit').click();await page.locator('#support-success-dialog[open]').waitFor();
      const first=await page.locator('#support-success').textContent();
      assert.equal(await page.locator('#support-success-done').isEnabled(),true);
      assert.equal(await page.locator('#support-success-close').isEnabled(),true);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'support-success-done');
      await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'support-success-close');
      await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'support-success-done');
      await page.locator('#support-form').evaluate(n=>n.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));
      assert.equal(submitted.length,1);
      const navigating=page.waitForNavigation({waitUntil:'domcontentloaded'});
      if(dismissal==='escape')await page.keyboard.press('Escape');
      else await page.locator('#support-success-'+dismissal).click();
      await navigating;
      assert.equal(page.url(),base+'/support');
      const fresh=await page.locator('#support-config').evaluate(n=>JSON.parse(n.textContent).token);
      assert.notEqual(fresh,token);assert.equal(submitted.length,1);
      assert.equal(await page.locator('#support-title').inputValue(),'');assert.equal(await page.locator('#support-details').inputValue(),'');
      assert.equal(await page.locator('[name=rating]:checked').count(),0);
      assert.equal(await page.locator('#include-conversation').isChecked(),false);
      assert.equal(await page.locator('#support-submit').isEnabled(),true);
      assert.equal(await page.locator('#support-success-dialog').evaluate(n=>n.open),false);
      await fill(page,kind);await page.locator('#support-submit').click();await page.locator('#support-success-dialog[open]').waitFor();
      assert.equal(submitted.length,2);assert.notEqual(submitted[0].submission_token,submitted[1].submission_token);
      assert.notEqual(await page.locator('#support-success').textContent(),first);
    });
    for(const status of [401,403,409,429,503]) await scenario('unconfirmed '+status+' response never opens success or refreshes token',async page=>{
      await open(page);await fill(page);
      const original=await page.locator('#support-config').textContent();
      await page.route(base+'/support/submissions',route=>route.fulfill({status,json:{error:'Submission not confirmed.'}}));
      let posts=0;page.on('request',r=>{if(r.url()===base+'/support/submissions')posts++;});
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();
      assert.equal(await page.locator('#support-success-dialog').evaluate(n=>n.open),false);
      assert.equal(await page.locator('#support-config').textContent(),original);
      assert.equal(await page.locator('#support-title').inputValue(),'error title');
      assert.equal(await page.locator('#support-submit').isEnabled(),true);assert.equal(posts,1);
      assert.equal(await page.locator('#support-another').count(),0);
    });
    await scenario('successful HTTP status without a valid receipt keeps the original form for retry',async page=>{
      await open(page);await fill(page);
      const original=await page.locator('#support-config').textContent();
      await page.route(base+'/support/submissions',route=>route.fulfill({json:{reference:'not-a-confirmed-reference'}}));
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();
      assert.equal(await page.locator('#support-success-dialog').evaluate(n=>n.open),false);
      assert.equal(await page.locator('#support-config').textContent(),original);
      assert.equal(await page.locator('#support-title').inputValue(),'error title');
    });
    await scenario('pending duplicate clicks dispatch only one insert request',async page=>{
      await open(page);await fill(page,'feedback');let held,posts=0;
      await page.route(base+'/support/submissions',route=>{held=route;posts++;});
      await page.locator('#support-submit').click();await page.waitForFunction(()=>document.querySelector('#support-submit').textContent==='Submitting…');
      await page.locator('#support-form').evaluate(n=>{n.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));n.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));});assert.equal(posts,1);
      await held.fulfill({status:200,contentType:'application/json',body:JSON.stringify({reference:'12345678-1234-1234-1234-123456789abc'})});await page.locator('#support-success').waitFor();
    });
    await scenario('lost receipt retries same token and returns one persisted reference',async page=>{
      await open(page);await fill(page,'suggestion');let posts=0,first;
      await page.route(base+'/support/submissions',async route=>{
        posts++;if(posts===1){const response=await route.fetch();first=(await response.json()).reference;await route.abort();}else await route.continue();
      });
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();assert.equal(await page.locator('#support-details').inputValue(),'Synthetic user-provided details.');
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert((await page.locator('#support-success').textContent()).includes(first));assert.equal(posts,2);
    });
    for(const mode of ['missing','failure']) await scenario(mode+' migration/DB save failure preserves entered text safely',async page=>{
      await open(page);await fill(page);assert.equal(await reset(page,mode),200);
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();
      assert((await page.locator('#support-error').textContent()).includes('manual Support migration'));
      assert(!(await page.locator('#support-error').textContent()).includes('private DB'));assert.equal(await page.locator('#support-title').inputValue(),'error title');assert.equal(await page.locator('#support-submit').isEnabled(),true);
    });
    await scenario('malformed proxy response is never shown as raw HTML or exception text',async page=>{
      await open(page);await fill(page);await page.route(base+'/support/submissions',route=>route.fulfill({status:500,contentType:'text/html',body:'<html>secret raw SQL or exception text</html>'}));
      await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();assert(!(await page.locator('#support-error').textContent()).includes('secret'));assert.equal(await page.locator('#support-title').inputValue(),'error title');
    });
    await scenario('persisted account limit returns clear 429 without touching chat',async page=>{
      await open(page);const result=await page.evaluate(async()=>{
        const getConfig=html=>JSON.parse(html.match(/<script id="support-config" type="application\/json">([\s\S]*?)<\/script>/)[1]);
        const statuses=[];
        for(let i=0;i<6;i++) {const cfg=getConfig(await(await fetch('/support')).text());const response=await fetch('/support/submissions',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':document.querySelector('#support-csrf').value},body:JSON.stringify({kind:'feedback',title:'Feedback '+i,details:'Synthetic',feature:null,rating:null,include_diagnostics:false,include_conversation:false,submission_token:cfg.token})});statuses.push(response.status);}
        return statuses;
      });assert.deepEqual(result,[200,200,200,200,200,429]);
      await fill(page);await page.locator('#support-submit').click();await page.locator('#support-error').waitFor();assert((await page.locator('#support-error').textContent()).includes('five'));
    });
    await scenario('user text remains input text and success never echoes it',async page=>{
      await open(page);await fill(page,'review');const text='<img src=x onerror="window.supportXss=true">';await page.locator('#support-title').fill(text);await page.locator('#support-details').fill('<script>window.supportXss=true</script>');
      assert.equal(await page.locator('#support-form img, #support-form script').count(),0);assert.equal(await page.evaluate(()=>window.supportXss),undefined);
      await page.locator('#support-submit').click();await page.locator('#support-success').waitFor();assert(!(await page.locator('#support-success').textContent()).includes('<img'));
    });
    await scenario('touch rating labels stay accessible and keyboard arrows select stars',async page=>{
      await open(page);await fill(page,'review');
      for(const choice of await page.locator('.star-choice').all())assert((await choice.boundingBox()).height>=44);
      await page.locator('[name=rating][value="1"]').focus();await page.keyboard.press('Space');await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('[name=rating][value="2"]').isChecked(),true);
      await page.locator('#support-details').fill('');await page.locator('#support-submit').tap();await page.locator('#support-success').waitFor();
      await page.setViewportSize({width:320,height:300});
      const box=await page.locator('#support-success-dialog').boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=321&&box.y+box.height<=301);
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#support-success-done').tap()]);
      assert.equal(await page.locator('#support-title').inputValue(),'');assert.equal(await page.locator('#support-submit').isEnabled(),true);
    },{viewport:{width:320,height:844},hasTouch:true,isMobile:true});
    async function saveGraphite(page) {
      const csrf=await page.evaluate(()=>chatPageConfig.csrfToken);
      const saved=await page.request.post(base+'/dashboard/profile',{form:{csrf_token:csrf,action:'appearance',appearance:'graphite'}});
      assert.equal(saved.status(),200);
    }
    async function pagePaint(page) {
      return page.locator('body').evaluate(node=>{
        const css=getComputedStyle(node);
        return [css.backgroundImage,css.backgroundColor];
      });
    }
    for(const width of [1366,390]) await scenario('Graphite stays solid across chat and Support at '+width,async page=>{
      await login(page);
      await saveGraphite(page);
      await page.reload();
      assert.equal(await page.locator('html').getAttribute('data-theme'),'graphite');
      const expected=await pagePaint(page);
      assert.deepEqual(expected,['none','rgb(20, 20, 20)']);
      if(process.env.SUPPORT_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,'chat-'+width+'.png')});
      await page.goto(base+'/support');assert.deepEqual(await pagePaint(page),expected);
      await fill(page,'review');assert.deepEqual(await pagePaint(page),expected);
      await page.reload();
      await fill(page,'review');await page.locator('#support-submit').scrollIntoViewIfNeeded();
      assert.deepEqual(await pagePaint(page),expected);
      await page.locator('#support-submit').click();await page.locator('#support-success-dialog[open]').waitFor();
      assert.deepEqual(await pagePaint(page),expected);
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#support-success-done').click()]);
      assert.deepEqual(await pagePaint(page),expected);
    },{viewport:{width,height:768}});
    await scenario('Support centers when it fits and scrolls to the submit action on short screens',async page=>{
      await page.setViewportSize({width:1440,height:1000});
      await open(page);
      const main=page.locator('.support-page'),submit=page.locator('#support-submit');
      const box=await main.boundingBox();
      assert(Math.abs(box.x-(1440-box.x-box.width))<=1);
      assert(Math.abs(box.y-(1000-box.y-box.height))<=1);
      assert(await submit.evaluate(button=>{
        const style=getComputedStyle(button), canvas=document.createElement('canvas').getContext('2d');
        canvas.fillStyle=style.getPropertyValue('--accent').trim();
        return canvas.fillStyle===(() => {canvas.fillStyle=style.backgroundColor;return canvas.fillStyle;})();
      }));
      await page.setViewportSize({width:320,height:340});
      await page.locator('#share-feedback').click();
      await page.locator('#support-kind').selectOption('review');
      assert(await main.evaluate(n=>n.getBoundingClientRect().top>=0&&n.scrollWidth<=n.clientWidth));
      await submit.scrollIntoViewIfNeeded();
      const submitBox=await submit.boundingBox();
      assert(submitBox.y>=0&&submitBox.y+submitBox.height<=340);
    });

    await scenario('Sidebar controls align and Help closes only on a genuine backdrop gesture',async page=>{
      await login(page);
      const launcher=page.locator('#account-trigger'),dialog=page.locator('#help-about-dialog');
      for(const width of [1440,390]){
        await page.setViewportSize({width,height:720});
        if(width<700 && !await page.evaluate(()=>document.body.classList.contains('sidebar-open')))
          await page.locator('#sidebar-toggle').click();
        await page.waitForFunction(()=>Math.abs(document.getElementById('conversation-sidebar').getBoundingClientRect().left)<1);
        const rows=await page.locator('.conversation-menu > .new-chat, .conversation-menu > .archive-navigation, #conversation-search')
          .evaluateAll(nodes=>nodes.map(node=>{
            const {x,y,width,height}=node.getBoundingClientRect();
            const icon=(node.id==='conversation-search'?node.parentElement:node).querySelector('svg').getBoundingClientRect();
            return {x,y,width,height,iconX:icon.x,centerError:Math.abs(icon.y+icon.height/2-y-height/2)};
          }));
        assert.equal(rows.length,3);
        const first=rows[0];
        for(const row of rows){assert.equal(row.x,first.x);assert.equal(row.width,first.width);assert.equal(row.height,first.height);assert.equal(row.iconX,first.iconX);assert(row.centerError<=1);}
        assert.equal(rows[1].y-rows[0].y,rows[2].y-rows[1].y);
        await launcher.click();await page.locator('#help-about-launcher').click();await dialog.waitFor();
        const heading=dialog.getByRole('heading',{name:'Help & About',exact:true});
        await heading.click();assert(await dialog.isVisible());
        const title=await heading.boundingBox();
        await page.mouse.move(title.x+5,title.y+5);await page.mouse.down();await page.mouse.move(4,4,{steps:5});await page.mouse.up();
        assert(await dialog.isVisible());
        if(width===390)await page.touchscreen.tap(4,4);
        else await page.mouse.click(4,4);
        await dialog.waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.activeElement.id==='account-trigger');
      }
    },{hasTouch:true});

    await scenario('Help and About stay readable and keyboard accessible in six themes',async page=>{
      await login(page);
      const dialog=page.locator('#help-about-dialog'), guide=dialog.getByRole('region',{name:'Guide content'});
      const launcher=page.locator('#account-trigger'), topics=dialog.locator('.help-topic');
      const names=['Getting started','Conversations & Projects','Models & Fallback','Personal API Keys',
        'Messages & Productivity','Memory & Dropbox','Today, Tasks & Assistant','Assistant Settings & Approvals',
        'Personal & Project Memory','Knowledge & Document Retrieval','File Attachments','Voice & Audio','Personalization','Keyboard Shortcuts','Support & Privacy'];
      const launch=async()=>{
        // setViewportSize may resolve before the matchMedia change handler runs.
        await page.waitForFunction(()=>{
          const open=matchMedia('(max-width:700px)').matches
            ? document.body.classList.contains('sidebar-open')
            : !document.body.classList.contains('sidebar-collapsed');
          return document.getElementById('conversation-sidebar').inert===!open &&
            document.getElementById('sidebar-toggle').getAttribute('aria-expanded')===String(open);
        });
        if(await page.locator('#conversation-sidebar').evaluate(n=>n.inert))await page.locator('#sidebar-toggle').click();
        await page.waitForFunction(()=>Math.abs(document.getElementById('conversation-sidebar').getBoundingClientRect().left)<1);
        await launcher.click();await page.locator('#help-about-launcher').click();
        await dialog.waitFor();
      };
      const themes=['graphite','porcelain','dark','espresso','forest','plum'];
      const dimensions=[[1440,900],[1920,1080],[768,560],[390,844],[320,720],[384,260]];
      const checkLayout=()=>guide.evaluate(n=>{
        const shell=n.closest('dialog').getBoundingClientRect();
        const header=n.previousElementSibling.getBoundingClientRect();
        return n.clientHeight>0&&n.scrollWidth<=n.clientWidth+1&&shell.left>=0&&shell.right<=innerWidth&&
          shell.top>=0&&shell.bottom<=innerHeight&&header.bottom<=n.getBoundingClientRect().top+1;
      });
      const contrast=selector=>guide.locator(selector).first().evaluate(node=>{
        function rgb(value){return value.match(/[\d.]+/g).slice(0,3).map(Number);}
        function luminance(values){return values.map(v=>v/255).map(v=>v<0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4))
          .reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);}
        const foreground=luminance(rgb(getComputedStyle(node).color));
        let background=node;
        while(getComputedStyle(background).backgroundColor==='rgba(0, 0, 0, 0)')background=background.parentElement;
        const base=luminance(rgb(getComputedStyle(background).backgroundColor));
        return (Math.max(foreground,base)+0.05)/(Math.min(foreground,base)+0.05);
      });
      let newExternalImages=0;
      page.on('request',r=>{if(r.resourceType()==='image'&&new URL(r.url()).origin!==base)newExternalImages++;});
      for(const [width,height] of dimensions){
        await page.setViewportSize({width,height});
        await launch();
        const help=dialog.getByRole('button',{name:'Help',exact:true});
        const about=dialog.getByRole('button',{name:'About',exact:true});
        assert.equal(await help.getAttribute('aria-pressed'),'true');
        assert.deepEqual(await topics.locator('summary strong').allTextContents(),names);
        assert.equal(await dialog.locator('.help-topic[open]').count(),0);
        assert.equal(await guide.evaluate(n=>n.scrollTop),0);
        assert(await dialog.getByRole('button',{name:/Take a guided tour/}).isVisible());
        for(const theme of themes){
          await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
          assert(await checkLayout(),theme+' Help '+width);
          assert(await contrast('.help-topic .guide-row-label > span')>=4.5,theme+' Help contrast');
          await about.click();
          assert(await checkLayout(),theme+' About '+width);
          assert(await contrast('.about-stack li > span')>=4.5,theme+' About contrast');
          assert(await dialog.locator('.about-providers strong').last().evaluate(element=>
            element.getBoundingClientRect().height<=parseFloat(getComputedStyle(element).lineHeight)+1),theme+' OpenRouter label '+width);
          await help.click();
        }
        await page.evaluate(theme=>document.documentElement.dataset.theme=theme,width===320?'porcelain':'graphite');
        const fileTopic=topics.filter({hasText:"File Attachments"});
        const voiceTopic=topics.filter({hasText:"Voice & Audio"});
        await fileTopic.locator('summary').press('Enter');
        assert(await fileTopic.evaluate(e=>e.open));
        assert.match(await fileTopic.innerText(),/12,000 extracted characters/);
        if(width===390)await voiceTopic.locator('summary').tap();
        else await voiceTopic.locator('summary').press('Space');
        assert.equal(await fileTopic.evaluate(e=>e.open),false);
        assert.match(await voiceTopic.innerText(),/60 seconds/);
        assert.equal(await dialog.locator('.help-topic[open]').count(),1);
        const keys=topics.nth(3);
        await keys.locator('summary').click();
        assert.deepEqual(await keys.getByRole('link').evaluateAll(links=>links.map(a=>[a.href,a.target,a.rel])),
          ['https://aistudio.google.com/apikey','https://console.groq.com/keys','https://openrouter.ai/settings/keys']
            .map(href=>[href,'_blank','noopener noreferrer']));
        await keys.locator('summary').click();
        await guide.focus();await page.keyboard.press('Home');
        await page.waitForFunction(()=>document.querySelector('.help-about-content').scrollTop===0);
        if(process.env.SUPPORT_SCREENSHOT_DIR&&[1440,320].includes(width)){
          await page.mouse.move(0,0);
          await dialog.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,'TARVX-Help-'+width+'.png')});
        }
        await guide.focus();await page.keyboard.press('End');
        await page.waitForFunction(()=>{const n=document.querySelector('.help-about-content');return n.scrollTop+n.clientHeight>=n.scrollHeight-1;});
        const before=await dialog.boundingBox();
        await about.press('Enter');
        assert.deepEqual(await dialog.boundingBox(),before);
        // Match the one-CSS-pixel rounding tolerance used for the End position.
        assert(Math.abs(await guide.evaluate(n=>n.scrollTop))<=1, 'About must reset to the top');
        assert.deepEqual(await dialog.locator('.about-providers strong').allTextContents(),['Gemini','Groq','OpenRouter']);
        assert.equal(await dialog.locator('.about-features li').count(),14);
        assert.deepEqual(await dialog.locator('.about-stack strong').allTextContents(),['Python','Flask','JavaScript','Supabase','Vercel','GitHub','Gemini embeddings']);
        assert.deepEqual(await dialog.locator('img').evaluateAll(images=>images.map(i=>[new URL(i.src).pathname,i.naturalWidth>0])),
          [['/static/tarvx-mark.svg',true],['/static/tarvx-wordmark.svg',true]]);
        const engineering=dialog.locator('.about-engineering');
        assert.equal(await engineering.evaluate(e=>e.open),false);
        const link=dialog.getByRole('link',{name:'View TARVX on GitHub'});
        assert.equal(await link.getAttribute('href'),'https://github.com/FunDood155/ai_api_playground');
        assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
        if(process.env.SUPPORT_SCREENSHOT_DIR&&[1440,320].includes(width))
          await dialog.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,'TARVX-About-'+width+'.png')});
        await engineering.locator('summary').press('Enter');
        assert.match(await engineering.innerText(),/AES-GCM/);
        if(width===1440)await dialog.getByRole('button',{name:'Close'}).click();
        else await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        await page.waitForFunction(()=>document.activeElement.id==='account-trigger');
      }
      assert.equal(newExternalImages,0);
      await page.locator('#prompt-input').fill('Draft kept through Help and Support');
      const posts=[];page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
      await launch();
      await dialog.getByRole('link',{name:'Feedback & Support'}).click();
      await page.waitForURL(base+'/support');
      assert.equal(await page.locator('h1').textContent(),'Feedback & Support');
      await page.goBack();
      assert.equal(await page.locator('#prompt-input').inputValue(),'Draft kept through Help and Support');
      assert.deepEqual(posts,[]);
    },{hasTouch:true,reducedMotion:'reduce'});
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) for(const width of [1366,320,390]) await scenario(theme+' Support fits '+width+'px, keyboard controls and light/dark contrast',async page=>{
      await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      const paint=await page.locator('body').evaluate(n=>{
        const style=getComputedStyle(n);
        return {image:style.backgroundImage,base:style.backgroundColor,theme:style.getPropertyValue('--bg').trim()};
      });
      assert.equal(paint.image,'none');
      const baseColor=await page.evaluate(themeColor=>{
        const sample=document.createElement('span');sample.style.color=themeColor;
        document.body.append(sample);
        const color=getComputedStyle(sample).color;sample.remove();return color;
      },paint.theme);
      assert.equal(paint.base,baseColor);
      await page.locator('#share-feedback').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#support-title').evaluate(n=>n===document.activeElement),true);
      await page.locator('#report-error').click();await fill(page);
      for(const id of ['support-title','support-details','support-feature','support-submit']){const b=await page.locator('#'+id).boundingBox();assert(b.x>=0&&b.x+b.width<=width+1);}
      if(process.env.SUPPORT_SCREENSHOT_DIR&&theme==='graphite'&&[1366,320].includes(width))await page.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,'error-'+width+'.png'),fullPage:true});
      await fill(page,'review');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      const contrast=await page.locator('#support-kind').evaluate(n=>{const s=getComputedStyle(n);return s.color!==s.backgroundColor;});assert.equal(contrast,true);
      for(const id of ['support-title','support-details','support-kind']){const box=await page.locator('#'+id).boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);}
      if(process.env.SUPPORT_SCREENSHOT_DIR&&['graphite','porcelain'].includes(theme))await page.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,theme+'-'+width+'.png'),fullPage:true});
      const back=page.locator('.support-back');assert.equal(await back.getAttribute('href'),'/');
      assert((await back.boundingBox()).height>=44);
      await page.locator('#support-submit').click();await page.locator('#support-success-dialog[open]').waitFor();
      const box=await page.locator('#support-success-dialog').boundingBox();
      assert(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=844+1);
      assert(Math.abs(box.x+box.width/2-width/2)<=2);assert(Math.abs(box.y+box.height/2-844/2)<=2);
      assert.equal(await page.locator('#support-success-done').evaluate(n=>n===document.activeElement),true);
      if(process.env.SUPPORT_SCREENSHOT_DIR&&['graphite','porcelain'].includes(theme))await page.screenshot({path:path.join(process.env.SUPPORT_SCREENSHOT_DIR,'success-'+theme+'-'+width+'.png')});
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.keyboard.press('Escape')]);
      assert.equal(await page.locator('#support-submit').isEnabled(),true);
    },{viewport:{width,height:844}});
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  }finally{clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
