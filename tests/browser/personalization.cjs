/* Optional new-chat UI checks with the existing fake server and Playwright runtime.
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
    ['-u',path.join(__dirname,'server.py'),'--personalization','--walkthrough'],{stdio:['ignore','pipe','pipe']});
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
      if(process.env.SETTINGS_CASE_FILTER&&!name.includes(process.env.SETTINGS_CASE_FILTER))return;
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
    const sessions = new Map();
    async function login(page, uid = 1) {
      if (sessions.has(uid)) {
        await page.context().addCookies(sessions.get(uid));
        await page.goto(base+'/');
        return;
      }
      await page.goto(base+'/login');
      await page.locator('[name=username]').fill('Account '+uid);
      await page.locator('[name=password]').fill('offline-browser-only');
      await page.locator('.auth-submit').click();await page.waitForURL(base+'/');
      sessions.set(uid,await page.context().cookies());
    }
    async function save(page, data) {
      const token=await page.locator('[name=csrf_token]').first().inputValue();
      const response=await page.request.post(base+'/dashboard/personalization',{
        headers:{'X-CSRF-Token':token},data});
      assert.equal(response.status(),200,await response.text());
    }
    async function fresh(page) {await page.goto(base+'/new-chat');await page.waitForURL(base+'/');}
    const heading = page => page.locator('#welcome-heading').textContent();
    async function openSettings(page) {
      if(await page.locator('#conversation-sidebar').evaluate(n=>n.inert))await page.locator('#sidebar-toggle').click();
      await page.locator('#account-trigger').click();
      await page.locator('#settings-launcher').click();
      await page.locator('#settings-dialog[open]').waitFor();
    }
    await scenario('Voice preference saves independently across chats, sign-ins and accounts',async(page,context)=>{
      await login(page);await openSettings(page);
      let requests=0;
      page.on('request',req=>{if(req.url()===base+'/settings/voice-input')requests++;});
      const mode=page.locator('#voice-mode');
      await page.locator('#settings-tab-voice').click();
      assert.equal(await mode.inputValue(),'auto');
      assert.equal(requests,0);
      const saved=page.waitForResponse(response=>response.url()===base+'/settings/voice-input');
      await mode.selectOption('fast');
      assert.deepEqual(await (await saved).json(),{saved:{mode:'fast'}});
      await page.getByText('Saved to your account. Applies to future recordings on all devices.').waitFor();
      await page.locator('#settings-close').click();
      await page.reload();assert.equal(await mode.inputValue(),'fast');
      await page.goto(base+'/?conversation_id=1');assert.equal(await mode.inputValue(),'fast');
      await fresh(page);assert.equal(await mode.inputValue(),'fast');
      await page.locator('form[action="/logout"]').evaluate(form=>form.requestSubmit());
      await page.waitForURL(base+'/login');
      sessions.delete(1);
      await login(page,2);assert.equal(await mode.inputValue(),'auto');
      await context.clearCookies();
      await login(page,1);assert.equal(await mode.inputValue(),'fast');
      assert.equal(requests,1);
    });
    await scenario('Settings preview, account saves, greeting safeguards and fresh Dashboard values',async page=>{
      await login(page);
      await openSettings(page);
      const initial=await page.locator('html').getAttribute('data-theme');
      const theme=initial==='porcelain'?'forest':'porcelain';
      const pick=value=>page.locator('[name=settings-theme][value='+value+']').check();
      await pick(theme);await page.keyboard.press('Escape');
      assert.equal(await page.locator('html').getAttribute('data-theme'),initial);
      await openSettings(page);await pick(theme);await page.locator('#settings-theme-save').click();
      await page.waitForFunction(()=>document.querySelector('#settings-feedback').textContent==='Saved.');
      await page.locator('#settings-tab-personal').click();
      await page.locator('#settings-tone').selectOption('professional');
      await page.waitForFunction(()=>document.querySelector('#settings-feedback').textContent==='Saved.');
      await page.locator('#settings-editor').fill('Welcome aboard');await page.locator('#settings-apply').click();
      const edit=page.getByRole('button',{name:'Edit welcome message: Welcome aboard',exact:true});
      await edit.click();await page.locator('#settings-editor').fill('Keep this draft');
      page.once('dialog',d=>d.dismiss());await page.keyboard.press('Escape');
      assert.equal(await page.locator('#settings-editor').inputValue(),'Keep this draft');
      await page.locator('#settings-cancel-edit').click();
      await page.locator('#settings-dashboard').click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('#response-tone').inputValue(),'professional');
      await fresh(page);assert.equal(await heading(page),'Welcome aboard');
    });
    await scenario('Settings greeting limits, normalized duplicates and item-specific deletion',async page=>{
      await login(page);await save(page,{action:'greetings',greetings:[]});await fresh(page);
      await openSettings(page);await page.locator('#settings-tab-personal').click();
      const field=page.locator('#settings-editor'), apply=page.locator('#settings-apply');
      const count=page.locator('#settings-count');
      assert.equal(await count.textContent(),'0 / 30');
      assert.equal(await page.locator('#settings-greetings').innerText(),'Default greeting · What can I help you with?');
      assert.equal(await page.locator('#settings-greetings button').count(),0);
      await field.fill('😀'.repeat(101));await apply.click();
      await page.getByText('Enter 1–100 plain-text characters.').waitFor();
      await field.fill('Café');await apply.click();await page.getByText('1 / 30',{exact:true}).waitFor();
      await field.fill('Cafe\u0301');await apply.click();await page.getByText('That message already exists.').waitFor();
      assert.equal(await page.locator('#settings-cancel-edit').isVisible(),false);
      await field.fill('');
      await page.getByRole('button',{name:'Edit welcome message: Café',exact:true}).click();
      await field.fill('Edited');await apply.click();
      const remove=page.getByRole('button',{name:'Delete welcome message: Edited',exact:true});
      page.once('dialog',d=>d.dismiss());await remove.click();assert.equal(await count.textContent(),'1 / 30');
      page.once('dialog',d=>d.accept());await remove.click();await page.getByText('0 / 30',{exact:true}).waitFor();
      await save(page,{action:'greetings',greetings:Array.from({length:30},(_,i)=>'Hello '+i)});
      await page.reload();await openSettings(page);await page.locator('#settings-tab-personal').click();
      await field.fill('Extra');await apply.click();await page.getByText('You can save up to 30 welcome messages.').waitFor();
    });
    await scenario('Settings rejected and uncertain writes retain text and prevent replay',async page=>{
      await login(page);await save(page,{action:'restore_greetings'});await fresh(page);
      await openSettings(page);await page.locator('#settings-tab-personal').click();
      let calls=0;
      await page.route('**/dashboard/personalization',route=>{
        calls++;
        return route.fulfill({status:calls===1?400:503,contentType:'application/json',body:'{"error":"Rejected"}'});
      });
      await page.locator('#settings-editor').fill('Retain me');await page.locator('#settings-apply').click();
      await page.getByText('Rejected',{exact:true}).waitFor();
      await page.locator('#settings-apply').click();await page.locator('#settings-verify').waitFor();
      assert.equal(await page.locator('#settings-editor').inputValue(),'Retain me');
      assert.equal(await page.locator('#settings-apply').isDisabled(),true);
      assert.equal(calls,2);
    });
    await scenario('Settings theme rejection, in-flight guard and uncertain response',async page=>{
      await login(page);await openSettings(page);
      const initial=await page.locator('html').getAttribute('data-theme');
      const other=initial==='forest'?'porcelain':'forest';
      let calls=0, release;
      await page.route('**/dashboard/appearance',async route=>{
        calls++;
        if(calls===1) return route.fulfill({status:400,contentType:'application/json',body:'{"error":"Choose again."}'});
        await new Promise(resolve=>{release=resolve;});
        return route.fulfill({contentType:'application/json',body:'{"saved":{}}'});
      });
      await page.locator('[name=settings-theme][value='+other+']').check();
      await page.locator('#settings-theme-save').click();
      await page.getByText('Choose again.',{exact:true}).waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'),initial);
      await page.locator('[name=settings-theme][value='+other+']').check();
      await page.locator('#settings-theme-save').click();
      await page.keyboard.press('Escape');
      await page.mouse.click(2,2);
      assert(await page.locator('#settings-close').isDisabled());
      assert(await page.locator('#settings-dialog').isVisible());
      release();await page.locator('#settings-verify').waitFor();
      assert(await page.locator('#settings-theme-save').isDisabled());
      await page.mouse.click(2,2);
      await page.keyboard.press('Escape');
      await page.locator('#settings-close').click();
      assert(await page.locator('#settings-dialog').isVisible());
      assert.match(await page.locator('#settings-feedback').innerText(),/Save unconfirmed/);
      assert.equal(calls,2);
      await page.locator('#settings-verify').click();await openSettings(page);
      assert.equal(await page.locator('html').getAttribute('data-theme'),initial);
    });
    await scenario('Settings backdrop handles clean, preview, dirty text and inside drags',async page=>{
      await login(page);await openSettings(page);
      const settings=page.locator('#settings-dialog');
      const initial=await page.locator('html').getAttribute('data-theme');
      let writes=0;
      page.on('request',req=>{if(req.method()==='POST'&&/dashboard\/(appearance|personalization)$/.test(req.url()))writes++;});
      await page.mouse.click(2,2);
      await settings.waitFor({state:'hidden'});
      await page.waitForFunction(()=>document.activeElement.id==='account-trigger');
      await openSettings(page);
      const box=await settings.boundingBox();
      await page.mouse.move(box.x+15,box.y+15);
      await page.mouse.down();await page.mouse.move(2,2,{steps:4});await page.mouse.up();
      assert(await settings.isVisible());
      const other=initial==='porcelain'?'forest':'porcelain';
      await page.locator('[name=settings-theme][value='+other+']').check();
      await page.mouse.click(2,2);await settings.waitFor({state:'hidden'});
      assert.equal(await page.locator('html').getAttribute('data-theme'),initial);
      await openSettings(page);await page.locator('#settings-theme-default').click();
      assert.equal(await page.locator('html').getAttribute('data-theme'),'graphite');
      await page.locator('#settings-tab-personal').click();
      const editor=page.locator('#settings-editor');
      await editor.fill('Keep or discard this text');
      page.once('dialog',d=>d.dismiss());
      await page.mouse.click(2,2);
      assert.equal(await editor.inputValue(),'Keep or discard this text');
      page.once('dialog',d=>d.dismiss());
      await page.locator('#settings-close').click();
      assert(await settings.isVisible());
      page.once('dialog',d=>d.accept());
      await page.mouse.click(2,2);await settings.waitFor({state:'hidden'});
      assert.equal(await page.locator('html').getAttribute('data-theme'),initial);
      assert.equal(writes,0);
    });
    await scenario('Both appearance selectors keep the ordered six themes, preview and restore Graphite',async page=>{
      const ids=['graphite','porcelain','dark','espresso','forest','plum'];
      const labels=['Graphite','Porcelain','Midnight Dark','Espresso','Forest','Plum'];
      const getTheme=()=>page.locator('html').getAttribute('data-theme');
      const layout=async cards=>{
        const rows=await cards.evaluateAll(list=>list.map(node=>{
          const {left,top}=node.getBoundingClientRect();
          return {left,top,value:node.querySelector('input').value,label:node.innerText.replace('✓','').trim()};
        }));
        assert.deepEqual(rows.map(row=>row.value),ids);
        assert.deepEqual(rows.map(row=>row.label),labels);
        for(let row=0;row<3;row++){
          const left=rows[row*2],right=rows[row*2+1];
          assert(Math.abs(left.top-right.top)<=1&&right.left>left.left);
          if(row)assert(left.top>rows[(row-1)*2].top);
        }
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      };
      let landscape=0;
      page.on('request',request=>{if(request.url().endsWith('/tarvx-landscape.webp'))landscape++;});
      await login(page);
      const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
      assert.equal((await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:'graphite',csrf_token:csrf}})).status(),200);
      await page.reload();
      await openSettings(page);
      for(const width of [1440,768,390,320]){
        await page.setViewportSize({width,height:840});
        await layout(page.locator('#settings-theme-grid label'));
      }
      const setting=theme=>page.locator('#settings-theme-grid input[value='+theme+']');
      await setting('porcelain').check();
      assert.equal(await getTheme(),'porcelain');
      await page.locator('#settings-theme-default').click();
      assert.equal(await getTheme(),'graphite');
      await setting('porcelain').check();
      await page.locator('#settings-theme-save').click();
      await page.getByText('Saved.',{exact:true}).waitFor();
      await page.goto(base+'/dashboard?tab=profile');
      assert.equal(await getTheme(),'porcelain');
      for(const width of [1440,768,390,320]){
        await page.setViewportSize({width,height:840});
        await layout(page.locator('.theme-gallery .theme-card'));
        if(process.env.SETTINGS_SCREENSHOT_DIR&&[1440,320].includes(width)){
          await page.locator('#profile-appearance').scrollIntoViewIfNeeded();
          await page.locator('#profile-appearance').screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'TARVX-Profile-'+width+'.png')});
        }
      }
      await page.locator('#restore-theme').click();
      assert.equal(await getTheme(),'graphite');
      await page.reload();
      assert.equal(await getTheme(),'porcelain');
      await page.locator('#restore-theme').click();
      await page.locator('#theme-form').getByRole('button',{name:'Save Theme'}).click();
      await page.waitForFunction(()=>document.documentElement.dataset.theme==='graphite'&&document.querySelector('#theme-form').dataset.savedTheme==='graphite');
      for(const path of ['/new-chat','/?conversation_id=1','/dashboard?tab=analytics','/dashboard?tab=activity','/support']){
        await page.goto(base+path);
        assert.equal(await getTheme(),'graphite');
        assert.equal(await page.locator('body').evaluate(node=>getComputedStyle(node).backgroundImage),'none');
      }
      assert.equal(landscape,0);
    });

    await scenario('Settings palette geometry stays stable in six themes',async page=>{
      await login(page);await openSettings(page);
      const settings=page.locator('#settings-dialog');
      for(const [width,height] of [[1366,768],[768,620],[390,720],[320,620],[384,260]]) {
        await page.setViewportSize({width,height});
        const initial=await settings.boundingBox();
        const radios=await page.locator('[name=settings-theme]').all();
        assert.equal(radios.length,6);
        for(const radio of radios) {
          await radio.check();
          const theme=await radio.getAttribute('value');
          const bounds=await settings.boundingBox();
          for(const dimension of ['width','height','x','y'])
            assert(Math.abs(bounds[dimension]-initial[dimension])<=0.5,
              theme+' at '+width+'×'+height+' shifted '+dimension+' '+JSON.stringify({initial,bounds}));
          assert(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=height);
          assert(await page.locator('.settings-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth));
          if(process.env.SETTINGS_SCREENSHOT_DIR&&width===1366) await settings.screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'appearance-'+theme+'.png')});
        }
        if(process.env.SETTINGS_SCREENSHOT_DIR) await settings.screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'appearance-'+width+'.png')});
      }
      const tab=page.locator('#settings-tab-appearance');
      await tab.focus();await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-tab-personal');
      await page.keyboard.press('End');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-tab-voice');
      await page.keyboard.press('Home');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-tab-appearance');
    });
    await scenario('Settings welcome rows, integrated editor and Voice Input render at desktop and mobile',async page=>{
      await login(page);
      const messages=['Welcome back!', 'Ready for something new?', 'W'.repeat(100)];
      await save(page,{action:'greetings',greetings:messages});await fresh(page);
      for(const width of [1366,390,320]) {
        await page.setViewportSize({width,height:720});
        await page.goto(base+'/dashboard?tab=profile#profile-personalization');
        if(process.env.SETTINGS_SCREENSHOT_DIR) await page.locator('#profile-personalization').screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'dashboard-'+width+'.png')});
        await fresh(page);
        if(await page.locator('#conversation-sidebar').evaluate(n=>n.inert))await page.locator('#sidebar-toggle').click();
        await openSettings(page);
        const settings=page.locator('#settings-dialog');
        await page.locator('#settings-tab-personal').click();
        assert.equal(await page.locator('#settings-tone option').count(),4);
        const edit=page.getByRole('button',{name:'Edit welcome message: '+messages[2],exact:true});
        assert.equal(await edit.locator('svg').count(),1);assert.equal(await edit.textContent(),'');
        assert(await page.locator('#settings-greetings').evaluate(n=>n.scrollWidth<=n.clientWidth));
        await edit.click();assert.equal(await page.locator('#settings-length').innerText(),'100 / 100');
        const input=await page.locator('#settings-editor').boundingBox(),apply=await page.locator('#settings-apply').boundingBox();
        assert(input.x+input.width<=apply.x);
        await page.locator('#settings-cancel-edit').click();
        await page.locator('#settings-greetings').evaluate(list=>{list.scrollTop=0;});
        if(process.env.SETTINGS_SCREENSHOT_DIR)await settings.screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'personal-'+width+'.png')});
        await page.locator('#settings-tab-voice').click();
        assert.equal(await page.locator('#voice-mode option').count(),3);
        await page.locator('#voice-mode').selectOption('accuracy');
        await page.locator('#voice-settings-status').filter({hasText:'Saved to your account'}).waitFor();
        assert.equal(await page.locator('#voice-settings-safety').count(),0);
        if(process.env.SETTINGS_SCREENSHOT_DIR)await settings.screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'voice-'+width+'.png')});
        await page.locator('#settings-close').click();await settings.waitFor({state:'hidden'});
      }
    });
    await scenario('Voice preference renders in Porcelain and Graphite at desktop and mobile widths',async page=>{
      await login(page);
      for(const width of [1366,390,320]) {
        await page.setViewportSize({width,height:720});
        await openSettings(page);
        for(const theme of ['porcelain','graphite']) {
          await page.locator('#settings-tab-appearance').click();
          await page.locator('[name=settings-theme][value='+theme+']').check();
          await page.locator('#settings-tab-voice').click();
          assert.equal(await page.locator('#settings-voice p').count(),1);
          assert.equal(await page.locator('#voice-mode option').count(),3);
          const dialog=page.locator('#settings-dialog'), bounds=await dialog.boundingBox();
          assert(bounds.x>=0 && bounds.x+bounds.width<=width);
          if(process.env.SETTINGS_SCREENSHOT_DIR)
            await dialog.screenshot({path:path.join(process.env.SETTINGS_SCREENSHOT_DIR,'voice-'+theme+'-'+width+'.png')});
        }
        await page.locator('#settings-close').click();
      }
    });
    await scenario('Settings at 320px touch ignores inside taps and dismisses the backdrop',async page=>{
      await login(page);
      await page.locator('#sidebar-toggle').tap();
      await openSettings(page);
      const settings=page.locator('#settings-dialog');
      await page.locator('#settings-tab-voice').tap();
      await page.locator('#voice-settings-status').tap();
      assert(await settings.isVisible());
      await page.touchscreen.tap(2,2);await settings.waitFor({state:'hidden'});
    },{viewport:{width:320,height:540},hasTouch:true,isMobile:true});
    await scenario('default, one greeting and HTML-safe display survive refresh',async(page)=>{
      await login(page);
      await save(page,{action:'restore_greetings'});await fresh(page);
      assert.equal(await heading(page),'What can I help you with?');
      const text='<b>Hi 😀</b>';
      await save(page,{action:'greetings',greetings:[text]});await fresh(page);
      assert.equal(await heading(page),text);
      assert.equal(await page.locator('#welcome-heading b').count(),0);
      await page.reload();assert.equal(await heading(page),text);
      assert.equal(await page.locator('[data-starter-prompt]').count(),4);
    });
    await scenario('shuffle consumes each message once and never repeats at cycle boundary',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['One','Two','Three']});
      const seen=[];
      for(let i=0;i<9;i++) {await fresh(page);seen.push(await heading(page));}
      for(let i=0;i<9;i+=3) assert.equal(new Set(seen.slice(i,i+3)).size,3);
      for(let i=1;i<seen.length;i++) assert.notEqual(seen[i],seen[i-1]);
      const last=await heading(page);await page.reload();assert.equal(await heading(page),last);
    });
    await scenario('typing, draft return and intentional New Chat keep the existing draft greeting',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Alpha','Beta','Gamma']});await fresh(page);
      const selected=await heading(page);
      await page.locator('#prompt-input').fill('My unsent draft');
      await page.reload();assert.equal(await heading(page),selected);
      await page.goto(base+'/?conversation_id=1');
      await fresh(page);assert.equal(await heading(page),selected);
      assert.equal(await page.locator('#prompt-input').inputValue(),'My unsent draft');
      await page.locator('#prompt-input').fill('');await fresh(page);assert.notEqual(await heading(page),selected);
    });
    await scenario('unknown first-send recovery retains greeting and draft',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Recovery A','Recovery B']});await fresh(page);
      const selected=await heading(page);
      await page.route(base+'/',route=>route.request().method()==='POST'?route.abort('failed'):route.continue());
      await page.locator('#prompt-input').fill('Uncertain draft');await page.locator('#send-button').click();
      await page.locator('.recovery-notice').waitFor();
      await page.reload();await page.locator('.recovery-notice').waitFor();
      assert.equal(await heading(page),selected);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Uncertain draft');
      assert.equal(await page.locator('#send-button').isDisabled(),true);
    });
    await scenario('removed greetings disappear and independent accounts use separate cycles',async(page)=>{
      await login(page);await save(page,{action:'greetings',greetings:['Account One']});await fresh(page);
      await save(page,{action:'greetings',greetings:['Replacement']});await page.reload();
      assert.equal(await heading(page),'Replacement');
      // Authenticated account change in the same tab, keeping tab storage intact.
      const token=await page.locator('[name=csrf_token]').first().inputValue();
      await page.request.post(base+'/logout',{form:{csrf_token:token}});
      await login(page,2);await save(page,{action:'greetings',greetings:['Account Two']});await fresh(page);
      assert.equal(await heading(page),'Account Two');
      assert.equal(await page.locator('#prompt-input').inputValue(),'');
    });
    async function saved(page) {
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='Saved');
    }
    async function profile(page, greetings=[], tone='balanced') {
      await login(page);await save(page,{action:'greetings',greetings});await save(page,{action:'tone',tone});
      await page.goto(base+'/dashboard?tab=profile');
    }
    async function pickTone(page, value) {
      await page.locator('#response-tone-trigger').click();
      await page.locator('#response-tone-option-'+value).click();
    }
    const rows = page => page.locator('.personalization-message').allTextContents();
    await scenario('Descriptive tone list uses keyboard exploration without saving and one save on selection',async page=>{
      await profile(page,['Keep this welcome message']);
      const trigger=page.getByRole('combobox',{name:'AI response tone Balanced',exact:true});
      const listbox=page.getByRole('listbox',{name:'AI response tone'});
      const requests=[];
      page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/dashboard/personalization'))requests.push(request.postDataJSON());});
      await trigger.focus();
      await page.keyboard.press('ArrowDown');
      const options=listbox.getByRole('option');
      assert.deepEqual((await options.allTextContents()).map(text=>text.replace(/\s+/g,' ').trim()),[
        'Balanced Default style; no additional tone instruction.',
        'Friendly Warmer, more conversational responses.',
        'Professional More formal, organized communication.',
        'Concise Generally shorter, more direct responses.'
      ]);
      assert.equal(await listbox.getByRole('option',{name:'Balanced',exact:true}).getAttribute('aria-selected'),'true');
      await page.keyboard.press('End');await page.keyboard.press('Escape');
      assert.equal(await listbox.isVisible(),false);
      assert.equal(requests.length,0);
      await trigger.click();await page.locator('#greeting-editor').click();
      assert.equal(await listbox.isVisible(),false);
      await trigger.click();await listbox.getByRole('option',{name:'Balanced',exact:true}).click();
      assert.equal(await listbox.isVisible(),false);
      assert.equal(requests.length,0);
      await trigger.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
      await saved(page);
      assert.deepEqual(requests,[{action:'tone',tone:'friendly'}]);
      await page.reload();
      assert.deepEqual(await rows(page),['Keep this welcome message']);
      assert.equal(await page.locator('#response-tone-value').textContent(),'Friendly');
      assert.equal(await page.locator('.personalization-preview').getAttribute('open'),null);
    });
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']){
      await scenario('Tone picker fits desktop and mobile in '+theme,async page=>{
        await profile(page);
        await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
        const trigger=page.locator('#response-tone-trigger');
        const list=page.locator('#response-tone-options');
        for(const width of [1366,390,320]){
          await page.setViewportSize({width,height:520});
          await trigger.click();
          const box=await list.boundingBox(),button=await trigger.boundingBox();
          assert(box&&button&&Math.abs(button.width-box.width)<=1&&box.x>=0&&box.x+box.width<=width+1);
          assert(box.y>=0&&box.y+box.height<=520);
          await page.keyboard.press('Escape');
        }
      });
    }
    await scenario('Open tone options paint over the following panel',async page=>{
      await page.setViewportSize({width:1366,height:900});
      await profile(page);
      const trigger=page.locator('#response-tone-trigger');
      await trigger.evaluate(button=>button.scrollIntoView({block:'start'}));
      await trigger.click();
      const overlay=await page.evaluate(()=>{
        const list=document.querySelector('#response-tone-options');
        const next=document.querySelector('#profile-guided-tour');
        const listBox=list.getBoundingClientRect();
        const panelBox=next.getBoundingClientRect();
        const x=Math.max(listBox.left,panelBox.left)+8;
        const y=panelBox.top+1;
        return {overlaps:y>listBox.top&&y<listBox.bottom,hit:list.contains(document.elementFromPoint(x,y))};
      });
      assert.deepEqual(overlay,{overlaps:true,hit:true});
      await page.keyboard.press('Escape');
      assert.equal(await trigger.getAttribute('aria-expanded'),'false');
    });
    await scenario('Native tone selector remains available without enhancement',async page=>{
      await profile(page,['Original'],'friendly');
      await page.route('**/static/personalization.js*',route=>route.abort());
      await page.reload();
      const native=page.locator('#response-tone');
      assert.equal(await native.isVisible(),true);
      assert.equal(await native.isEnabled(),true);
      assert.equal(await native.inputValue(),'friendly');
      assert.equal(await page.locator('#response-tone-picker').isVisible(),false);
    });
    await scenario('Tone selection works with touch',async page=>{
      await profile(page);
      await page.locator('#response-tone-trigger').tap();
      await page.getByRole('option',{name:'Professional',exact:true}).tap();
      await saved(page);
      assert.equal(await page.locator('#response-tone-value').textContent(),'Professional');
    },{viewport:{width:390,height:844},hasTouch:true});
    await scenario('Uncertain tone save restores the displayed confirmed tone and locks the picker',async page=>{
      await profile(page,['Original'],'friendly');
      let posts=0;
      await page.route(base+'/dashboard/personalization',route=>{
        posts++;
        return route.fulfill({status:503,json:{error:'Synthetic unavailable save'}});
      });
      await pickTone(page,'concise');
      await page.getByRole('button',{name:'Reload Profile'}).waitFor();
      assert.equal(await page.locator('#response-tone-value').textContent(),'Friendly');
      assert.equal(await page.locator('#response-tone-trigger').isDisabled(),true);
      assert.deepEqual(await rows(page),['Original']);
      assert.equal(posts,1);
    });
    await scenario('compact rows, inset Add and tone changes save immediately and survive reload',async(page)=>{
      await profile(page);
      assert.equal(await page.locator('#personalization-status').textContent(),'');
      assert.equal(await page.locator('.personalization-preview').getAttribute('open'),null);
      assert.equal(await page.getByRole('button',{name:'Restore defaults',exact:true}).count(),1);
      for(const name of ['New message','Remove selected','Save welcome messages','Save tone','Restore Balanced','Restore default welcome'])
        assert.equal(await page.getByRole('button',{name,exact:true}).count(),0);
      await page.locator('#greeting-editor').fill('First');await page.locator('#greeting-apply').click();await saved(page);
      assert.deepEqual(await rows(page),['First']);assert.equal(await page.locator('#greeting-editor').inputValue(),'');
      await pickTone(page,'friendly');await saved(page);
      await page.reload();assert.deepEqual(await rows(page),['First']);assert.equal(await page.locator('#response-tone').inputValue(),'friendly');
      const box=await page.locator('.personalization-input').boundingBox(),add=await page.locator('#greeting-apply').boundingBox();
      assert.ok(add.x>=box.x&&add.x+add.width<=box.x+box.width&&add.y>=box.y&&add.y+add.height<=box.y+box.height);
      await page.locator('.personalization-preview summary').click();
      await page.locator('#greeting-editor').fill('Preview only');
      assert.equal(await page.locator('#welcome-preview').textContent(),'Preview only');
      assert.deepEqual(await rows(page),['First']);
    });
    await scenario('individual Edit/Delete preserve identity, cancellation and immediate persistence',async(page)=>{
      await profile(page,['First','Second','Third']);
      await page.getByRole('button',{name:'Edit welcome message: Second',exact:true}).click();
      assert.equal(await page.locator('#greeting-editor-label').textContent(),'Edit welcome message');
      await page.locator('#greeting-editor').fill('Changed second');await page.keyboard.press('Escape');
      assert.deepEqual(await rows(page),['First','Second','Third']);
      await page.getByRole('button',{name:'Edit welcome message: Second',exact:true}).click();
      await page.locator('#greeting-editor').fill('Changed second');await page.locator('#greeting-editor').press('Enter');await saved(page);
      await page.reload();assert.deepEqual(await rows(page),['First','Changed second','Third']);
      await page.getByRole('button',{name:'Delete welcome message: First',exact:true}).click();
      await page.locator('[data-confirm-cancel]').click();assert.deepEqual(await rows(page),['First','Changed second','Third']);
      await page.getByRole('button',{name:'Delete welcome message: Changed second',exact:true}).click();
      await page.locator('[data-confirm-accept]').click();await saved(page);
      await page.reload();assert.deepEqual(await rows(page),['First','Third']);
    });
    await scenario('single reset confirms and updates both settings in one request',async(page)=>{
      await profile(page,['Keep until confirmed'],'professional');
      await page.locator('#greeting-editor').fill('Unsaved editor text');
      const requests=[];page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/dashboard/personalization'))requests.push(request.postDataJSON());});
      await page.locator('#personalization-restore').click();
      assert.ok((await page.locator('#tarvx-confirm').textContent()).includes('Balanced'));
      await page.locator('[data-confirm-cancel]').click();assert.equal(requests.length,0);
      assert.deepEqual(await rows(page),['Keep until confirmed']);assert.equal(await page.locator('#response-tone').inputValue(),'professional');
      await page.locator('#personalization-restore').click();await page.locator('[data-confirm-accept]').click();await saved(page);
      assert.deepEqual(requests,[{action:'restore_defaults'}]);
      assert.deepEqual(await rows(page),[]);assert.equal(await page.locator('#response-tone').inputValue(),'balanced');
      assert.equal(await page.locator('#response-tone-value').textContent(),'Balanced');
      assert.equal(await page.locator('#greeting-editor').inputValue(),'Unsaved editor text');
      await page.locator('#greeting-editor').fill('');await page.reload();assert.deepEqual(await rows(page),[]);
    });
    await scenario('server and Unicode validation retain editor text without changing saved rows',async(page)=>{
      await profile(page,['é']);
      for(const text of ['', 'e\u0301', 'x'.repeat(101), '\u200b']) {
        await page.locator('#greeting-editor').fill(text);await page.locator('#greeting-apply').click();
        await page.locator('#personalization-status[data-kind="error"]').waitFor();
        assert.equal(await page.locator('#greeting-editor').inputValue(),text);assert.deepEqual(await rows(page),['é']);
      }
      await page.locator('#greeting-editor').fill('x'.repeat(100));await page.locator('#greeting-apply').click();await saved(page);
      assert.equal((await rows(page))[1],'x'.repeat(100));
    });
    await scenario('30-row list scrolls, prevents a 31st entry and renders HTML-like text safely',async(page)=>{
      await profile(page,Array.from({length:30},(_,index)=>'Message '+index));
      assert.equal(await page.locator('#greeting-count').textContent(),'30 / 30');
      assert.ok(await page.locator('#greeting-list').evaluate(node=>node.scrollHeight>node.clientHeight&&node.clientHeight<=210));
      await page.locator('#greeting-editor').fill('Thirty first');await page.locator('#greeting-apply').click();
      assert.ok((await page.locator('#personalization-status').textContent()).includes('30'));
      assert.equal((await rows(page)).length,30);
      await page.locator('#greeting-editor').fill('');
      await page.getByRole('button',{name:'Delete welcome message: Message 0',exact:true}).click();await page.locator('[data-confirm-accept]').click();await saved(page);
      const html='<img src=x onerror=alert(1)>';
      await page.locator('#greeting-editor').fill(html);await page.locator('#greeting-apply').click();await saved(page);
      assert.equal((await rows(page)).at(-1),html);assert.equal(await page.locator('#greeting-list img').count(),0);
    });
    await scenario('held save serializes tone/reset/list actions and keeps confirmed rows until success',async(page)=>{
      await profile(page,['Confirmed']);
      let release, started;
      const held=new Promise(resolve=>{release=resolve;});const began=new Promise(resolve=>{started=resolve;});
      const requests=[];
      await page.route(base+'/dashboard/personalization',async route=>{requests.push(route.request().postDataJSON());started();await held;return route.continue();});
      await page.locator('#greeting-editor').fill('Pending');await page.locator('#greeting-apply').click();await began;
      assert.equal(await page.locator('#response-tone').isDisabled(),true);
      assert.equal(await page.locator('#personalization-restore').isDisabled(),true);
      assert.deepEqual(await rows(page),['Confirmed']);assert.equal(await page.locator('#personalization-status').textContent(),'Saving…');
      await page.locator('#response-tone').evaluate(node=>{node.value='concise';node.dispatchEvent(new Event('change',{bubbles:true}));});
      assert.equal(requests.length,1);release();await saved(page);
      assert.deepEqual(await rows(page),['Confirmed','Pending']);assert.equal(await page.locator('#response-tone').inputValue(),'balanced');
    });
    await scenario('rejected saves keep last confirmed state and allow correction and retry',async(page)=>{
      await profile(page,['Original']);
      let reject=true;
      await page.route(base+'/dashboard/personalization',route=>reject?route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Correct the message and try again.'})}):route.continue());
      await page.locator('#greeting-editor').fill('Correct me');await page.locator('#greeting-apply').click();
      await page.locator('#personalization-status[data-kind="error"]').waitFor();
      assert.deepEqual(await rows(page),['Original']);assert.equal(await page.locator('#greeting-editor').inputValue(),'Correct me');
      reject=false;await page.locator('#greeting-apply').click();await saved(page);assert.deepEqual(await rows(page),['Original','Correct me']);
    });
    await scenario('network, HTML and server errors block uncertain replays without losing text',async(page)=>{
      await profile(page,['Original']);
      await page.route(base+'/dashboard/personalization',route=>route.fulfill({status:503,contentType:'text/html',body:'upstream unavailable'}));
      await page.locator('#greeting-editor').fill('Keep this text');await page.locator('#greeting-apply').click();
      await page.locator('#personalization-status[data-kind="error"]').waitFor();
      assert.equal(await page.locator('#greeting-editor').inputValue(),'Keep this text');
      assert.deepEqual(await rows(page),['Original']);assert.equal(await page.locator('#greeting-apply').isDisabled(),true);
      assert.equal(await page.locator('#personalization-reload').isVisible(),true);
      assert.equal(await page.locator('#greeting-editor').getAttribute('readonly'),'');
    });
    await scenario('lost committed reset reply never displays success or partially changes confirmed UI',async(page)=>{
      await profile(page,['Last confirmed'],'friendly');
      await page.route(base+'/dashboard/personalization',async route=>{
        await route.fetch();await route.abort('failed');
      });
      await page.locator('#personalization-restore').click();await page.locator('[data-confirm-accept]').click();
      await page.locator('#personalization-status[data-kind="error"]').waitFor();
      assert.deepEqual(await rows(page),['Last confirmed']);assert.equal(await page.locator('#response-tone').inputValue(),'friendly');
      assert.equal(await page.locator('#personalization-restore').isDisabled(),true);
      await page.unroute(base+'/dashboard/personalization');await page.reload();
      assert.deepEqual(await rows(page),[]);assert.equal(await page.locator('#response-tone').inputValue(),'balanced');
    });
    await scenario('editing another row confirms before replacing unsaved text and success feedback expires',async(page)=>{
      await profile(page,['One','Two']);await page.locator('#greeting-editor').fill('Unsaved');
      await page.getByRole('button',{name:'Edit welcome message: Two',exact:true}).click();
      await page.locator('[data-confirm-cancel]').click();assert.equal(await page.locator('#greeting-editor').inputValue(),'Unsaved');
      await page.getByRole('button',{name:'Edit welcome message: Two',exact:true}).click();
      await page.locator('[data-confirm-accept]').click();
      await page.waitForFunction(()=>document.querySelector('#greeting-editor').value==='Two');
      await page.locator('#greeting-editor').fill('Changed');await page.locator('#greeting-apply').click();await saved(page);
      await page.waitForFunction(()=>document.querySelector('#personalization-status').textContent==='');
    });
    await scenario('authentication and CSRF rejections retain confirmed tone and editor text',async(page)=>{
      await profile(page,['Original'],'friendly');
      await page.locator('#greeting-editor').fill('Keep me');
      await page.route(base+'/dashboard/personalization',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'Please log in again.'})}));
      await pickTone(page,'concise');
      await page.locator('#personalization-status[data-kind="error"]').waitFor();
      assert.equal(await page.locator('#response-tone').inputValue(),'friendly');
      assert.equal(await page.locator('#greeting-editor').inputValue(),'Keep me');
      await page.unroute(base+'/dashboard/personalization');
      await page.route(base+'/dashboard/personalization',route=>route.fulfill({status:403,contentType:'text/plain',body:'Invalid security token'}));
      await page.locator('#greeting-apply').click();await page.locator('#personalization-status[data-kind="error"]').filter({hasText:'Reload Profile'}).waitFor();
      assert.deepEqual(await rows(page),['Original']);assert.equal(await page.locator('#greeting-editor').inputValue(),'Keep me');
    });
    await scenario('timed-out save unlocks copying while keeping replay and reset blocked',async(page)=>{
      await profile(page,['Original']);await page.clock.install();
      let release, started;
      const held=new Promise(resolve=>{release=resolve;});const began=new Promise(resolve=>{started=resolve;});
      await page.route(base+'/dashboard/personalization',async route=>{started();await held;try{await route.continue();}catch(_){}});
      await page.locator('#greeting-editor').fill('Timed-out draft');await page.locator('#greeting-apply').click();await began;
      await page.clock.fastForward(8100);await page.locator('#personalization-status[data-kind="error"]').waitFor();
      assert.equal(await page.locator('#greeting-apply').isDisabled(),true);
      assert.equal(await page.locator('#greeting-editor').inputValue(),'Timed-out draft');
      assert.equal(await page.locator('#greeting-editor').isDisabled(),false);
      assert.equal(await page.locator('#personalization-reload').isVisible(),true);
      release();
    });
    await scenario('storage denied degrades safely with one saved greeting',async(page)=>{
      await page.addInitScript(()=>{Storage.prototype.getItem=()=>{throw Error('storage disabled');};Storage.prototype.setItem=()=>{throw Error('storage disabled');};});
      await login(page);await save(page,{action:'greetings',greetings:['Valid fallback','Other']});await fresh(page);
      assert.equal(await heading(page),'Valid fallback');await page.reload();assert.equal(await heading(page),'Valid fallback');
      await page.locator('#prompt-input').fill('Storage-safe draft');
      assert.equal(await page.locator('#send-button').isEnabled(),true);
    });
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await scenario(theme+' mobile Profile and 100-character welcome fit without overflow',async(page)=>{
        await login(page);const token=await page.locator('[name=csrf_token]').first().inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:token}})).status(),200);
        await save(page,{action:'greetings',greetings:['W'.repeat(100)]});
        await page.goto(base+'/dashboard?tab=profile');
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        await page.locator('.personalization-preview summary').click();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Profile overflows');
        await fresh(page);assert.equal(await heading(page),'W'.repeat(100));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Chat overflows');
        await page.locator('#send-button').scrollIntoViewIfNeeded();
        const box=await page.locator('#send-button').boundingBox();assert.ok(box.y>=0&&box.y+box.height<=844);
      },{viewport:{width:320,height:844}});
    }
    console.log(JSON.stringify({passed,failed,skipped:0}));return failed?1:0;
  } finally {clearTimeout(timer);if(browser)await browser.close();server.kill();}
}
main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
