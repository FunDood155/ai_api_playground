/* Owner-scoped tree, disclosure preferences and real sidebar/workspace navigation. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,base})=>{
const A='00000000-0000-0000-0000-000000000001',B='00000000-0000-0000-0000-000000000002';
const group=(page,id)=>page.locator('[data-sidebar-toggle="'+id+'"]');
const folder=(page,id=A)=>page.locator('[data-sidebar-project="'+id+'"]');
async function control(page,mode){return page.evaluate(async mode=>(await fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode})})).json(),mode);}
async function open(page,cid=1){await login(page);await control(page,'reset');await control(page,'sidebar_seed');await page.goto(base+'/?conversation_id='+cid);await folder(page).waitFor();}
async function menu(page){if(page.viewportSize().width<=700&&!await page.evaluate(()=>document.body.classList.contains('sidebar-open')))await page.locator('#sidebar-toggle').click();await page.locator('#account-trigger').click();await page.locator('#workspace-launch').click();await page.locator('#workspace-dialog').waitFor();}
async function expand(page,id=A){const b=folder(page,id).locator('[data-project-toggle]');if(await b.getAttribute('aria-expanded')!=='true')await b.click();}
await scenario('sidebar stays immediately visible during held overview and preserves final selected project chat',async page=>{
 await login(page);await control(page,'reset');await control(page,'sidebar_seed');let release;const hold=new Promise(resolve=>release=resolve);
 await page.route(base+'/workspace/action',async route=>{if(route.request().postDataJSON()?.action==='overview')await hold;return route.continue();});
 const request=page.waitForRequest(r=>r.url()===base+'/workspace/action'&&r.postDataJSON()?.action==='overview');
 await page.goto(base+'/?conversation_id=3',{waitUntil:'domcontentloaded'});await request;
 assert.equal(await page.locator('html').evaluate(n=>n.classList.contains('sidebar-layout-pending')),false);
 assert.equal(await page.locator('#sidebar-layout-status').count(),0);
 assert.equal(await page.locator('.conversation-list').isVisible(),true);
 assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="3"]').isVisible(),true);
 assert.equal(await page.locator('#conversation-search').isVisible(),true);assert.equal(await page.locator('.new-chat').isVisible(),true);
 release();
 await folder(page).locator('[data-conversation-id="3"] [aria-current="page"]').waitFor();
 assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="3"]').count(),0);
});
await scenario('ordinary conversations stay visible before slow overview failure and recovery remains accessible',async page=>{
 await login(page);await control(page,'reset');let release;const hold=new Promise(resolve=>release=resolve);
 await page.route(base+'/workspace/action',async route=>{if(route.request().postDataJSON()?.action!=='overview')return route.continue();await hold;return route.fulfill({status:503,json:{error:'Unavailable'}});});
 await page.goto(base+'/?conversation_id=1',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!document.documentElement.classList.contains('sidebar-layout-pending'));
 assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="1"]').isVisible(),true);
 release();await page.locator('#sidebar-project-recovery').waitFor();
 await page.getByRole('link',{name:'Archived conversations',exact:true}).click();await page.waitForURL(/view=archived/);
 assert.equal(await page.locator('html').evaluate(n=>n.classList.contains('sidebar-layout-pending')),false);
});
await scenario('one account-menu launcher closes popup, opens general workspace and returns focus',async page=>{
 await open(page);assert.equal(await page.locator('#workspace-sidebar,#workspace-sidebar-list').count(),0);assert.equal(await page.locator('.workspace-launch').count(),1);assert.equal(await page.locator('#account-menu #workspace-launch').count(),1);assert.equal(await page.locator('[data-workspace-launch-label]').innerText(),'Memory');assert.equal(await page.locator('#account-menu [data-api-keys-open] span[aria-hidden=true]').textContent(),'🔑');await menu(page);assert(await page.locator('#account-menu').isHidden());assert.equal(await page.locator('#account-trigger').getAttribute('aria-expanded'),'false');assert.equal(await page.locator('[data-workspace-view="memory"]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('[data-workspace-view]').count(),2);await page.locator('#workspace-close').click();assert.equal(await page.evaluate(()=>document.activeElement.id),'account-trigger');
});
await scenario('independent groups/folders persist; active project auto-expands only without explicit choice',async page=>{
 await open(page,3);assert.equal(await folder(page).locator('[data-project-toggle]').getAttribute('aria-expanded'),'true');assert.equal(await folder(page,B).locator('[data-project-toggle]').getAttribute('aria-expanded'),'false');await folder(page).locator('[data-project-toggle]').click();await folder(page,B).locator('[data-project-toggle]').click();await group(page,'pinned').click();assert.equal(await group(page,'recent').getAttribute('aria-expanded'),'true');await group(page,'projects').click();await page.reload();assert.equal(await group(page,'pinned').getAttribute('aria-expanded'),'false');assert.equal(await group(page,'projects').getAttribute('aria-expanded'),'false');await group(page,'projects').click();assert.equal(await folder(page).locator('[data-project-toggle]').getAttribute('aria-expanded'),'false');assert.equal(await folder(page,B).locator('[data-project-toggle]').getAttribute('aria-expanded'),'true');
});
await scenario('tree keeps membership, pinned shortcut, active styling, archive isolation and unique forms',async page=>{
 await open(page,3);assert.equal(await folder(page).locator('[data-conversation-id]').count(),2);assert.equal(await page.locator('#sidebar-pinned-content [data-conversation-id="4"]').count(),1);assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="1"]').count(),1);assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="3"],#sidebar-recent-content [data-conversation-id="4"]').count(),0);assert.equal(await folder(page).locator('[data-conversation-id="3"] [aria-current="page"]').count(),1);assert.equal(await page.locator('.conversation-list [data-conversation-id="5"],.conversation-list [data-conversation-id="6"]').count(),0);assert(!((await page.locator('.conversation-list').innerText()).includes('FOREIGN')));assert.equal(await folder(page).locator('img').count(),0);
 const ids=await page.locator('[id]').evaluateAll(ns=>ns.map(n=>n.id));assert.equal(new Set(ids).size,ids.length);assert.equal(await page.locator('#rename-form-4').count(),1);assert.equal(await page.locator('[data-conversation-id="3"] .conversation-actions').count(),1);
 await page.getByRole('link',{name:'Archived conversations',exact:true}).click();await page.waitForURL(/view=archived/);await page.waitForLoadState('domcontentloaded');assert.equal(await page.locator('[data-sidebar-group]').count(),0);assert.equal(await page.locator('.conversation-list [data-conversation-id="5"]').count(),1);assert.equal(await page.locator('.conversation-list [data-conversation-id="3"]').count(),0);
});
await scenario('title tooltip follows clipped Recent, Pinned and Project rows and dismisses on interaction',async page=>{
 await open(page,3);await expand(page);
 for(const id of ['recent','pinned'])if(await group(page,id).getAttribute('aria-expanded')!=='true')await group(page,id).click();
 const tooltip=page.locator('.conversation-title-tooltip'), search=page.locator('#conversation-search');
 const selectors=['#sidebar-recent-content [data-conversation-id="1"]','#sidebar-pinned-content [data-conversation-id="4"]',
  '[data-project-chats] [data-conversation-id="3"]','[data-project-chats] [data-sidebar-shortcut][data-conversation-id="4"]'];
 function row(selector){return page.locator(selector+' .conversation-row > a');}
 const title='Shared clip check for a considerably long synthetic conversation title';
 const short=row(selectors[0]);
 await short.hover();await page.waitForTimeout(500);assert(await tooltip.isHidden());
 for(const selector of selectors){
  const link=row(selector);
  await page.mouse.move(950,40);
  await link.evaluate((node,text)=>{node.textContent=text;node.dataset.searchOriginalTitle=text;},title);
  await link.hover();assert(await tooltip.isHidden());
  await tooltip.waitFor();
  assert.equal(await tooltip.locator('div').textContent(),title);
  assert(Math.abs((await tooltip.boundingBox()).y-(await link.boundingBox()).y)<=1);
 }
 await search.fill('clip check');
 await page.locator('[data-project-chats] [data-conversation-id="3"] mark').waitFor();
 const project=row(selectors[2]);
 await project.hover();await tooltip.waitFor();assert.equal(await tooltip.locator('div').textContent(),title);
 await project.evaluate(node=>node.replaceWith(node.cloneNode(true)));
 assert(await tooltip.isHidden(),'replacement must dismiss the old tooltip');
 await page.mouse.move(950,40);await project.hover();await tooltip.waitFor();
 await page.locator('.conversation-list').evaluate(node=>node.dispatchEvent(new Event('scroll')));
 assert(await tooltip.isHidden());
 await page.mouse.move(950,40);await project.hover();await tooltip.waitFor();
 await page.setViewportSize({width:1280,height:720});
 await tooltip.waitFor({state:'hidden'});
 await page.mouse.move(950,40);await project.hover();await tooltip.waitFor();
 await page.locator('#tools-toggle').click();
 await tooltip.waitFor({state:'hidden'});
 await page.locator('#tools-close').click();
 await page.mouse.move(950,40);await project.hover();await tooltip.waitFor();
 await project.click();await tooltip.waitFor({state:'hidden'});
});
await scenario('mobile touch has no hover tooltip and keyboard tooltip stays inside viewport',async page=>{
 await open(page,3);await page.locator('#sidebar-toggle').tap();
 const link=folder(page).locator('[data-conversation-id="3"] .conversation-row > a');
 await link.evaluate(node=>{node.textContent='A long title for the narrow viewport covering accessibility and clipping behavior';});
 const tooltip=page.locator('.conversation-title-tooltip');
 await link.dispatchEvent('pointerover',{pointerType:'touch'});
 await page.waitForTimeout(500);assert(await tooltip.isHidden());
 await page.keyboard.press('Tab');await link.focus();await tooltip.waitFor();
 assert.equal(await tooltip.locator('div').textContent(),await link.textContent());
 const tip=await tooltip.boundingBox(), row=await link.boundingBox();
 assert(tip.x>=0&&tip.y>=0&&tip.x+tip.width<=320&&tip.y+tip.height<=720);
 assert(tip.y>=row.y+row.height||tip.y+tip.height<=row.y);
 if(process.env.TITLE_TOOLTIP_SCREENSHOTS) {
  await page.screenshot({path:process.env.TITLE_TOOLTIP_SCREENSHOTS+'/TARVX-title-tooltip-mobile.png'});
 }
 await page.locator('#sidebar-close').tap();await tooltip.waitFor({state:'hidden'});
},{viewport:{width:320,height:720},hasTouch:true,isMobile:true});
await scenario('collapsed tree search reveals titles and role previews; clear restores prior preferences',async page=>{
 await open(page);await folder(page).locator('[data-project-toggle]').click();await folder(page).locator('[data-project-toggle]').click();await group(page,'projects').click();const search=page.locator('#conversation-search');
 await page.route(base+'/search-messages?*',route=>{const u=new URL(route.request().url());const q=u.searchParams.get('q');return route.fulfill({json:{conversation_ids:q==='needle'?[3]:[],matches:q==='needle'?[{conversation_id:3,message_id:30,role:u.searchParams.get('role')==='user'?'user':'ai',preview:'Nested needle response'}]:[]}});});
 await search.fill('nested');await folder(page).locator('.conversation-row mark').waitFor();assert.equal(await group(page,'projects').getAttribute('aria-expanded'),'true');assert.equal(await folder(page).locator('[data-project-toggle]').getAttribute('aria-expanded'),'true');await search.fill('needle');await folder(page).locator('.search-match-preview:not([hidden])').waitFor();for(const role of ['user','ai','all']){const response=page.waitForResponse(r=>r.url().includes('/search-messages?')&&new URL(r.url()).searchParams.get('role')===role);await page.locator('[data-search-role="'+role+'"]').click();await response;}
 await folder(page).locator('.search-match-preview:not([hidden])').click();await page.waitForURL(/jump_message_id=30/);await page.locator('.search-jump-target').waitFor();
 await search.fill('');assert.equal(await group(page,'projects').getAttribute('aria-expanded'),'false');await group(page,'projects').click();assert.equal(await folder(page).locator('[data-project-toggle]').getAttribute('aria-expanded'),'false');await search.fill('missing');await page.waitForFunction(()=>document.querySelector('#search-empty').textContent==='No matching conversations.'&&!document.querySelector('#search-empty').hidden);assert.equal(await page.locator('.conversation-item:visible').count(),0);
});
await scenario('project preview restores sidebar after delayed grouping without changing message highlighting',async page=>{
 await open(page,3);const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
 assert.equal((await page.request.post(base+'/__test__/long-sidebar',{form:{csrf_token:csrf}})).status(),204);await page.reload();await folder(page).waitFor();
 const ids=[1,3,4,500,...Array.from({length:60},(_,i)=>100+i),...Array.from({length:60},(_,i)=>300+i)];
 await page.route(base+'/search-messages?*',async route=>{await page.waitForTimeout(300);await route.fulfill({json:{conversation_ids:ids,matches:[{conversation_id:3,message_id:30,role:'ai',preview:'Nested needle response'}]}});});
 await page.locator('#conversation-search').fill('needle');await page.waitForFunction(()=>document.querySelector('#conversation-search').dataset.searchPending==='false');
 const preview=folder(page).locator('[data-conversation-id="3"] .search-match-preview');await preview.scrollIntoViewIfNeeded();
 const top=await page.locator('.conversation-list').evaluate(n=>n.scrollTop);assert(top>0);
 await Promise.all([page.waitForNavigation(),preview.click()]);await page.locator('#message-30.search-jump-target mark').waitFor();
 await page.waitForFunction(top=>{const n=document.querySelector('.conversation-list');return tarvxSidebarProjects.ready()&&document.querySelector('#conversation-search').dataset.searchPending==='false'&&Math.abs(n.scrollTop-Math.min(top,n.scrollHeight-n.clientHeight))<=2;},top);
 assert.equal(await folder(page).locator('[data-conversation-id="3"] [aria-current="page"]').count(),1);
});
await scenario('Open Manage selects exact project; move/unassign updates tree without duplicate overview reads',async page=>{
 await open(page);const h=require('./project_test_helpers.cjs')(page);let reads=0;page.on('request',r=>{if(r.url()===base+'/workspace/action'&&r.postDataJSON()?.action==='overview')reads++;});await h.details(B);assert.equal(reads,1);assert.equal(await page.locator('#workspace-title').innerText(),'Beta');await page.locator('#workspace-close').click();await h.move('1',B);await folder(page,B).locator('[data-conversation-id="1"]').waitFor({state:'attached'});assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="1"]').count(),0);await h.conversation('1','Remove from Project');await page.getByRole('dialog',{name:'Remove from Project?',exact:true}).getByRole('button',{name:'Remove from Project',exact:true}).click();await page.locator('#sidebar-recent-content [data-conversation-id="1"]').waitFor({state:'attached'});assert.equal(await folder(page,B).locator('[data-conversation-id="1"]').count(),0);
});
await scenario('project conversation action forms pin/unpin and preserve unsent draft',async page=>{
 await open(page,3);const draft=page.locator('#prompt-input');await draft.fill('Do not lose my draft');const row=folder(page).locator('[data-conversation-id="3"]');await row.locator('.conversation-row').hover();await row.locator('.conversation-actions').click();await page.locator('#conversation-action-menu').getByRole('button',{name:'Pin',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#sidebar-pinned-content [data-conversation-id="3"]'));assert.equal(await draft.inputValue(),'Do not lose my draft');assert.equal(await page.locator('#rename-form-3').count(),1);await page.locator('#sidebar-pinned-content [data-conversation-id="3"] .conversation-row').hover();await page.locator('#sidebar-pinned-content [data-conversation-id="3"] .conversation-actions').click();await page.locator('#conversation-action-menu').getByRole('button',{name:'Unpin',exact:true}).click();await folder(page).locator('[data-conversation-id="3"] .conversation-actions').waitFor();assert.equal(await draft.inputValue(),'Do not lose my draft');
});
await scenario('blocked preference storage degrades safely with working controls',async page=>{
 await page.addInitScript(()=>{Storage.prototype.getItem=function(){throw Error('Unavailable');};Storage.prototype.setItem=function(){throw Error('Unavailable');};});await open(page);await group(page,'recent').click();assert.equal(await group(page,'recent').getAttribute('aria-expanded'),'false');await group(page,'recent').click();await expand(page);await folder(page).locator('[data-conversation-id="3"] .conversation-row>a').click();await page.waitForURL(/conversation_id=3/);assert.equal(await page.locator('#conversation-id').inputValue(),'3');
});
await scenario('failed overview retains ordinary chats and truthful error instead of empty projects',async page=>{
 await login(page);await control(page,'reset');await page.route(base+'/workspace/action',route=>route.request().postDataJSON()?.action==='overview'?route.fulfill({status:503,json:{error:'PRIVATE INTERNAL'}}):route.continue());await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>document.querySelector('#sidebar-project-status').textContent.includes('could not'));assert(!((await page.locator('#sidebar-project-status').innerText()).includes('PRIVATE')));assert.equal(await page.locator('#sidebar-recent-content [data-conversation-id="1"]').count(),1);await group(page,'pinned').click();await group(page,'recent').click();
});
await scenario('overview failure exposes contextual refresh and successful read restores controls without writes',async page=>{
 await login(page);await control(page,'reset');await control(page,'sidebar_seed');
 let fail=true,writes=0;
 await page.route(base+'/workspace/action',route=>{
  const action=route.request().postDataJSON()?.action;if(action!=='overview')writes++;
  return action==='overview'&&fail?route.fulfill({status:503,json:{error:'Private failure'}}):route.continue();
 });
 await page.goto(base+'/?conversation_id=1');await page.locator('#sidebar-project-recovery').waitFor();
 assert.equal(await page.locator('.sidebar-project-tools #sidebar-project-refresh').count(),0);
 assert.equal(await page.locator('#sidebar-project-refresh').isEnabled(),true);
 fail=false;await page.locator('#sidebar-project-refresh').click();await page.locator('#sidebar-project-recovery').waitFor({state:'hidden'});
 await folder(page).waitFor();assert.equal(await page.locator('#sidebar-project-new').isEnabled(),true);assert.equal(writes,0);
});
await scenario('failed initial availability can be explicitly rechecked instead of stranding Projects',async page=>{
 await login(page);await control(page,'reset');await control(page,'sidebar_seed');let checks=0;
 await page.route(base+'/workspace/status',route=>++checks===1?route.fulfill({status:503,json:{error:'Unavailable'}}):route.continue());
 await page.goto(base+'/?conversation_id=1');await page.locator('#sidebar-project-recovery').waitFor();
 await page.locator('#sidebar-project-refresh').click();await folder(page).waitFor();await page.locator('#sidebar-project-recovery').waitFor({state:'hidden'});
 assert.equal(checks,2);assert.equal(await page.locator('#sidebar-project-new').isEnabled(),true);
});
await scenario('two accounts keep private project names and disclosure preferences isolated',async page=>{
 await open(page);await group(page,'projects').click();async function logout(){await page.locator('#account-trigger').click();await page.locator('.logout-option').click();await page.waitForURL(base+'/login');}async function signIn(name){await page.locator('[name=username]').fill(name);await page.locator('[name=password]').fill('offline-browser-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/');await page.locator('[data-sidebar-project]').first().waitFor({state:'attached'});}
 await logout();await signIn('Account 2');assert.equal(await group(page,'projects').getAttribute('aria-expanded'),'true');assert.equal(await page.locator('[data-sidebar-project="'+A+'"]').count(),0);assert(!((await page.locator('.conversation-list').innerText()).includes('Alpha')));await logout();await signIn('Account 1');assert.equal(await group(page,'projects').getAttribute('aria-expanded'),'false');
});
await scenario('slow initial overview coalesces launcher read, then failed refresh preserves known tree',async page=>{
 await login(page);await control(page,'reset');await control(page,'sidebar_seed');let release;const held=new Promise(resolve=>release=resolve);let reads=0;
 await page.route(base+'/workspace/action',async route=>{if(route.request().postDataJSON()?.action!=='overview')return route.continue();reads++;await held;return route.continue();});
 const request=page.waitForRequest(r=>r.url()===base+'/workspace/action'&&r.postDataJSON()?.action==='overview');await page.goto(base+'/?conversation_id=1');await request;
 assert.match(await page.locator('#sidebar-project-status').innerText(),/Loading/);await group(page,'recent').click();assert.equal(await group(page,'recent').getAttribute('aria-expanded'),'false');await menu(page);release();await folder(page).waitFor();assert.equal(reads,1);await page.locator('#workspace-close').click();await page.unroute(base+'/workspace/action');
 await page.route(base+'/workspace/action',route=>route.request().postDataJSON()?.action==='overview'?route.fulfill({status:503,json:{error:'PRIVATE FAILURE'}}):route.continue());await menu(page);await page.waitForFunction(()=>document.querySelector('#sidebar-project-status').textContent.includes('could not'));assert.equal(await page.locator('[data-sidebar-project]').count(),2);assert(!((await page.locator('#sidebar-project-status').innerText()).includes('PRIVATE')));
});
await scenario('project create rename refreshes folders while inactive deletion preserves them',async page=>{
 await open(page);const h=require('./project_test_helpers.cjs')(page);const id=await h.create('New folder');await h.action(id,'Rename project');await page.locator('#project-org-name').fill('Renamed folder');await page.locator('#project-org-submit').click();await page.locator('#project-org-dialog').waitFor({state:'hidden'});assert.equal(await page.locator('.sidebar-project-name').filter({hasText:'New folder'}).count(),0);await h.action(id,'Delete Project');await page.waitForFunction(()=>document.querySelector('#project-delete-status').textContent.includes('not activated'));assert.equal(await page.locator('#project-delete-submit').isDisabled(),true);assert.equal(await page.locator('#project-delete-chats').isChecked(),false);await page.locator('#project-delete-cancel').click();assert.equal(await page.locator('.sidebar-project-name').filter({hasText:'Renamed folder'}).count(),1);assert.equal(await page.locator('[data-sidebar-project]').count(),3);
});
await scenario('adjacent conversation shortcuts skip duplicate pinned project link',async page=>{
 await open(page,4);assert.equal(await page.locator('.conversation-list [aria-current="page"]').count(),2);await page.keyboard.press('Alt+j');await page.waitForURL(/conversation_id=3/);assert.equal(await page.locator('#conversation-id').inputValue(),'3');
});
for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1440,390,320])await scenario(theme+' project hierarchy keyboard, launcher, focus and geometry '+width,async page=>{
 await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);if(width<700)await page.locator('#sidebar-toggle').click();await group(page,'pinned').focus();await page.keyboard.press('Enter');assert.equal(await group(page,'pinned').getAttribute('aria-expanded'),'false');await group(page,'recent').focus();await page.keyboard.press('Space');assert.equal(await group(page,'recent').getAttribute('aria-expanded'),'false');await expand(page);assert(await folder(page).locator('[data-conversation-id="3"]').isVisible());const bounds=await page.locator('#conversation-sidebar').boundingBox();assert(bounds.x>=-1&&bounds.x+bounds.width<=width+1);assert(await page.locator('.conversation-list').evaluate(n=>n.scrollWidth<=n.clientWidth+1));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await menu(page);assert(await page.locator('#workspace-dialog').isVisible());await page.keyboard.press('Escape');assert.equal(await page.locator('#workspace-dialog').isVisible(),false);assert(['account-trigger','sidebar-toggle'].includes(await page.evaluate(()=>document.activeElement.id)));if(process.env.SIDEBAR_PROJECT_SCREENSHOTS&&theme==='graphite'){if(width<700)await page.locator('#sidebar-toggle').click();await page.waitForFunction(()=>Math.abs(document.querySelector('#conversation-sidebar').getBoundingClientRect().left)<1);await page.screenshot({path:process.env.SIDEBAR_PROJECT_SCREENSHOTS+'/sidebar-'+width+'.png'});}
},{viewport:{width,height:900},...(width<700?{isMobile:true,hasTouch:true}:{})});
}}).then(code=>process.exitCode=code).catch(e=>{console.error(e);process.exitCode=1;});
