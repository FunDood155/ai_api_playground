/* Focused sidebar UI checks with the existing fake server and Playwright runtime.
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
      await page.goto(base+'/new-chat');await page.waitForURL(base+'/');
    }
    const longTitle='Synthetic conversation with a long readable title that must remain available in its full keyboard tooltip';
    const popup=page=>page.locator('#conversation-action-menu');
    async function openActions(page,row) {
      await row.hover();await row.locator('.conversation-actions').click();
      await popup(page).waitFor();
    }
    async function aligned(page) {
      const geometry=await page.evaluate(()=>{
        const search=document.querySelector('#conversation-search');
        const box=search.getBoundingClientRect(),style=getComputedStyle(search);
        return [
          document.querySelector('.new-chat svg').getBoundingClientRect().left,
          document.querySelector('.sidebar-search-icon').getBoundingClientRect().left,
          document.querySelector('.new-chat span').getBoundingClientRect().left,
          box.left+parseFloat(style.paddingLeft)+parseFloat(style.borderLeftWidth),
          document.querySelector('.archive-navigation svg').getBoundingClientRect().left,
          document.querySelector('.archive-navigation span').getBoundingClientRect().left,
          document.querySelector('.new-chat').getBoundingClientRect().height,
          document.querySelector('.archive-navigation').getBoundingClientRect().height
        ];
      });
      assert.ok(Math.abs(geometry[0]-geometry[1])<=1&&Math.abs(geometry[2]-geometry[3])<=1,
        'New Chat and search are not aligned: '+geometry);
      assert.ok(Math.abs(geometry[0]-geometry[4])<=1&&Math.abs(geometry[2]-geometry[5])<=1&&Math.abs(geometry[6]-geometry[7])<=1,
        'New Chat and Archived rows are not aligned: '+geometry);
    }
    async function desktopActions(page,link) {
      const row=link.locator('..'),actions=row.locator('.conversation-actions');
      await link.evaluate(e=>e.blur());await actions.evaluate(e=>e.blur());await page.mouse.move(1000,20);
      const textWidth=()=>link.evaluate(e=>{const s=getComputedStyle(e);return e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight);});
      const rest=await textWidth(),bounds=await row.boundingBox();
      assert.equal(await actions.evaluate(e=>getComputedStyle(e).opacity),'0');
      assert.equal(await actions.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
      assert.ok(rest>bounds.width-24,'idle title does not reclaim action width');
      await link.hover();assert.equal(await actions.evaluate(e=>getComputedStyle(e).opacity),'1');
      assert.ok(rest-await textWidth()>=26,'hover reserves title space for one action');
      assert.deepEqual(await row.boundingBox(),bounds);
      await link.focus();await page.keyboard.press('Tab');
      assert.equal(await actions.evaluate(e=>document.activeElement===e),true);
      assert.notEqual(await actions.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
      await page.keyboard.press('Enter');
      assert.deepEqual(await popup(page).getByRole('button').allTextContents(),['Pin','Archive','Rename','Delete']);
      const menu=await popup(page).boundingBox();
      assert.ok(menu.x>=0&&menu.y>=0&&menu.y+menu.height<768);
      await page.keyboard.press('Alt+n');assert.equal(await popup(page).isVisible(),true);
      await page.keyboard.press('Escape');
      assert.equal(await actions.evaluate(e=>document.activeElement===e),true);
      await openActions(page,row);
      await page.locator('#conversation-search').click();
      assert.equal(await popup(page).isVisible(),false);
    }
    async function noOverflow(page) {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal page overflow');
    }
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      await scenario(theme+' desktop sidebar readability, icons, focus and menu',async(page,context)=>{
        await open(page,context);
        const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
        assert.equal((await page.request.post(base+'/dashboard/profile',{form:{action:'appearance',appearance:theme,csrf_token:csrf}})).status(),200);
        await page.goto(base+'/?conversation_id=1');
        const sidebar=page.locator('#conversation-sidebar'),link=page.locator('.conversation-row > a').first();
        assert.equal((await sidebar.boundingBox()).width,280);
        assert.equal(await link.evaluate(e=>getComputedStyle(e).fontSize),'13px');
        assert.equal(await link.getAttribute('aria-current'),'page');
        await link.evaluate((e,text)=>{e.textContent=text;},longTitle);
        await desktopActions(page,link);
        assert.equal(await link.evaluate(e=>getComputedStyle(e).whiteSpace),'nowrap');
        assert.equal(await link.evaluate(e=>getComputedStyle(e).textOverflow),'ellipsis');
        assert.ok(await link.evaluate(e=>e.scrollWidth>e.clientWidth));
        const tooltip=page.locator('.conversation-title-tooltip');
        await page.keyboard.press('Tab');await link.focus();await tooltip.waitFor();
        assert.equal((await tooltip.locator('div').textContent()).trim(),longTitle);
        await page.keyboard.press('Escape');assert(await tooltip.isHidden());
        await page.mouse.move(900,100);
        await link.hover();
        assert(await tooltip.isHidden(), 'pointer activation must be delayed');
        await tooltip.waitFor();
        const linkBounds=await link.boundingBox(), tipBounds=await tooltip.boundingBox();
        assert(tipBounds.x>(await sidebar.boundingBox()).width);
        assert(Math.abs(tipBounds.y-linkBounds.y)<=1,'tooltip must align with the row');
        if(process.env.TITLE_TOOLTIP_SCREENSHOTS&&theme==='graphite') {
          await page.screenshot({path:path.join(process.env.TITLE_TOOLTIP_SCREENSHOTS,'TARVX-title-tooltip-desktop.png')});
        }
        await page.mouse.move(900,100);assert(await tooltip.isHidden());
        await link.hover();
        await page.keyboard.press('Tab'); // restore keyboard focus visibility after the pointer test
        for(const selector of ['.new-chat']) {
          const control=page.locator(selector).first();
          assert.equal(await control.locator('svg').getAttribute('stroke'),'currentColor');
          assert.equal(await control.locator('svg').getAttribute('aria-hidden'),'true');
          await control.focus();assert.ok((await control.boundingBox()).height>=32);
          assert.notEqual(await control.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
        }
        assert.equal(await page.locator('.new-chat').innerText(),'New Chat');
        assert.equal(await page.locator('.new-chat').getAttribute('href'),'/new-chat');
        await aligned(page);
        const styles=await page.evaluate(()=>{
          const root=document.documentElement,list=document.querySelector('.conversation-list');
          const webkit=CSS.supports('selector(::-webkit-scrollbar)');
          const style=(e,p)=>getComputedStyle(e,p);
          const thumb=webkit?style(list,'::-webkit-scrollbar-thumb').backgroundColor:style(list).scrollbarColor;
          const ctx=document.createElement('canvas').getContext('2d');
          function luminance(pixel) {
            return Array.from(pixel).slice(0,3).map(v=>v/255)
              .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
              .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
          }
          ctx.fillStyle=style(root).getPropertyValue('--panel');ctx.fillRect(0,0,1,1);
          const panel=luminance(ctx.getImageData(0,0,1,1).data);
          ctx.fillStyle=webkit?thumb:style(root).getPropertyValue('--scrollbar-thumb');ctx.fillRect(0,0,1,1);
          const foreground=luminance(ctx.getImageData(0,0,1,1).data);
          return {
            root:webkit?style(root,'::-webkit-scrollbar-thumb').backgroundColor:style(root).scrollbarColor,
            thumb, track:webkit?style(list,'::-webkit-scrollbar-track').backgroundColor:null,
            width:webkit?style(list,'::-webkit-scrollbar').width:style(list).scrollbarWidth,
            rounded:webkit?style(list,'::-webkit-scrollbar-thumb').borderTopLeftRadius:null,
            contrast:(Math.max(panel,foreground)+.05)/(Math.min(panel,foreground)+.05)
          };
        });
        assert.equal(styles.root,styles.thumb);
        assert.ok(styles.contrast>=3,'scroll thumb contrast on sidebar panel: '+styles.contrast);
        if(styles.track!==null) {
          assert.equal(styles.track,'rgba(0, 0, 0, 0)');
          assert.equal(styles.width,'7px');
          assert.equal(styles.rounded,'999px');
        } else {
          assert.match(styles.thumb,/rgba\(0, 0, 0, 0\)$|transparent$/);
          assert.equal(styles.width,'thin');
        }
        const search=page.locator('#conversation-search');
        assert.equal((await search.boundingBox()).height,36,'search matches compact desktop navigation');
        assert.ok(parseFloat(await search.evaluate(e=>getComputedStyle(e).paddingLeft))>=30);
        assert.equal(await page.locator('.sidebar-search-icon').getAttribute('stroke'),'currentColor');
        await search.focus();assert.notEqual(await search.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
        await page.locator('#account-trigger').click();
        assert.equal(await page.locator('#account-trigger').getAttribute('aria-expanded'),'true');
        const divider=page.locator('.account-menu-divider');assert.equal(await divider.isVisible(),true);
        assert.equal((await divider.boundingBox()).height,1);
        assert.notEqual(await divider.evaluate(e=>getComputedStyle(e).backgroundColor),await page.locator('#account-menu').evaluate(e=>getComputedStyle(e).backgroundColor));
        assert.equal(await page.locator('.logout-form [name=csrf_token]').inputValue(),csrf);
        await noOverflow(page);
        if(process.env.SIDEBAR_SCREENSHOTS)await page.screenshot({path:path.join(process.env.SIDEBAR_SCREENSHOTS,'sidebar-'+theme+'.png')});
        await page.keyboard.press('Escape');assert.equal(await page.locator('#account-menu').isVisible(),false);
        await page.locator('.new-chat').click();await page.waitForURL(base+'/');assert.equal(await page.locator('.empty-state').count(),1);
      });
    }
    for(const width of [390,320]) {
      await scenario('mobile sidebar controls and navigation at '+width+'px',async(page,context)=>{
        await open(page,context);assert.equal(await page.locator('#conversation-sidebar').evaluate(e=>e.inert),true);
        await page.locator('#sidebar-toggle').click();assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
        await page.waitForFunction(()=>Math.abs(document.querySelector('#conversation-sidebar').getBoundingClientRect().left)<0.5);
        for(const selector of ['.new-chat','#conversation-search','.conversation-actions','.archive-navigation']) {
          const box=await page.locator(selector).first().boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'mobile control clipped: '+selector);
        }
        for(const selector of ['.conversation-actions']) {
          const box=await page.locator(selector).first().boundingBox();assert.ok(box.width>=44&&box.height>=44);
          assert.equal(await page.locator(selector).first().evaluate(e=>getComputedStyle(e).opacity),'1');
        }
        await aligned(page);
        await page.locator('.conversation-actions').first().tap();
        const menu=await popup(page).boundingBox();
        assert.ok(menu.x>=0&&menu.x+menu.width<=width&&menu.y>=0&&menu.y+menu.height<=844);
        await page.keyboard.press('Escape');
        assert.equal(await popup(page).isVisible(),false);
        await noOverflow(page);
        if(process.env.SIDEBAR_SCREENSHOTS)await page.screenshot({path:path.join(process.env.SIDEBAR_SCREENSHOTS,'sidebar-'+width+'.png')});
        await page.locator('#sidebar-close').click();assert.equal(await page.locator('#conversation-sidebar').evaluate(e=>e.inert),true);
        await page.locator('#sidebar-toggle').click();await page.locator('.new-chat').click();await page.waitForURL(base+'/');
        assert.equal(await page.locator('.empty-state').count(),1);await noOverflow(page);
      },{viewport:{width,height:844},isMobile:true,hasTouch:true});
    }
    async function checkDelete(page,row,id,returnId,view="") {
      const requests=[],native=[];
      const url=base+'/delete-conversation/'+id;
      const onRequest=r=>{if(r.method()==='POST'&&r.url()===url)requests.push(new URLSearchParams(r.postData()));};
      const onDialog=d=>{native.push(d.type());return d.dismiss();};
      page.on('request',onRequest);page.on('dialog',onDialog);
      const modal=page.getByRole('dialog',{name:'Delete conversation?'});
      const trigger=row.locator('.conversation-actions');
      const csrf=await row.locator('..').locator('[data-confirm-delete] [name=csrf_token]').inputValue();
      await openActions(page,row);await popup(page).getByRole('button',{name:'Delete'}).click();
      await modal.getByRole('button',{name:'Cancel'}).click();
      assert.equal(requests.length,0);
      assert.equal(await trigger.evaluate(e=>document.activeElement===e),true);
      await openActions(page,row);await popup(page).getByRole('button',{name:'Delete'}).click();
      const response=page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST');
      await modal.getByRole('button',{name:'Delete'}).click();
      assert.equal((await response).status(),302);
      await row.waitFor({state:'detached'});
      assert.equal(requests.length,1);
      assert.equal(requests[0].get('csrf_token'),csrf);
      assert.equal(requests[0].get('return_conversation_id'),returnId);
      assert.equal(requests[0].get('view'),view);
      assert.deepEqual(native,[]);
      page.off('request',onRequest);page.off('dialog',onDialog);
    }
    await scenario('newly inserted row inherits desktop action layout and SVGs',async(page,context)=>{
      await open(page,context);
      await page.locator('#prompt-input').fill('Synthetic dynamic row');await page.locator('#prompt-input').press('Enter');
      await page.waitForSelector('.ai-message');
      const link=page.locator('.conversation-row > a[aria-current="page"]');
      await link.waitFor();const id=(await link.getAttribute('href')).split('/').pop();assert.notEqual(id,'1');
      const row=link.locator('..');
      assert.equal(await row.locator('.conversation-actions').count(),1);
      assert.equal(await row.evaluate(e=>e.closest('section').id),'recent-conversations');
      await link.evaluate((e,text)=>{e.textContent=text;},longTitle);await desktopActions(page,link);
      await checkDelete(page,row,id,id);
    });
    await scenario('pin/archive persist, search and navigation follow the view, drafts survive',async(page,context)=>{
      await open(page,context);await page.goto(base+'/?conversation_id=1');
      const row=page.locator('[data-conversation-id="1"] .conversation-row');
      const prompt=page.locator('#prompt-input'),search=page.locator('#conversation-search');
      const act=async(name)=>{
        await openActions(page,row);
        const nav=page.waitForNavigation();
        await popup(page).getByRole('button',{name,exact:true}).click();
        await nav;
      };
      await prompt.fill('Draft survives archive');
      await act('Pin');
      assert.equal(await row.evaluate(e=>e.closest('section').getAttribute('aria-labelledby')),'pinned-heading');
      await page.reload();assert.equal(await prompt.inputValue(),'Draft survives archive');
      await act('Unpin');assert.equal(await page.locator('#pinned-heading').count(),1);assert.equal(await page.locator('#sidebar-pinned-content .conversation-item').count(),0);
      await act('Pin');await act('Archive');
      assert.equal(page.url(),base+'/');
      assert.equal(await row.count(),0);
      await search.fill('saved');
      await page.waitForFunction(()=>document.querySelector('#search-empty').textContent==='No matching conversations.');
      assert.equal(await page.locator('.search-match-preview:visible').count(),0);
      await page.getByRole('link',{name:'Archived conversations'}).click();
      await page.waitForURL(base+'/?view=archived');
      assert.equal(await search.inputValue(),'');
      await search.fill('saved');
      const preview=page.locator('.search-match-preview:visible');
      await preview.waitFor();
      assert.match(await preview.getAttribute('href'),/view=archived/);
      await preview.click();
      await page.waitForSelector('.search-jump-target');
      assert.match(page.url(),/view=archived/);
      assert.equal(await prompt.inputValue(),'Draft survives archive');
      await page.reload();assert.equal(await search.inputValue(),'saved');
      await search.fill('');
      await openActions(page,row);
      assert.deepEqual(await popup(page).getByRole('button').allTextContents(),['Unarchive','Rename','Delete']);
      await page.keyboard.press('Escape');
      await act('Unarchive');
      assert.equal(page.url(),base+'/?conversation_id=1');
      assert.equal(await row.evaluate(e=>e.closest('section').id),'recent-conversations');
      assert.equal(await prompt.inputValue(),'Draft survives archive');
      await search.fill('');
    });
    await scenario('archive navigation keeps view and shortcuts follow only visible archived links',async(page,context)=>{
      await open(page,context);
      await page.locator('#prompt-input').fill('Archive navigation fixture');
      await page.locator('#prompt-input').press('Enter');
      await page.getByText('browser reply',{exact:true}).waitFor();
      const id=await page.locator('#conversation-id').inputValue();
      const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
      for(const cid of [id,'1']) {
        const response=await page.request.post(base+'/conversation/'+cid+'/state',{
          form:{csrf_token:csrf,action:'archive'},maxRedirects:0
        });
        assert.equal(response.status(),302);
      }
      await page.goto(base+'/conversation/'+id);
      const first=page.url();assert.match(first,/view=archived/);
      const links=page.locator('.conversation-row > a');
      assert.deepEqual(await links.evaluateAll(es=>es.map(e=>e.getAttribute('href'))),['/conversation/'+id,'/conversation/1']);
      await page.keyboard.press('Alt+j');await page.waitForURL(base+'/?conversation_id=1&view=archived');
      await page.keyboard.press('Alt+k');await page.waitForURL(first);
      await page.goBack();assert.match(page.url(),/conversation_id=1&view=archived/);
      await page.goForward();assert.equal(page.url(),first);
      await checkDelete(page,page.locator('[data-conversation-id="'+id+'"] .conversation-row'),id,id,'archived');
      await page.waitForURL(base+'/?view=archived');
      assert.equal(await links.count(),1);
      await page.getByRole('link',{name:'Back to conversations'}).click();await page.waitForURL(base+'/');
      assert.equal(await links.count(),0);
      const response=await page.request.post(base+'/conversation/1/state',{
        form:{csrf_token:csrf,action:'unarchive',view:'archived'},maxRedirects:0
      });
      assert.equal(response.status(),302);
    });
    for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1648,1366,390,320]) {
      await scenario(theme+' themed search rest/hover/focus/clear '+width,async(page,context)=>{
        await open(page,context);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
        if(width<700)await page.locator('#sidebar-toggle').click();
        await page.waitForFunction(()=>Math.abs(document.getElementById('conversation-sidebar').getBoundingClientRect().left)<1);
        const search=page.locator('#conversation-search');await page.mouse.move(width-1,800);
        const idle=await search.evaluate(n=>{
          const s=getComputedStyle(n);
          const controls=[document.querySelector('.new-chat'),document.querySelector('.archive-navigation'),n]
            .map(item=>item.getBoundingClientRect().toJSON());
          return {bg:s.backgroundColor,border:s.borderTopColor,controls};
        });
        const [first,second,box]=idle.controls;
        assert.equal(idle.bg,'rgba(0, 0, 0, 0)');
        assert.equal(idle.border,'rgba(0, 0, 0, 0)');
        assert(idle.controls.every(item=>item.height===(width<700?44:36)&&item.width===first.width));
        assert.equal(second.y-first.bottom,3);
        assert.equal(box.y-second.bottom,3);
        assert.equal(await search.getAttribute('type'),'search');assert.equal(await search.getAttribute('aria-label'),'Search conversations');
        await aligned(page);await search.hover();assert.notEqual(await search.evaluate(n=>getComputedStyle(n).backgroundColor),idle.bg);
        await search.focus();assert.equal(await search.evaluate(n=>getComputedStyle(n).outlineWidth),'2px');
        assert.deepEqual(await search.boundingBox(),{x:box.x,y:box.y,width:box.width,height:box.height});
        await search.fill('saved');await page.locator('#conversation-sidebar .search-role-button[data-search-role="all"]').waitFor();
        await search.press('Escape');assert.equal(await search.inputValue(),'');assert.equal(await page.locator('#conversation-sidebar .search-role-filters').isVisible(),false);
        await search.fill('saved');await search.evaluate(n=>{n.value='';n.dispatchEvent(new Event('search'));});
        assert.equal(await page.locator('#conversation-sidebar .search-role-filters').isVisible(),false);await noOverflow(page);
      },{viewport:{width,height:844},hasTouch:width<700});
    }
    let longSidebarSeeded=false;
    async function seedLongSidebar(page){
      if(longSidebarSeeded)return;
      const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
      assert.equal((await page.request.post(base+'/__test__/long-sidebar',{form:{csrf_token:csrf}})).status(),204);longSidebarSeeded=true;
    }
    await scenario('search preview/title navigation keeps one-shot scroll through delayed uncached results and exact message jumps',async(page,context)=>{
      await open(page,context);await seedLongSidebar(page);await page.goto(base+'/?conversation_id=500');
      const ids=[1,500,...Array.from({length:60},(_,i)=>100+i),...Array.from({length:60},(_,i)=>300+i)];let delay=false;
      await page.route(base+'/search-messages?*',async route=>{
        const u=new URL(route.request().url()),sender=u.searchParams.get('role')==='user'?'user':'ai';
        if(delay)await page.waitForTimeout(450);
        await route.fulfill({json:{conversation_ids:ids,matches:[{conversation_id:1,message_id:sender==='user'?1:2,role:sender,preview:'Synthetic saved '+(sender==='user'?'prompt':'reply')}]}});
      });
      const search=page.locator('#conversation-search'),list=page.locator('.conversation-list');await search.fill('saved');
      await page.waitForFunction(()=>document.querySelector('#conversation-search').dataset.searchPending==='false');
      for(const role of ['all','user','ai']){
        if(role!=='all'){await page.locator('#conversation-sidebar .search-role-button[data-search-role="'+role+'"]').click();await page.waitForFunction(()=>document.querySelector('#conversation-search').dataset.searchPending==='false');}
        const preview=page.locator('[data-conversation-id="1"] .search-match-preview');await preview.scrollIntoViewIfNeeded();
        const before=await list.evaluate(n=>n.scrollTop);assert(before>200);
        // Missing cache on the destination exercises final-result, not interim-DOM, restoration.
        await page.evaluate(()=>window.addEventListener('pagehide',()=>{for(const key of Object.keys(sessionStorage))if(key.startsWith('ai-playground-results-'))sessionStorage.removeItem(key);},{once:true}));
        delay=true;await Promise.all([page.waitForNavigation(),preview.click()]);
        const url=new URL(page.url());assert.equal(url.searchParams.get('conversation_id'),'1');assert.equal(url.searchParams.get('jump_message_id'),role==='user'?'1':'2');assert.equal(url.searchParams.get('jump_query'),'saved');
        await page.locator('.search-jump-target mark').first().waitFor();
        await page.waitForFunction(top=>{const n=document.querySelector('.conversation-list');return document.querySelector('#conversation-search').dataset.searchPending==='false'&&Math.abs(n.scrollTop-Math.min(top,n.scrollHeight-n.clientHeight))<=2;},before);
        assert.equal(await page.locator('#conversation-sidebar .search-role-button[data-search-role="'+role+'"]').getAttribute('aria-pressed'),'true');
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('tarvx-sidebar-action-scroll-1')),null);
      }
      const title=page.locator('[data-conversation-id="140"] .conversation-row>a');await title.scrollIntoViewIfNeeded();const top=await list.evaluate(n=>n.scrollTop);assert(top>200);
      await Promise.all([page.waitForNavigation(),title.click()]);await page.waitForFunction(top=>Math.abs(document.querySelector('.conversation-list').scrollTop-top)<=2,top);
      assert.equal(new URL(page.url()).searchParams.get('conversation_id'),'140');assert.equal(new URL(page.url()).searchParams.has('jump_message_id'),false);
      await page.reload();await page.waitForFunction(()=>document.querySelector('#conversation-search').dataset.searchPending==='false');assert.equal(await list.evaluate(n=>n.scrollTop),0);
      await search.fill('');assert.equal(await page.evaluate(()=>sessionStorage.getItem('tarvx-sidebar-action-scroll-1')),null);
      await page.goto(base+'/new-chat');assert.equal(await list.evaluate(n=>n.scrollTop),0);
    });
    await scenario('archived search title results preserve their own offset and do not leak into regular navigation',async(page,context)=>{
      await open(page,context);await seedLongSidebar(page);await page.goto(base+'/?view=archived');
      await page.route(base+'/search-messages?*',route=>route.fulfill({json:{conversation_ids:Array.from({length:60},(_,i)=>200+i),matches:[]}}));
      await page.locator('#conversation-search').fill('scroll');await page.waitForFunction(()=>document.querySelector('#conversation-search').dataset.searchPending==='false');
      const link=page.locator('[data-conversation-id="240"] .conversation-row>a');await link.scrollIntoViewIfNeeded();const top=await page.locator('.conversation-list').evaluate(n=>n.scrollTop);assert(top>200);
      await Promise.all([page.waitForNavigation(),link.click()]);await page.waitForFunction(top=>Math.abs(document.querySelector('.conversation-list').scrollTop-top)<=2,top);
      assert.equal(new URL(page.url()).searchParams.get('view'),'archived');await page.locator('.archive-navigation').click();await page.waitForLoadState('domcontentloaded');assert.equal(await page.locator('.conversation-list').evaluate(n=>n.scrollTop),0);
    });
    await scenario('sidebar search, restoration, jump, rename/delete and logout',async(page,context)=>{
      await open(page,context);
      const roles=[];
      await page.route(base+'/search-messages?*',route=>{
        const url=new URL(route.request().url()),q=url.searchParams.get('q'),role=url.searchParams.get('role');roles.push(role);
        if(q==='error')return route.fulfill({status:503,json:{error:'Synthetic search outage'}});
        const found=q==='saved';const sender=role==='user'?'user':'ai';
        return route.fulfill({json:{conversation_ids:found?[1]:[],matches:found?[{conversation_id:1,message_id:sender==='user'?1:2,role:sender,preview:'Synthetic saved '+(sender==='user'?'prompt':'reply')}]:[]}});
      });
      const search=page.locator('#conversation-search');
      await search.fill('Synthetic');await page.waitForSelector('.conversation-row mark');
      assert.equal(await page.locator('.conversation-row mark').textContent(),'Synthetic');
      await search.fill('saved');await page.waitForSelector('.search-match-preview:not([hidden])');
      for(const role of ['user','ai','all']) {
        const response=page.waitForResponse(r=>r.url().includes('/search-messages?')&&new URL(r.url()).searchParams.get('role')===role);
        await page.locator('#conversation-sidebar .search-role-button[data-search-role="'+role+'"]').click();await response;
        assert.equal(await page.locator('#conversation-sidebar .search-role-button[data-search-role="'+role+'"]').getAttribute('aria-pressed'),'true');
      }
      assert.ok(roles.includes('user')&&roles.includes('ai')&&roles.includes('all'));
      await page.reload();assert.equal(await search.inputValue(),'saved');await page.waitForSelector('.search-match-preview mark');
      await page.locator('.search-match-preview').click();await page.waitForURL(/jump_message_id=2/);
      await page.waitForSelector('.search-jump-target');
      await search.fill('no-match');await page.waitForFunction(()=>!document.querySelector('#search-empty').hidden);
      assert.equal(await page.locator('.conversation-item:visible').count(),0);
      await search.fill('error');await page.waitForFunction(()=>document.querySelector('#search-empty').textContent==='Message search unavailable.');
      await search.fill('');await page.waitForFunction(()=>!document.querySelector('.conversation-item').hidden);
      await page.locator('[data-conversation-id="1"] .conversation-row').hover();
      await openActions(page,page.locator('[data-conversation-id="1"] .conversation-row'));
      await popup(page).getByRole('button',{name:'Rename'}).click();const form=page.locator('#rename-form-1');assert.equal(await form.isVisible(),true);
      await form.locator('[name=title]').fill('Discard me');await form.locator('[name=title]').press('Escape');assert.equal(await form.isVisible(),false);
      await openActions(page,page.locator('[data-conversation-id="1"] .conversation-row'));await popup(page).getByRole('button',{name:'Rename'}).click();
      await form.locator('[name=title]').fill(longTitle);await form.locator('[name=title]').press('Enter');await form.waitFor({state:'hidden'});
      assert.equal((await page.locator('[data-conversation-id="1"] .conversation-row > a').textContent()).trim(),longTitle);
      await page.locator('[data-conversation-id="1"] .conversation-row').hover();
      await checkDelete(page,page.locator('[data-conversation-id="1"] .conversation-row'),'1','1');
      await page.locator('#account-trigger').click();await page.locator('.logout-option').click();await page.waitForURL(base+'/login');
    });
    await scenario('long sidebars retain a one-shot, view-specific offset through state redirects',async(page,context)=>{
      await open(page,context);
      await seedLongSidebar(page);
      const list=page.locator('.conversation-list');
      const row=page.locator('[data-conversation-id="500"] .conversation-row');
      async function action(name,restore=true) {
        await row.evaluate(e=>e.scrollIntoView({block:'center'}));
        await openActions(page,row);
        const before=await list.evaluate(e=>e.scrollTop);
        const nav=page.waitForNavigation();
        await popup(page).getByRole('button',{name,exact:true}).click();
        await nav;
        const expected=await list.evaluate((e,p)=>p.restore?Math.min(p.before,e.scrollHeight-e.clientHeight):0,{before,restore});
        try {await page.waitForFunction(expected=>Math.abs(document.querySelector('.conversation-list').scrollTop-expected)<=2,expected,{timeout:3000});}
        catch(error){throw Error(name+' expected '+expected+' actual '+await list.evaluate(e=>e.scrollTop)+' URL '+page.url());}
        return before;
      }
      await page.goto(base+'/?conversation_id=500');
      for(const id of [140,141]) {
        const link=page.locator('[data-conversation-id="'+id+'"] .conversation-row > a');
        await link.evaluate(e=>e.scrollIntoView({block:'center'}));
        const top=await list.evaluate(e=>e.scrollTop);assert.ok(top>500);
        await Promise.all([page.waitForNavigation(),link.click()]);
        await page.waitForFunction(top=>Math.abs(document.querySelector('.conversation-list').scrollTop-top)<3,top);
        const bounds=await link.boundingBox(),viewport=await list.boundingBox();
        assert.ok(bounds.y>=viewport.y&&bounds.y+bounds.height<=viewport.y+viewport.height);
      }
      await page.reload();assert.equal(await list.evaluate(e=>e.scrollTop),0,'ordinary navigation must not persist through refresh');
      await page.goto(base+'/?conversation_id=500');
      assert.ok(await action('Archive')>500);
      await page.reload();
      assert.equal(await list.evaluate(e=>e.scrollTop),0,'refresh must not replay an action offset');
      await page.getByRole('link',{name:'Archived conversations'}).click();
      assert.equal(await list.evaluate(e=>e.scrollTop),0,'Archive must not inherit the regular view offset');
      const archivedLink=page.locator('[data-conversation-id="220"] .conversation-row > a');
      await archivedLink.evaluate(e=>e.scrollIntoView({block:'center'}));
      const archivedTop=await list.evaluate(e=>e.scrollTop);assert.ok(archivedTop>500);
      await Promise.all([page.waitForNavigation(),archivedLink.click()]);
      await page.waitForFunction(top=>Math.abs(document.querySelector('.conversation-list').scrollTop-top)<3,archivedTop);
      assert.ok(await action('Unarchive')>500);
      await page.getByRole('link',{name:'Back to conversations'}).click();
      assert.equal(await list.evaluate(e=>e.scrollTop),0);
      assert.ok(await action('Pin')>500);
      assert.ok(await action('Unpin')>500);
      await action('Archive');
      await page.goto(base+'/?conversation_id=500&view=archived');
      assert.ok(await action('Unarchive',false)>500,'selected Unarchive must leave the Archived view');
      assert.equal(page.url(),base+'/?conversation_id=500');
      await page.route(base+'/search-messages?**',route=>{
        const ids=[500,...Array.from({length:60},(_,i)=>100+i),...Array.from({length:60},(_,i)=>300+i)];
        return route.fulfill({json:{conversation_ids:ids,matches:[]}});
      });
      await page.locator('#conversation-search').fill('scrollmatch');
      await row.waitFor();
      await page.evaluate(()=>window.addEventListener('pagehide',()=>{
        sessionStorage.removeItem('ai-playground-results-1-all');
      },{once:true}));
      await row.evaluate(e=>e.scrollIntoView({block:'center'}));
      await openActions(page,row);
      const before=await list.evaluate(e=>e.scrollTop);
      assert.ok(before>500);
      const nav=page.waitForNavigation();
      await popup(page).getByRole('button',{name:'Pin',exact:true}).click();await nav;
      await row.waitFor();
      await page.waitForFunction(before=>{
        const list=document.querySelector('.conversation-list');
        return Math.abs(list.scrollTop-Math.min(before,list.scrollHeight-list.clientHeight))<=2;
      },before);
      await page.locator('#conversation-search').fill('');
      await page.evaluate(()=>{
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if(key.startsWith('tarvx-sidebar-action-scroll-'))throw new Error('Storage unavailable');
          return set.call(this,key,value);
        };
      });
      assert.ok(await action('Unpin',false)>500);
      assert.equal(await row.evaluate(e=>e.closest('section').id),'recent-conversations');

    });
    console.log(JSON.stringify({passed,failed,skipped:0,services:'local offline fakes'}));return failed?1:0;
  } finally {
    clearTimeout(timer);if(browser)await browser.close();server.kill();
    await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(resolve,2000).unref();});
  }
}
main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
