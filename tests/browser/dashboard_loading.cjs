/* Optional dashboard loading checks with the existing fake server and Playwright runtime.
 * Uses synthetic accounts only; no external requests or dependency installation.
 * Environment prerequisites match smoke.cjs; no live accounts/services.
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
    ['-u',path.join(__dirname,'server.py'),'--dashboard-loading'],{stdio:['ignore','pipe','pipe']});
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
    async function open(page,context,tab='profile') {
      if(cookies)await context.addCookies(cookies);
      else {
        await page.goto(base+'/login');
        await page.locator('[name=username]').fill('Account 1');
        await page.locator('[name=password]').fill('offline-browser-only');
        await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
        cookies=await context.cookies();
      }
      await page.goto(base+'/dashboard?tab='+tab);
    }
    const postForm=(page,action)=>page.locator('form').filter({has:page.locator('input[name=action][value="'+action+'"]')});
    async function loading(page,form,button,label,act,verifyRequest) {
      let requests=0,release,arrived,observed;
      const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
      const state=new Promise(r=>{observed=r;});
      await page.exposeFunction('captureDashboardLoading',observed);
      const handler=async route=>{
        const request=route.request();
        if(!request.isNavigationRequest())return route.continue();
        requests++;arrived(request);await gate;return route.continue();
      };
      const target=base+(act==='GET'?'/dashboard?**':'/dashboard/profile');
      await page.route(target,handler);
      const before=await button.boundingBox();
      // Observe the real submit event after dashboard.js, before native navigation
      // replaces its document. Do not cancel or replace the page submission.
      await form.evaluate(f=>f.addEventListener('submit',()=>{
        const b=f.querySelector('[data-loading-label]'),spinner=b.querySelector('.dashboard-button-spinner');
        const rect=b.getBoundingClientRect();
        window.captureDashboardLoading({disabled:b.disabled,label:b.getAttribute('aria-label'),busy:f.getAttribute('aria-busy'),
          visibility:getComputedStyle(spinner).visibility,animation:getComputedStyle(spinner).animationName,
          color:getComputedStyle(b).color,spinnerColor:getComputedStyle(spinner).borderTopColor,
          x:rect.x,width:rect.width,csrfDisabled:!!f.querySelector('input[name=csrf_token]:disabled')});
      },{once:true}));
      try {
        await form.evaluate(f=>{f.requestSubmit();f.requestSubmit();});
        const request=await started,snapshot=await state;
        assert.equal(request.method(),act);verifyRequest(request);assert.equal(requests,1);
        assert.equal(snapshot.disabled,true);assert.equal(snapshot.label,label);assert.equal(snapshot.busy,'true');
        assert.equal(snapshot.visibility,'visible');assert.equal(snapshot.animation,'none');
        assert.equal(snapshot.color,snapshot.spinnerColor);
        assert.ok(Math.abs(before.width-snapshot.width)<1,'button width changed');
        assert.ok(snapshot.x>=0&&snapshot.x+snapshot.width<=391,'button extends beyond narrow viewport');
        assert.equal(snapshot.csrfDisabled,false);
        const navigation=page.waitForEvent('load');release();await navigation;
        assert.equal(requests,1,'duplicate submission must be prevented');
      } finally {release();await page.unroute(target,handler);}
    }
    for(const tab of ['overview','analytics']) {
      await scenario(tab+' Apply preserves GET fields and resets after navigation',async(page,context)=>{
        await open(page,context,tab);const form=page.locator('.period-form'),button=form.locator('[data-loading-label]');
        if(tab==='analytics'){
          await form.locator('[name=range]').selectOption('custom');
          await form.locator('[name=from]').fill('2026-10-20');await form.locator('[name=to]').fill('2026-10-24');
        }else await form.locator('[name=range]').selectOption('7');
        await loading(page,form,button,'Updating...','GET',request=>{
          const params=new URL(request.url()).searchParams;
          assert.equal(params.get('tab'),tab);assert.equal(params.get('range'),tab==='analytics'?'custom':'7');
          if(tab==='analytics'){assert.equal(params.get('from'),'2026-10-20');assert.equal(params.get('to'),'2026-10-24');}
          else assert.equal(params.has('from'),false);
        });
        assert.equal(await page.getByRole('button',{name:'Apply',exact:true}).isEnabled(),true);
        assert.equal(await page.locator('.period-form').getAttribute('aria-busy'),null);
        await page.goBack();await page.waitForFunction(()=>!document.querySelector('[data-loading-label]').disabled);
        assert.equal(await page.getByRole('button',{name:'Apply',exact:true}).isEnabled(),true);
      },{viewport:{width:390,height:844},reducedMotion:'reduce'});
    }
    const configs=[
      {action:'display_name',idle:'Save name',busy:'Saving...',fill:async form=>{await form.locator('[name=display_name]').fill('Synthetic Loading Name');},check:data=>assert.equal(data.get('display_name'),'Synthetic Loading Name')},
      {action:'appearance',idle:'Save Theme',busy:'Saving...',fill:async form=>{await form.locator('[name=appearance][value=forest]').check();},check:data=>assert.equal(data.get('appearance'),'forest')},
      {action:'password',idle:'Update password',busy:'Updating...',fill:async form=>{
        await form.locator('[name=current_password]').fill('offline-browser-only');
        await form.locator('[name=new_password]').fill('synthetic-new-password');await form.locator('[name=confirm_password]').fill('synthetic-new-password');
      },check:data=>{assert.equal(data.get('current_password'),'offline-browser-only');assert.equal(data.get('new_password'),'synthetic-new-password');assert.equal(data.get('confirm_password'),'synthetic-new-password');}}
    ];
    for(const config of configs){
      await scenario(config.idle+' POST retains values, feedback, scroll and panel state',async(page,context)=>{
        await open(page,context);
        await page.locator('.profile-identity-details').evaluate(e=>{e.open=true;});
        await page.locator('.profile-password-details').evaluate(e=>{e.open=true;});
        const form=postForm(page,config.action),button=form.locator('[data-loading-label]');
        await config.fill(form);await button.scrollIntoViewIfNeeded();const scroll=await page.evaluate(()=>scrollY);
        assert.ok(['espresso','forest'].includes(await page.locator('html').getAttribute('data-theme')));
        await loading(page,form,button,config.busy,'POST',request=>{
          const data=new URLSearchParams(request.postData());assert.equal(data.get('action'),config.action);assert.ok(data.get('csrf_token'));config.check(data);
        });
        const fresh=postForm(page,config.action);
        assert.equal(await fresh.getByRole('button',{name:config.idle,exact:true}).isEnabled(),true);
        assert.equal(await fresh.getAttribute('aria-busy'),null);
        assert.equal(await page.locator('.profile-feedback[data-feedback-kind=success]').count(),1);
        assert.equal(await page.locator('.profile-identity-details').evaluate(e=>e.open),true);
        assert.equal(await page.locator('.profile-password-details').evaluate(e=>e.open),true);
        await page.waitForFunction(y=>Math.abs(scrollY-y)<4,scroll);
        if(config.action==='display_name')assert.equal(await fresh.locator('[name=display_name]').inputValue(),'Synthetic Loading Name');
        if(config.action==='appearance')assert.equal(await page.locator('html').getAttribute('data-theme'),'forest');
        if(config.action==='password')assert.equal(await fresh.locator('[name=new_password]').inputValue(),'');
      },{viewport:{width:390,height:844},reducedMotion:'reduce'});
    }
    for(const config of configs){
      await scenario(config.idle+' server rejection returns normal label and error',async(page,context)=>{
        await open(page,context);await page.locator('.profile-password-details').evaluate(e=>{e.open=true;});
        const form=postForm(page,config.action),button=form.locator('[data-loading-label]');
        if(config.action==='display_name')await form.locator('[name=display_name]').evaluate(e=>{e.value='x'.repeat(61);});
        if(config.action==='appearance')await form.locator('[name=appearance]:checked').evaluate(e=>{e.value='synthetic-invalid';});
        if(config.action==='password'){
          await form.locator('[name=current_password]').fill('synthetic-wrong-password');await form.locator('[name=new_password]').fill('synthetic-new-password');await form.locator('[name=confirm_password]').fill('synthetic-new-password');
        }
        await loading(page,form,button,config.busy,'POST',()=>{});
        assert.equal(await postForm(page,config.action).getByRole('button',{name:config.idle,exact:true}).isEnabled(),true);
        assert.equal(await page.locator('.profile-feedback[data-feedback-kind=error]').count(),1);
        if(config.action==='password')assert.equal(await page.locator('.profile-password-details').evaluate(e=>e.open),true);
      },{viewport:{width:390,height:844},reducedMotion:'reduce'});
    }
    await scenario('Profile model settings link opens the current global editor and saves there',async(page,context)=>{
      await open(page,context);
      assert.equal(await postForm(page,'preferences').count(),0);
      await page.getByRole('link',{name:'Open global Models & Fallback in chat',exact:true}).click();
      await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor();
      await page.getByRole('radio',{name:'Automatic',exact:true}).check();
      const saved=page.waitForResponse(r=>r.url()===base+'/models/settings'&&r.request().method()==='POST');
      await page.locator('#tools-close').click();
      assert.equal((await saved).status(),200);
      await page.locator('#tools-window').waitFor({state:'hidden'});
      const settings=await (await page.request.get(base+'/models/settings')).json();
      assert.equal(settings.mode,'auto');
      await page.reload();
      assert.equal(await page.locator('#fallback-mode').inputValue(),'auto');
    });
    await scenario('Legacy profile preference POST is rejected without changing saved routing',async(page,context)=>{
      await open(page,context);
      const before=await (await page.request.get(base+'/models/settings')).json();
      const csrf=await page.locator('form [name=csrf_token]').first().inputValue();
      const response=await page.request.post(base+'/dashboard/profile',{form:{
        action:'preferences',csrf_token:csrf,default_model_id:'invalid',default_fallback_mode:'off'
      }});
      assert.equal(response.status(),200);
      await page.goto(base+'/dashboard?tab=profile');
      // The redirect consumed the flashed notice in the request context.
      assert.match(await response.text(),/Model settings are now global/);
      const after=await (await page.request.get(base+'/models/settings')).json();
      assert.equal(after.revision,before.revision);
      assert.equal(after.primary,before.primary);
      assert.equal(after.mode,before.mode);
    });
    await scenario('native invalid fields never enter loading or send',async(page,context)=>{
      let calls=0;await open(page,context,'overview');
      await page.route(base+'/dashboard**',route=>{if(route.request().isNavigationRequest())calls++;return route.continue();});
      for(const tab of ['overview','analytics']){
        if(tab==='analytics'){await page.goto(base+'/dashboard?tab=analytics');calls=0;}
        const form=page.locator('.period-form');await form.locator('[name=range]').selectOption('custom');
        await form.locator('[name=from]').fill('');await form.evaluate(f=>f.requestSubmit());
        assert.equal(await form.evaluate(f=>f.checkValidity()),false);
        assert.equal(await form.locator('[data-loading-label]').isDisabled(),false);
        assert.equal(await form.locator('.is-loading').count(),0);assert.equal(calls,0);
      }
      await page.goto(base+'/dashboard?tab=profile');calls=0;
      for(const action of ['display_name','password','appearance']){
        const form=postForm(page,action);
        if(action==='display_name')await form.locator('[name=display_name]').fill('');
        if(action==='password')await form.locator('[name=new_password]').evaluate(e=>{e.value='short';});
        if(action==='appearance')await form.locator('[name=appearance]').evaluateAll(es=>es.forEach(e=>{e.checked=false;}));
        await form.evaluate(f=>f.requestSubmit());assert.equal(await form.evaluate(f=>f.checkValidity()),false);
        assert.equal(await form.locator('.is-loading').count(),0);assert.equal(await form.locator('[data-loading-label]').isDisabled(),false);assert.equal(calls,0);
      }
    });
    await scenario('invalid chronological range retains server-side validation',async(page,context)=>{
      await open(page,context,'overview');const form=page.locator('.period-form');
      await form.locator('[name=range]').selectOption('custom');await form.locator('[name=from]').fill('2026-10-24');await form.locator('[name=to]').fill('2026-10-20');
      const response=page.waitForResponse(r=>r.request().isNavigationRequest()&&r.url().includes('/dashboard?'));
      const loaded=page.waitForEvent('load');
      await form.locator('[data-loading-label]').click();assert.equal((await response).status(),400);
      await loaded;assert.equal(await page.locator('.is-loading').count(),0);
    });
    await scenario('pageshow clears loading and duplicate lock; avatar stays excluded',async(page,context)=>{
      await open(page,context);
      const form=postForm(page,'display_name');
      // Simulate the browser restoring the same document, retaining its JS closure.
      await form.evaluate(f=>f.addEventListener('submit',e=>e.preventDefault()));
      await form.evaluate(f=>f.requestSubmit());assert.equal(await form.locator('.is-loading').count(),1);
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow')));
      assert.equal(await form.locator('.is-loading').count(),0);assert.equal(await form.locator('[data-loading-label]').isDisabled(),false);
      await form.evaluate(f=>f.requestSubmit());assert.equal(await form.locator('.is-loading').count(),1);
      // Persisted pageshow also keeps the existing theme/session revalidation reload.
      const reload=page.waitForEvent('load');await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await reload;
      assert.equal(await postForm(page,'display_name').locator('.is-loading').count(),0);
      assert.equal(await page.locator('#profile-avatar-form [data-loading-label]').count(),0);
      assert.deepEqual(await page.locator('form:has([data-loading-label]) [name=action]').evaluateAll(nodes=>nodes.map(node=>node.value).sort()),['appearance','display_name','password']);
    });
    await scenario('pageshow preserves a server-disabled submit button',async(page,context)=>{
      await open(page,context);
      const response=await page.request.get(base+'/dashboard?tab=profile');
      const html=(await response.text()).replace('<button data-loading-label="Saving..."','<button disabled data-loading-label="Saving..."');
      await page.route(base+'/dashboard?tab=profile',r=>r.fulfill({contentType:'text/html',body:html}));
      await page.goto(base+'/dashboard?tab=profile');
      const form=postForm(page,'display_name'),button=form.locator('[data-loading-label]');
      assert.equal(await button.isDisabled(),true);
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow')));
      assert.equal(await button.isDisabled(),true);assert.equal(await form.locator('.is-loading').count(),0);
    });
    await scenario('accepted avatar auto-save and chat send remain functional',async(page,context)=>{
      await open(page,context);await page.locator('.profile-identity-details').evaluate(e=>{e.open=true;});
      let release,arrived,observed;
      const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;}),state=new Promise(r=>{observed=r;});
      await page.exposeFunction('captureAvatarStatus',observed);
      await page.locator('#profile-avatar-form').evaluate(f=>f.addEventListener('submit',()=>{
        window.captureAvatarStatus(document.querySelector('#profile-avatar-status').textContent);
      },{once:true}));
      const handler=async r=>{arrived(r.request());await gate;return r.continue();};
      await page.route(base+'/dashboard/profile',handler);
      try {
        const select=page.locator('#avatar-preset');const options=await select.locator('option').evaluateAll(es=>es.map(e=>e.value));
        await select.selectOption(options.find(v=>v&&v!=='initial'));
        const request=await started;assert.ok(/name="action"\r?\n\r?\navatar/.test(request.postData()));
        assert.equal(await state,'Saving avatar…');
        const nav=page.waitForEvent('load');release();await nav;
      } finally {release();await page.unroute(base+'/dashboard/profile',handler);}
      await page.goto(base+'/?conversation_id=1');await page.locator('#prompt-input').fill('Synthetic dashboard regression prompt');
      await page.locator('#prompt-form').evaluate(f=>f.requestSubmit());
      await page.waitForFunction(()=>document.querySelector('#prompt-input').value==='');
      assert.ok((await page.locator('.ai-message').last().textContent()).includes('browser reply'));
    });
    await scenario('avatar removal uses the themed confirmation and posts only once',async(page,context)=>{
      await open(page,context);
      await page.locator('#profile-avatar-trigger').click();
      const select=page.locator('#avatar-preset');
      const options=await select.locator('option').evaluateAll(es=>es.map(e=>e.value));
      const saved=page.waitForNavigation();
      await select.selectOption(options.find(v=>v&&v!=='initial'));await saved;
      const details=page.locator('#profile-avatar');
      if(!await details.evaluate(e=>e.open))await page.locator('#profile-avatar-trigger').click();
      const remove=page.locator('#profile-avatar-remove');
      const modal=page.getByRole('dialog',{name:'Remove avatar?'});
      const requests=[],native=[];
      page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/dashboard/profile')requests.push(r.postData());});
      page.on('dialog',d=>{native.push(d.type());return d.dismiss();});
      await remove.click();
      await modal.getByRole('button',{name:'Cancel'}).click();
      assert.equal(await remove.evaluate(e=>e===document.activeElement),true);
      assert.equal(requests.length,0);
      await remove.click();
      const removed=page.waitForNavigation();
      await modal.getByRole('button',{name:'Remove'}).click();await removed;
      assert.equal(requests.length,1);
      assert.match(requests[0],/name="avatar_action"\r?\n\r?\nremove/);
      assert.equal(await remove.count(),0);
      assert.deepEqual(native,[]);
    });
    await scenario('dashboard and auth use the shared transparent scrollbar design',async(page,context)=>{
      await open(page,context,'activity');
      const inspect=selector=>page.locator(selector).evaluate(e=>{
        const webkit=CSS.supports('selector(::-webkit-scrollbar)');
        return webkit?{
          width:getComputedStyle(e,'::-webkit-scrollbar').width,
          height:getComputedStyle(e,'::-webkit-scrollbar').height,
          thumb:getComputedStyle(e).getPropertyValue('--scrollbar-thumb').trim(),
          visible:getComputedStyle(e,'::-webkit-scrollbar-thumb').backgroundColor!=='rgba(0, 0, 0, 0)',
          track:getComputedStyle(e,'::-webkit-scrollbar-track').backgroundColor
        }:{width:getComputedStyle(e).scrollbarWidth,thumb:getComputedStyle(e).scrollbarColor};
      });
      const root=await inspect('html');
      assert.deepEqual(await inspect('.heatmap-scroller'),root);
      assert.deepEqual(await inspect('.tabs'),root);
      if(root.track!==undefined) {
        assert.equal(root.track,'rgba(0, 0, 0, 0)');
        assert.equal(root.width,'7px');assert.equal(root.height,'7px');
        assert.equal(root.visible,true);
      } else {
        assert.equal(root.width,'thin');
        assert.match(root.thumb,/rgba\(0, 0, 0, 0\)$|transparent$/);
      }
      for(const tab of ['overview','analytics','profile']) {
        await page.goto(base+'/dashboard?tab='+tab);assert.deepEqual(await inspect('html'),root);
      }
      const forbidden=await page.request.get(base+'/dashboard?tab=admin');
      assert.equal(forbidden.status(),403);
      await context.clearCookies();
      for(const route of ['login','register']) {
        await page.goto(base+'/'+route);
        assert.equal(await page.locator('html').getAttribute('data-theme'),null);
        const auth=await inspect('html');
        assert.equal(auth.width,root.width);
        assert.notEqual(auth.thumb,root.thumb);
        assert.equal(auth.track,root.track);
      }
    },{viewport:{width:390,height:500}});
    await scenario('login/register loading stays independent of dashboard feedback',async(page,context)=>{
      for(const route of ['login','register']){
        await page.goto(base+'/'+route);assert.equal(await page.locator('[data-loading-label]').count(),0);
        await page.locator('[name=username]').fill('Synthetic Auth');await page.locator('[name=password]').fill('synthetic-password');
        let release,arrived;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
        const handler=async r=>{arrived();await gate;return r.abort();};await page.route(base+'/'+route,handler);
        await page.locator('.auth-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});await started;
        assert.equal(await page.locator('.auth-submit').isDisabled(),true);assert.equal(await page.locator('.auth-spinner').isVisible(),true);
        release();await page.locator('.auth-error').waitFor();await page.waitForFunction(()=>!document.querySelector('.auth-submit').disabled);
        await page.unroute(base+'/'+route,handler);
      }
    });
    await scenario('Overview usage is scoped and responsive',async(page,context)=>{
      await open(page,context,'overview');
      const cards=page.locator('.generation-cards section');
      assert.equal(await cards.count(),2);
      assert.equal(await cards.locator('dt').count(),8);
      for(const width of [1366,768,390,320]){
        await page.setViewportSize({width,height:800});
        const [a,b]=await Promise.all([cards.first().boundingBox(),cards.last().boundingBox()]);
        assert.ok(width>700 ? a.y===b.y && a.height===b.height : b.y>=a.y+a.height);
        if(process.env.DASHBOARD_SCREENSHOT_DIR)await page.locator('.generation-cards').screenshot({path:path.join(process.env.DASHBOARD_SCREENSHOT_DIR,'overview-'+width+'.png')});
      }
      await page.getByText('How these are counted',{exact:true}).click();
      for(const tab of ['analytics','activity','profile']){
        await page.goto(base+'/dashboard?tab='+tab);
        assert.equal(await cards.count(),0);
      }
    });
    await scenario('attempt pages preserve table order and native fallback',async(page,context)=>{
      await open(page,context,'analytics');
      for(const total of [0,7,27,50]){
        // Replace only the fixture table body in the server response, before dashboard.js runs.
        const url=base+'/dashboard?tab=analytics&range=all&fixture='+total;
        await page.route(url,async route=>{
          const response=await route.fetch();
          const html=(await response.text()).replace(/(<h3>Recent model attempts<\/h3>[\s\S]*?<tbody>)[\s\S]*?(<\/tbody>)/,
            (_,start,end)=>start+(total?Array.from({length:total},(_,i)=>'<tr data-attempt><td>'+i+'</td><td>Fixture</td><td>Success</td><td>—</td><td>1s</td></tr>').join(''):'<tr><td colspan="5">No model attempt metadata for this period.</td></tr>')+end);
          await route.fulfill({response,body:html});
        });
        await page.goto(url);
        const rows=page.locator('[data-attempt]:visible'),controls=page.locator('#attempt-controls');
        const more=controls.getByText('Show 10 more'),fewer=controls.getByText('Show fewer');
        for(let shown=Math.min(10,total);;shown=Math.min(total,shown+10)){
          assert.equal(await rows.count(),shown);
          assert.equal(await controls.getByRole('status').textContent(),'Showing '+shown+' of '+total+' recent attempts');
          if(shown)assert.equal(await rows.last().locator('td').first().innerText(),String(shown-1));
          if(shown===total)break;
          await more.focus();await page.keyboard.press('Enter');
        }
        assert.equal(await more.isVisible(),false);
        if(total>10){await fewer.click();assert.equal(await rows.count(),10);}
        else assert.equal(await fewer.isVisible(),false);
        if(!total)assert.ok(await page.getByText('No model attempt metadata for this period.').isVisible());
      }
      await page.setViewportSize({width:320,height:800});
      await page.locator('.model-count span').first().evaluate(node=>node.textContent='SyntheticLongModel'.repeat(15));
      for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']){
        await page.locator('html').evaluate((node,theme)=>node.dataset.theme=theme,theme);
        for(const selector of ['.model-count','.analytics-reports','#attempt-controls']){
          assert.ok(await page.locator(selector).first().evaluate(node=>node.scrollWidth<=node.clientWidth+1));
        }
      }
      assert.equal(await page.locator('.analytics-export-actions a').count(),2);
      if(process.env.DASHBOARD_SCREENSHOT_DIR)await page.locator('.analytics-reports').screenshot({path:path.join(process.env.DASHBOARD_SCREENSHOT_DIR,'analytics.png')});
    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
