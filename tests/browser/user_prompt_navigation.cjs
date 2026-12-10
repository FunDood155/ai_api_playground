/* Focused user-prompt navigation UI checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py'),'--walkthrough','--personalization'],{stdio:['ignore','pipe','pipe']});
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
    const nav=page=>page.locator('#user-prompt-navigation');
    const up=page=>page.locator('#previous-user-prompt');
    const down=page=>page.locator('#next-user-prompt');
    const counter=page=>page.locator('#user-prompt-position');
    async function login(page,saved=true) {
      if(cookies)await page.context().addCookies(cookies);
      else {await page.goto(base+'/login');await page.locator('[name=username]').fill('Account 1');await page.locator('[name=password]').fill('offline-browser-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/');cookies=await page.context().cookies();}
      await page.goto(base+(saved?'/?conversation_id=1':'/'));
      // Existing chat load alignment owns its two-frame initial scroll.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    async function fixture(page,count=5) {
      await page.evaluate(count=>{
        const chat=document.querySelector('.chat');chat.replaceChildren();
        for(let i=0;i<count;i++) {
          const user=document.createElement('div');user.className='message user-message';user.id='message-fixture-'+i;
          const p=document.createElement('p');p.textContent='User prompt '+(i+1);user.append(p);
          const ai=document.createElement('div');ai.className='message ai-message';
          ai.style.minHeight='620px';const text=document.createElement('p');text.textContent='AI response '+(i+1);ai.append(text);
          chat.append(user,ai);
        }
        document.dispatchEvent(new Event('tarvx-chat-updated'));
      },count);
      await page.evaluate(()=>document.querySelector('.chat').scrollTo({top:0,behavior:'instant'}));
      await page.waitForFunction(n=>document.querySelector('#user-prompt-position').textContent==='1 / '+n,count);
    }
    async function position(page,index) {
      await page.evaluate(index=>{
        const target=document.querySelectorAll('.chat > .user-message')[index];
        const history=document.querySelector('.chat');
        history.dispatchEvent(new WheelEvent('wheel',{bubbles:true}));
        history.scrollTo({top:Math.max(0,history.scrollTop+target.getBoundingClientRect().top-history.getBoundingClientRect().top-Math.min(100,history.clientHeight*.25)),behavior:'instant'});
      },index);
      await page.waitForFunction(i=>document.querySelector('#user-prompt-position').textContent.startsWith((i+1)+' / '),index);
    }
    function requests(page) {const list=[];page.on('request',r=>list.push({method:r.method(),path:new URL(r.url()).pathname}));return list;}
    await scenario('empty, single and New Chat views have no floating navigation',async(page)=>{
      await login(page,false);assert.equal(await nav(page).isVisible(),false);
      await login(page);assert.equal(await nav(page).isVisible(),false);
      await page.evaluate(()=>document.querySelector('.chat').replaceChildren());
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='0 / 0');
      assert.equal(await nav(page).isVisible(),false);
    });
    await scenario('counter follows user prompts only, boundaries never wrap and navigation has no draft/API side effects',async(page)=>{
      await login(page);await fixture(page);await nav(page).waitFor();
      await page.locator('#prompt-input').fill('Keep this draft');await position(page,0);const writes=requests(page);
      assert.equal(await counter(page).textContent(),'1 / 5');assert.equal(await up(page).isDisabled(),true);
      await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 5');
      assert.equal(await page.locator('.prompt-navigation-target').getAttribute('id'),'message-fixture-1');
      for(let i=2;i<5;i++){await down(page).click();await page.waitForFunction(n=>document.querySelector('#user-prompt-position').textContent===n+' / 5',i+1);}
      assert.equal(await down(page).isDisabled(),true);await down(page).evaluate(node=>node.click());assert.equal(await counter(page).textContent(),'5 / 5');
      await up(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='4 / 5');
      assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this draft');assert.deepEqual(writes,[]);
      await page.waitForFunction(()=>document.querySelectorAll('.prompt-navigation-target').length===0);
    },{reducedMotion:'reduce'});
    await scenario('short conversation clamping still reaches both boundaries and fresh manual interaction clears the click selection',async(page)=>{
      await login(page);await fixture(page,3);
      await page.locator('.ai-message').evaluateAll(nodes=>nodes.forEach(node=>{node.style.minHeight='0';}));
      await nav(page).waitFor();
      while(!await up(page).isDisabled()) {
        const before=Number((await counter(page).textContent()).split(' / ')[0]);await up(page).click();
        await page.waitForFunction(n=>document.querySelector('#user-prompt-position').textContent===(n-1)+' / 3',before);
      }
      assert.equal(await counter(page).textContent(),'1 / 3');
      await down(page).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
      await down(page).focus();await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='3 / 3');
      assert.equal(await down(page).isDisabled(),true);
      await up(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
      await page.setViewportSize({width:1366,height:400});await position(page,0);
      assert.equal(await counter(page).textContent(),'1 / 3');
    },{reducedMotion:'reduce'});
    await scenario('manual scrolling refreshes the reading index without highlights and next continues from that viewport',async(page)=>{
      await login(page);await fixture(page,6);await position(page,3);assert.equal(await counter(page).textContent(),'4 / 6');
      assert.equal(await page.locator('.prompt-navigation-target').count(),0);
      await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='5 / 6');
      await position(page,1);await up(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='1 / 6');
      await page.evaluate(()=>document.querySelector('.chat').scrollTo({top:document.querySelector('.chat').scrollHeight,behavior:'instant'}));
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='6 / 6');
    },{reducedMotion:'reduce'});
    await scenario('initial rendering and observer changes never initiate unsolicited scrolling',async(page)=>{
      await page.addInitScript(()=>{window.navScrolls=[];const original=Element.prototype.scrollTo;Element.prototype.scrollTo=function(...args){if(this.matches('.chat'))window.navScrolls.push(args);return original.apply(this,args);};});
      await login(page);await fixture(page,4);await position(page,2);
      const before=await page.evaluate(()=>({y:document.querySelector('.chat').scrollTop,calls:window.navScrolls.length}));
      await page.evaluate(()=>{
        const user=document.createElement('div');user.className='message user-message';user.innerHTML='<p>New pending prompt</p>';
        document.querySelector('.chat').append(user);document.dispatchEvent(new Event('tarvx-effective-history-changed'));
      });
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent.endsWith('/ 5'));
      assert.deepEqual(await page.evaluate(()=>({y:document.querySelector('.chat').scrollTop,calls:window.navScrolls.length})),before);
      assert.equal(await page.locator('.prompt-navigation-target').count(),0);
    });
    await scenario('hidden prompts, appended failed/pending prompts, edits, deletions and replaced history update without detached targets',async(page)=>{
      await login(page);await fixture(page,4);
      await page.locator('#message-fixture-1').evaluate(node=>{node.hidden=true;});
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='1 / 3');
      await page.evaluate(()=>{
        for(const status of ['failed','pending']){
          const node=document.createElement('div');node.className='message user-message';node.innerHTML='<p>'+status+' prompt</p><span class="saved-message-status">'+status+'</span>';
          document.querySelector('.chat').append(node);
        }
        document.querySelector('#message-fixture-0 p').textContent='Edited selected prompt version';
        document.dispatchEvent(new Event('tarvx-effective-history-changed'));
      });
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='1 / 5');
      await down(page).click();await page.waitForFunction(()=>document.querySelector('.prompt-navigation-target')?.id==='message-fixture-2');
      await page.locator('#message-fixture-2').evaluate(node=>node.remove());
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent.endsWith('/ 4'));
      await page.evaluate(()=>document.querySelector('.chat').innerHTML='<div class="message user-message"><p>Replacement only</p></div>');
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='1 / 1');
      assert.equal(await nav(page).isVisible(),false);assert.equal(await down(page).isDisabled(),true);
    },{reducedMotion:'reduce'});
    await scenario('search jump markup remains intact, navigation uses a separate highlight and Jump to Latest still works',async(page)=>{
      await login(page);await fixture(page);
      await page.locator('#message-fixture-2 p').evaluate(node=>{node.innerHTML='Search <mark class="search-jump-highlight">needle</mark>';node.parentElement.classList.add('search-jump-target');});
      await position(page,1);await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='3 / 5');
      assert.equal(await page.locator('#message-fixture-2.search-jump-target mark').textContent(),'needle');
      await page.waitForFunction(()=>!document.querySelector('#message-fixture-2').classList.contains('prompt-navigation-target'));
      assert.equal(await page.locator('#message-fixture-2').evaluate(node=>node.classList.contains('search-jump-target')),true);
      await page.locator('#jump-to-latest').waitFor();await page.locator('#jump-to-latest').click();
      await page.waitForFunction(()=>{const h=document.querySelector('.chat');return h.scrollTop+h.clientHeight>=h.scrollHeight-160;});
    },{reducedMotion:'reduce'});
    await scenario('actual search-result landing keeps native search highlights and initial scroll ownership',async(page)=>{
      await login(page);
      const url=base+'/?conversation_id=1&jump_message_id=901&jump_query=needle';
      await page.route(url,async route=>{
        const response=await route.fetch();let html=await response.text();
        const history='<div class="message ai-message" style="min-height:900px"><p>Earlier reply</p></div>'+
          '<div class="message user-message" id="message-901"><p>Search needle prompt</p></div>'+
          '<div class="message ai-message" style="min-height:900px"><p>Middle reply</p></div>'+
          '<div class="message user-message" id="message-902"><p>Final prompt</p></div>'+
          '<div class="message ai-message" style="min-height:900px"><p>Final reply</p></div>';
        html=html.replace('<p id="loading"',history+'<p id="loading"');await route.fulfill({response,body:html});
      });
      await page.goto(url);await page.locator('#message-901.search-jump-target').waitFor();
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
      assert.equal(await page.locator('#message-901 mark').textContent(),'needle');
      const reads=requests(page);await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='3 / 3');
      assert.equal(await page.locator('#message-901').evaluate(node=>node.classList.contains('search-jump-target')),true);
      assert.deepEqual(reads,[]);
    },{reducedMotion:'reduce'});
    await scenario('three-digit counters wrap inside the slim edge stack without overflow',async(page)=>{
      await login(page);await fixture(page,123);await position(page,122);await nav(page).waitFor();
      assert.equal(await counter(page).textContent(),'123 / 123');
      assert.equal(await counter(page).evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      const box=await nav(page).boundingBox();assert.ok(Math.abs(box.y+box.height/2-(await page.locator('.chat').boundingBox()).y-(await page.locator('.chat').boundingBox()).height/2)<2);
      assert.equal(await down(page).isDisabled(),true);
    },{reducedMotion:'reduce'});
    await scenario('native keyboard activation, accessible counter descriptions and reduced-motion instant scroll',async(page)=>{
      await login(page);await fixture(page,3);await nav(page).waitFor();
      assert.equal(await down(page).getAttribute('aria-describedby'),'user-prompt-position');
      await down(page).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
      await down(page).focus();await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='3 / 3');
      await up(page).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
    },{reducedMotion:'reduce'});
    await scenario('smooth mode is used only for explicit activation; resize and manual scrolling never flash',async(page)=>{
      await login(page);await fixture(page,3);
      await page.evaluate(()=>{window.scrollOptions=[];const history=document.querySelector('.chat'),original=history.scrollTo;history.scrollTo=function(options){window.scrollOptions.push(options);return original.call(this,options);};});
      await down(page).click();assert.equal(await page.evaluate(()=>window.scrollOptions[0].behavior),'smooth');
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 3');
      await page.waitForFunction(()=>!document.querySelector('.prompt-navigation-target'));
      const calls=await page.evaluate(()=>window.scrollOptions.length);await page.setViewportSize({width:1200,height:700});
      await page.evaluate(()=>new Promise(requestAnimationFrame));assert.equal(await page.evaluate(()=>window.scrollOptions.length),calls);
    });
    await scenario('Help, shortcuts, export and active tour overlays suspend controls and restore them without moving the page',async(page)=>{
      await login(page);await fixture(page);await nav(page).waitFor();
      const y=await page.evaluate(()=>document.querySelector('.chat').scrollTop);
      await page.locator('#tools-toggle').click();await page.locator('#tools-tab-keyboard-shortcuts-guide').click();await page.locator('#keyboard-shortcuts-guide').waitFor();
      await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
      await page.keyboard.press('Escape');await nav(page).waitFor();assert.equal(await page.evaluate(()=>document.querySelector('.chat').scrollTop),y);
      await page.locator('#tools-toggle').click();await page.locator('#tools-tab-export-menu').click();await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
      await page.keyboard.press('Escape');await page.keyboard.press('Escape');await nav(page).waitFor();
      await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();
      await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
      await page.locator('#help-about-dialog').getByRole('button',{name:'Close',exact:true}).click();await nav(page).waitFor();
      await page.evaluate(()=>{window.tarvxTourActive=true;document.dispatchEvent(new Event('tarvx-chat-updated'));});
      await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
      await down(page).evaluate(node=>node.click());assert.equal(await page.locator('.prompt-navigation-target').count(),0);
      await page.evaluate(()=>{window.tarvxTourActive=false;document.dispatchEvent(new Event('tarvx-chat-updated'));});await nav(page).waitFor();
    });
    await scenario('new prompt appended by a normal send becomes navigable with unchanged draft/send semantics',async(page)=>{
      await login(page);assert.equal(await nav(page).isVisible(),false);
      await page.locator('#prompt-input').fill('Second user prompt');await page.locator('#prompt-input').press('Enter');
      await page.waitForFunction(()=>document.querySelectorAll('.chat > .user-message').length===2);
      await page.getByText('browser reply',{exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent.endsWith('/ 2'));
      assert.equal(await page.locator('#prompt-input').inputValue(),'');assert.equal(await down(page).getAttribute('type'),'button');
    });
    await scenario('fixed controls suspend rather than covering expanded composer content or painted message text',async(page)=>{
      await login(page);await fixture(page);await nav(page).waitFor();
      const requestsBefore=requests(page);
      await page.evaluate(()=>{
        const form=document.querySelector('#prompt-form');
        form.style.height='65vh';form.style.maxHeight='none';
      });
      await page.waitForFunction(()=>{const nav=document.querySelector('#user-prompt-navigation'),form=document.querySelector('#prompt-form');return nav.hidden||nav.getBoundingClientRect().bottom<=form.getBoundingClientRect().top;});
      await page.locator('#prompt-form').evaluate(form=>{form.style.height='';form.style.maxHeight='';});
      await position(page,0);await nav(page).waitFor();
      await page.locator('#message-fixture-0 p').evaluate(node=>{node.textContent='A long, visible user prompt '.repeat(200);});
      await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent.startsWith('1 / '));
      const safe=await page.evaluate(()=>{const nav=document.querySelector('#user-prompt-navigation'),history=document.querySelector('.chat');return nav.hidden||nav.getBoundingClientRect().left>=history.getBoundingClientRect().right-parseFloat(getComputedStyle(history).paddingRight)-7;});
      assert.equal(safe,true);
      assert.deepEqual(requestsBefore,[]);
    },{viewport:{width:320,height:700},reducedMotion:'reduce'});
    for(const [theme,width] of [['dark',1366],['porcelain',390],['forest',320]])await scenario('QA05 aligned header, history track and composer '+theme+' '+width,async page=>{
      await login(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await fixture(page,5);await nav(page).waitFor();
      const geometry=()=>page.evaluate(()=>{
        const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
        const history=document.querySelector('.chat'),header=document.querySelector('.chat-toolbar'),form=document.querySelector('#prompt-form');
        return {history:rect(history),header:rect(header),form:rect(form),message:rect(history.querySelector('.ai-message')),width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,scrollWidth:history.offsetWidth-history.clientWidth,scrollHeight:history.scrollHeight,clientHeight:history.clientHeight};
      });
      let g=await geometry();
      assert.ok(Math.abs(g.header.left-g.form.left)<2&&Math.abs(g.header.right-g.form.right)<2,JSON.stringify(g));
      assert.ok(g.header.bottom<=g.history.top&&g.history.bottom<=g.form.top&&g.form.bottom<=g.height,JSON.stringify(g));
      assert.ok(g.documentWidth<=g.width+1&&g.scrollHeight>g.clientHeight,JSON.stringify(g));
      assert.ok(g.scrollWidth<=16&&g.history.right>=g.width-1,JSON.stringify(g));
      await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 5');
      if(width>700){await page.locator('#sidebar-toggle').click();await page.waitForTimeout(260);g=await geometry();assert.ok(Math.abs(g.header.left-g.form.left)<2&&Math.abs(g.header.right-g.form.right)<2);}
      else {await page.locator('#sidebar-toggle').click();await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);await page.locator('#sidebar-close').click();await nav(page).waitFor();}
      await page.setViewportSize({width,height:600});g=await geometry();assert.ok(g.form.bottom<=g.height&&g.header.bottom<=g.history.top);
    },{viewport:{width,height:844},reducedMotion:'reduce'});
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) for(const width of [1648,1366,320,390]) {
      await scenario(theme+' right-edge centered controls fit at '+width+'px and sidebar/modal behavior stays independent',async(page)=>{
        await login(page);await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);await fixture(page,4);await nav(page).waitFor();
        const before=await nav(page).boundingBox();
        const client=await page.evaluate(()=>document.documentElement.clientWidth);
        assert.ok(before.x+before.width<=client&&client-before.x-before.width<=16,'not immediately inside scrollbar edge');
        assert.ok(Math.abs(before.y+before.height/2-(await page.locator('.chat').boundingBox()).y-(await page.locator('.chat').boundingBox()).height/2)<2,'not vertically centered');
        assert.ok(before.x>=width-60,'must not sit beside the chat header');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        assert.equal(await up(page).getAttribute('aria-label'),'Previous user prompt');assert.equal(await down(page).getAttribute('aria-label'),'Next user prompt');
        await down(page).click();await page.waitForFunction(()=>document.querySelector('#user-prompt-position').textContent==='2 / 4');
        const after=await nav(page).boundingBox();assert.ok(after&&Math.abs(after.y-before.y)<2,'controls must stay fixed during scrolling');
        const latest=await page.locator('#jump-to-latest').boundingBox();
        if(latest)assert.ok(after.x>=latest.x+latest.width||after.y>=latest.y+latest.height||after.y+after.height<=latest.y,'covers Jump to Latest');
        const jump=page.locator('#jump-to-latest');await jump.waitFor();
        const compact=await jump.evaluate(n=>{const s=getComputedStyle(n),v=getComputedStyle(n,'::before'),r=n.getBoundingClientRect();return {w:r.width,h:r.height,circleW:parseFloat(v.width),circleH:parseFloat(v.height),font:s.fontSize,bg:s.backgroundColor,pointer:v.pointerEvents};});
        assert.equal(compact.w,44);assert.equal(compact.h,44);assert.equal(compact.circleW,36);assert.equal(compact.circleH,36);assert.equal(compact.font,'18px');assert.equal(compact.bg,'rgba(0, 0, 0, 0)');assert.equal(compact.pointer,'none');
        assert.equal(await jump.getAttribute('title'),'Jump to latest message');assert.equal(await jump.getAttribute('aria-label'),'Jump to latest message');
        await jump.focus();assert.equal(await jump.evaluate(n=>n===document.activeElement),true);assert(await jump.evaluate(n=>parseFloat(getComputedStyle(n).outlineWidth)>=2));
        assert.equal(await jump.evaluate(n=>{const r=n.getBoundingClientRect();return document.elementFromPoint(r.x+1,r.y+22)===n;}),true,'transparent rim remains a hit target');
        await page.locator('#tools-toggle').click();await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const centered=await jump.evaluate(n=>{const r=n.getBoundingClientRect(),c=document.querySelector('.chat').getBoundingClientRect();return Math.abs(r.x+r.width/2-c.x-c.width/2)<2;});assert.equal(centered,true);
        await page.locator('#tools-close').click();await nav(page).waitFor();await jump.waitFor();
        await jump.focus();await page.keyboard.press('Enter');await jump.waitFor({state:'hidden'});await position(page,1);await nav(page).waitFor();await jump.waitFor();
        await jump.click({position:{x:1,y:22}});await jump.waitFor({state:'hidden'});await position(page,1);await nav(page).waitFor();
        if(width<700) {
          await page.locator('#sidebar-toggle').click();await page.waitForFunction(()=>document.querySelector('#user-prompt-navigation').hidden);
          await page.locator('#sidebar-close').click();await nav(page).waitFor();
          await page.waitForFunction(()=>document.querySelector('#conversation-sidebar').getBoundingClientRect().right<=0);
        }
        if(process.env.PROMPT_NAV_SCREENSHOT_DIR&&['graphite','porcelain'].includes(theme))await page.screenshot({path:path.join(process.env.PROMPT_NAV_SCREENSHOT_DIR,'navigation-'+theme+'-'+width+'.png')});
        await page.setViewportSize({width,height:500});
        await page.waitForFunction(()=>{
          const node=document.querySelector('#user-prompt-navigation');return node.hidden||Math.abs(node.getBoundingClientRect().y+node.getBoundingClientRect().height/2-document.querySelector('.chat').getBoundingClientRect().top-document.querySelector('.chat').clientHeight/2)<2;
        });
      },{viewport:{width,height:844},reducedMotion:'reduce',hasTouch:width<700});
    }
    console.log(JSON.stringify({passed,failed,skipped:0}));return failed?1:0;
  } finally {clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
