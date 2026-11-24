/* UI-only mocked deletion RPCs. Does NOT prove SQL, Storage, or live activation. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,base})=>{
const A='00000000-0000-0000-0000-000000000001',OID='11111111-1111-4111-8111-111111111111';
async function control(page,mode){return page.evaluate(async mode=>(await fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode})})).json(),mode);}
async function open(page,cid=3){await login(page);await control(page,'reset');await control(page,'sidebar_seed');await page.goto(base+'/?conversation_id='+cid);await page.locator('[data-sidebar-project]').first().waitFor();}
async function launch(page){await require('./project_test_helpers.cjs')(page).action(A,'Delete Project');await page.locator('#project-delete-dialog').waitFor();}
async function mock(page,options={}){
 const calls=[];let failed=false,lostBegin=false,lostFinish=false;
 let op={operation_id:OID,project_id:A,project_name:options.name||'Alpha <img src=x>',state:options.existing?'cleaning':'prepared',
  delete_conversations:options.existing?Boolean(options.chats):null,conversation_ids:['3','4'],file_count:2,files_remaining:2};
 await page.route(base+'/workspace/project-delete',async route=>{
  const data=route.request().postDataJSON();calls.push(data);
  if(options.inactive)return route.fulfill({status:503,json:{error:'Project Delete is not activated. Separate verification required.'}});
  if(data.action==='preview'){await options.previewHold;return route.fulfill({json:op});}
  assert.equal(data.operation_id,OID);
  if(data.action==='begin'){
   if(options.stale)return route.fulfill({status:409,json:{error:'Project contents changed or confirmation expired. Close and review again.'}});
   if(options.blocked)return route.fulfill({status:409,json:{error:'Resolve pending conversation work before deleting this project.'}});
   await options.hold;
   op={...op,state:'cleaning',delete_conversations:data.delete_conversations};
   if(options.unknownBegin&&!lostBegin){lostBegin=true;return route.fulfill({status:503,json:{error:'Deletion result is unconfirmed.'}});}
  }
  if(data.action==='step'){
   await options.stepHold;
   if(options.failOnce&&!failed){failed=true;return route.fulfill({status:503,json:{error:'Private byte deletion is unconfirmed.'}});}
   op={...op,files_remaining:Math.max(0,op.files_remaining-1)};
  }
  if(data.action==='finish'){op={...op,state:'complete'};if(options.unknownFinish&&!lostFinish){lostFinish=true;return route.fulfill({status:503,json:{error:'Final deletion response is unconfirmed.'}});}}
  return route.fulfill({json:op});
 });return calls;
}
await scenario('inactive deletion never enables destructive submission',async page=>{
 await open(page);const calls=await mock(page,{inactive:true});await launch(page);
 await page.waitForFunction(()=>document.querySelector('#project-delete-status').textContent.includes('not activated'));
 assert.equal(await page.locator('#project-delete-submit').isDisabled(),true);
 assert.equal(await page.locator('#project-delete-chats').isChecked(),false);
 assert.match(await page.locator('#project-delete-warning').innerText(),/Project Memory and Project Dropbox files will be permanently deleted/);
 await page.keyboard.press('Escape');assert.equal(await page.locator('#project-delete-dialog').isVisible(),false);
 assert.deepEqual(calls.map(c=>c.action),['preview']);
});
for(const chats of [false,true])await scenario('confirmation resets checkbox, preserves choice and routes confirmed '+(chats?'active-chat deletion':'keep-chats outcome'),async page=>{
 await open(page);const calls=await mock(page);await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 assert.equal(await page.locator('#project-delete-title').innerText(),'Delete project?');
 assert.equal(await page.locator('#project-delete-name').innerText(),'Alpha <img src=x>');
 assert.equal(await page.locator('#project-delete-name img').count(),0);
 assert.equal(await page.locator('#project-delete-status').isVisible(),false);
 assert((await page.locator('#project-delete-outcome').innerText()).includes('pin/archive settings are kept'));
 await page.getByLabel('Also delete project conversations',{exact:true}).check();assert.equal(await page.locator('#project-delete-submit').innerText(),'Delete project & chats');
 assert.match(await page.locator('#project-delete-outcome').innerText(),/messages and Chat Memory will also be permanently deleted/);
 await page.locator('#project-delete-cancel').click();assert.equal(calls.filter(c=>c.action!=='preview').length,0);
 await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 assert.equal(await page.locator('#project-delete-chats').isChecked(),false);
 if(chats)await page.locator('#project-delete-chats').check();
 const navigation=page.waitForNavigation();await page.locator('#project-delete-submit').click();await navigation;
 assert.equal(calls.filter(c=>c.action==='begin').length,1);
 assert.equal(calls.find(c=>c.action==='begin').delete_conversations,chats);
 assert.equal(calls.filter(c=>c.action==='step').length,2);
 assert.equal(calls.at(-1).action,'finish');
 assert.equal(new URL(page.url()).search,chats?'':'?conversation_id=3');
});
await scenario('uncertain cleanup stops; status check never silently retries private removal',async page=>{
 await open(page);const calls=await mock(page,{failOnce:true});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Check deletion status');
 assert.equal(calls.filter(c=>c.action==='step').length,1);assert.equal(calls.some(c=>c.action==='finish'),false);
 assert.equal(await page.locator('#project-delete-status').innerText(),'Private byte deletion is unconfirmed.');
 assert.equal(await page.locator('#project-delete-recovery').isVisible(),true);
 assert.match(await page.locator('#project-delete-recovery').innerText(),/no automatic retry/);
 assert.equal(await page.locator('#project-delete-submit').getAttribute('data-intent'),'status');
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Resume deletion');
 assert.equal(calls.at(-1).action,'status');assert.equal(calls.filter(c=>c.action==='step').length,1);
 assert.equal(await page.locator('#project-delete-choice').isVisible(),false);
 assert.equal(await page.locator('#project-delete-chats').isDisabled(),true);
 assert.match(await page.locator('#project-delete-outcome').innerText(),/Confirmed:.*kept.*Closing does not cancel/);
 assert.equal(await page.locator('#project-delete-recovery').isVisible(),false);
 const navigation=page.waitForNavigation();await page.locator('#project-delete-submit').click();await navigation;
 assert.equal(calls.filter(c=>c.action==='begin').length,1);
 assert.equal(calls.filter(c=>c.action==='step').length,3);
});
await scenario('stale confirmation performs no cleanup and explains review',async page=>{
 await open(page);const calls=await mock(page,{stale:true});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-status').textContent.includes('confirmation expired'));
 assert.equal(calls.some(c=>c.action==='step'||c.action==='finish'),false);
 await page.locator('#project-delete-cancel').click();
});
await scenario('pending confirmation prevents duplicate submissions and accidental Escape dismissal',async page=>{
 await open(page);let release;const hold=new Promise(r=>release=r);const calls=await mock(page,{hold});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 const beginRequest=page.waitForRequest(r=>r.url()===base+'/workspace/project-delete'&&r.postDataJSON()?.action==='begin');await page.locator('#project-delete-submit').click();await beginRequest;
 assert.equal(await page.locator('#project-delete-cancel').isDisabled(),true);
 assert.equal(await page.locator('#project-delete-submit').getAttribute('aria-busy'),'true');
 assert.equal(await page.locator('#project-delete-status').innerText(),'Deleting project…');
 await page.keyboard.press('Escape');assert.equal(await page.locator('#project-delete-dialog').isVisible(),true);
 await page.locator('#project-delete-submit').evaluate(n=>n.click());assert.equal(calls.filter(c=>c.action==='begin').length,1);
 const navigation=page.waitForNavigation();release();await navigation;
});
await scenario('preview loading is compact and Escape cancels without beginning deletion',async page=>{
 await open(page);let release;const previewHold=new Promise(r=>release=r);const calls=await mock(page,{previewHold});
 await launch(page);assert.equal(await page.locator('#project-delete-status').innerText(),'Checking project…');
 assert.equal(await page.locator('#project-delete-submit').isDisabled(),true);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'project-delete-cancel');
 await page.keyboard.press('Escape');release();
 assert.equal(await page.locator('#project-delete-dialog').isVisible(),false);
 await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 assert.equal(await page.locator('#project-delete-chats').isChecked(),false);
 assert.equal(await page.locator('#project-delete-status').isVisible(),false);
 assert.equal(calls.every(c=>c.action==='preview'),true);await page.locator('#project-delete-cancel').click();
});
for(const chats of [false,true])await scenario('reopened operation retains immutable '+(chats?'delete':'keep')+' choice without another Begin',async page=>{
 await open(page);const calls=await mock(page,{existing:true,chats});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 assert.equal(await page.locator('#project-delete-submit').innerText(),'Resume deletion');
 assert.equal(await page.locator('#project-delete-cancel').innerText(),'Close');
 assert.equal(await page.locator('#project-delete-choice').isVisible(),false);
 assert.equal(await page.locator('#project-delete-chats').isDisabled(),true);
 assert.match(await page.locator('#project-delete-outcome').innerText(),chats?/permanently deleted/:/are kept/);
 assert.match(await page.locator('#project-delete-outcome').innerText(),/Closing does not cancel/);
 await page.locator('#project-delete-cancel').click();await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 const navigation=page.waitForNavigation();await page.locator('#project-delete-submit').click();await navigation;
 assert.equal(calls.some(c=>c.action==='begin'),false);
 assert.equal(new URL(page.url()).search,chats?'':'?conversation_id=3');
});
await scenario('unknown Begin checks status separately and never repeats Begin',async page=>{
 await open(page);const calls=await mock(page,{unknownBegin:true});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Check deletion status');
 assert.equal(calls.some(c=>c.action==='step'),false);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Resume deletion');
 assert.equal(calls.at(-1).action,'status');assert.equal(calls.some(c=>c.action==='step'),false);
 const navigation=page.waitForNavigation();await page.locator('#project-delete-submit').click();await navigation;
 assert.equal(calls.filter(c=>c.action==='begin').length,1);
});
await scenario('pending-work error remains readable without any file cleanup',async page=>{
 await open(page);const calls=await mock(page,{blocked:true});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-status').textContent.includes('pending conversation work'));
 assert.equal(calls.some(c=>c.action==='step'||c.action==='finish'),false);
 assert.equal(await page.locator('#project-delete-submit').innerText(),'Check deletion status');
 await page.locator('#project-delete-cancel').click();
});
await scenario('lost final response cannot show completion before explicit status verification',async page=>{
 await open(page);const calls=await mock(page,{unknownFinish:true});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Check deletion status');
 assert.equal(new URL(page.url()).search,'?conversation_id=3');
 assert.match(await page.locator('#project-delete-status').innerText(),/Final deletion response is unconfirmed/);
 const navigation=page.waitForNavigation();await page.locator('#project-delete-submit').click();await navigation;
 assert.equal(calls.at(-1).action,'status');assert.equal(calls.filter(c=>c.action==='finish').length,1);
});
await scenario('confirmed choice becomes immutable during cleanup before response completion',async page=>{
 await open(page);let release;const stepHold=new Promise(r=>release=r);const calls=await mock(page,{stepHold});await launch(page);
 await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 await page.locator('#project-delete-chats').check();
 const stepRequest=page.waitForRequest(r=>r.url()===base+'/workspace/project-delete'&&r.postDataJSON()?.action==='step');
 await page.locator('#project-delete-submit').click();await stepRequest;
 assert.equal(await page.locator('#project-delete-choice').isVisible(),false);
 assert.match(await page.locator('#project-delete-outcome').innerText(),/Confirmed:.*permanently deleted/);
 assert.equal(await page.locator('#project-delete-cancel').isDisabled(),true);
 const navigation=page.waitForNavigation();release();await navigation;
 assert.equal(calls.filter(c=>c.action==='begin').length,1);assert.equal(calls.find(c=>c.action==='begin').delete_conversations,true);
});
for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [1440,390,320])await scenario(theme+' project deletion dialog fits '+width+'px and returns focus',async page=>{
 await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
 await mock(page);await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 const d=page.locator('#project-delete-dialog'),b=await d.boundingBox();
 assert(b.x>=0&&b.y>=0&&b.x+b.width<=width+1);assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 assert.equal(await page.locator('#project-delete-chats').isChecked(),false);
 assert.equal(await page.locator('#project-delete-status').isVisible(),false);
 assert(b.height<510,'default confirmation should be content-sized');
 assert.equal(await d.evaluate(n=>n.matches(':modal')),true);
 const described=await d.getAttribute('aria-describedby');for(const id of ['project-delete-name','project-delete-warning','project-delete-outcome','project-delete-irreversible'])assert(described.split(' ').includes(id));
 const contrast=await page.locator('#project-delete-submit').evaluate(n=>{
  const s=getComputedStyle(n),lum=c=>{const rgb=c.match(/[0-9.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
  const fg=lum(s.color),bg=lum(s.backgroundColor);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
 });assert(contrast>=4.5,'destructive button text contrast');
 if(width<700){assert((await page.locator('#project-delete-submit').boundingBox()).height>=44);assert((await page.locator('#project-delete-choice').boundingBox()).height>=44);}
 await page.locator('#project-delete-chats').check();assert.equal(await page.locator('#project-delete-submit').innerText(),'Delete project & chats');
 const checked=await d.boundingBox();assert(checked.x>=0&&checked.x+checked.width<=width+1);assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 if(process.env.PROJECT_DELETE_SCREENSHOT_DIR)await page.screenshot({path:process.env.PROJECT_DELETE_SCREENSHOT_DIR+'/'+theme+'-'+width+'.png'});
 for(let i=0;i<6;i++){await page.keyboard.press('Tab');assert(await d.evaluate(n=>n.contains(document.activeElement)));}
 for(let i=0;i<6;i++){await page.keyboard.press('Shift+Tab');assert(await d.evaluate(n=>n.contains(document.activeElement)));}
 await page.keyboard.press('Escape');await d.waitFor({state:'hidden'});
 await page.waitForFunction(()=>document.activeElement.classList.contains('sidebar-project-more'));
 await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);assert.equal(await page.locator('#project-delete-chats').isChecked(),false);await page.locator('#project-delete-cancel').click();
},{viewport:{width,height:850},...(width<700?{isMobile:true,hasTouch:true}:{})});
await scenario('long quoted HTML-like Unicode name wraps and narrow dialog scrolls',async page=>{
 await open(page);const name="“Δοκιμή” <img src=x onerror=alert(1)> '名' — "+'very_long_name_'.repeat(10);
 await mock(page,{name});await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 assert.equal(await page.locator('#project-delete-name').textContent(),name);assert.equal(await page.locator('#project-delete-name img').count(),0);
 const d=page.locator('#project-delete-dialog'),b=await d.boundingBox();assert(b.x>=0&&b.y>=0&&b.x+b.width<=321&&b.y+b.height<=361);
 assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 assert(await d.evaluate(n=>n.scrollHeight>n.clientHeight));
 await page.locator('#project-delete-cancel').focus();await page.keyboard.press('Escape');
 assert.equal(await d.isVisible(),false);
},{viewport:{width:320,height:360}});
}}).then(code=>process.exitCode=code).catch(e=>{console.error(e);process.exitCode=1;});
