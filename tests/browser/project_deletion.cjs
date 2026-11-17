/* UI-only mocked deletion RPCs. Does NOT prove SQL, Storage, or live activation. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,base})=>{
const A='00000000-0000-0000-0000-000000000001',OID='11111111-1111-4111-8111-111111111111';
async function control(page,mode){return page.evaluate(async mode=>(await fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode})})).json(),mode);}
async function open(page,cid=3){await login(page);await control(page,'reset');await control(page,'sidebar_seed');await page.goto(base+'/?conversation_id='+cid);await page.locator('[data-sidebar-project]').first().waitFor();}
async function launch(page){await require('./project_test_helpers.cjs')(page).action(A,'Delete Project');await page.locator('#project-delete-dialog').waitFor();}
async function mock(page,options={}){
 const calls=[];let failed=false;
 let op={operation_id:OID,project_id:A,project_name:'Alpha <img src=x>',state:'prepared',
  delete_conversations:null,conversation_ids:['3','4'],file_count:2,files_remaining:2};
 await page.route(base+'/workspace/project-delete',async route=>{
  const data=route.request().postDataJSON();calls.push(data);
  if(options.inactive)return route.fulfill({status:503,json:{error:'Project Delete is not activated. Separate verification required.'}});
  if(data.action==='preview')return route.fulfill({json:op});
  assert.equal(data.operation_id,OID);
  if(data.action==='begin'){
   if(options.stale)return route.fulfill({status:409,json:{error:'Project contents changed or confirmation expired. Close and review again.'}});
   await options.hold;
   op={...op,state:'cleaning',delete_conversations:data.delete_conversations};
  }
  if(data.action==='step'){
   if(options.failOnce&&!failed){failed=true;return route.fulfill({status:503,json:{error:'Private byte deletion is unconfirmed.'}});}
   op={...op,files_remaining:Math.max(0,op.files_remaining-1)};
  }
  if(data.action==='finish')op={...op,state:'complete'};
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
 assert.equal(await page.locator('#project-delete-title img').count(),0);
 await page.locator('#project-delete-chats').check();assert.equal(await page.locator('#project-delete-submit').innerText(),'Delete Project & Chats');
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
 await page.locator('#project-delete-submit').click();
 await page.waitForFunction(()=>document.querySelector('#project-delete-submit').textContent==='Resume deletion');
 assert.equal(calls.at(-1).action,'status');assert.equal(calls.filter(c=>c.action==='step').length,1);
 assert.equal(await page.locator('#project-delete-choice').isVisible(),false);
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
 await page.keyboard.press('Escape');assert.equal(await page.locator('#project-delete-dialog').isVisible(),true);
 await page.locator('#project-delete-submit').evaluate(n=>n.click());assert.equal(calls.filter(c=>c.action==='begin').length,1);
 const navigation=page.waitForNavigation();release();await navigation;
});
for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [1440,390,320])await scenario(theme+' project deletion dialog fits '+width+'px and returns focus',async page=>{
 await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
 await mock(page);await launch(page);await page.waitForFunction(()=>!document.querySelector('#project-delete-submit').disabled);
 const d=page.locator('#project-delete-dialog'),b=await d.boundingBox();
 assert(b.x>=0&&b.y>=0&&b.x+b.width<=width+1);assert(await d.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
 assert.equal(await page.locator('#project-delete-chats').isChecked(),false);
 for(let i=0;i<6;i++){await page.keyboard.press('Tab');assert(await d.evaluate(n=>n.contains(document.activeElement)));}
 await page.keyboard.press('Escape');assert.equal(await d.isVisible(),false);
 assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('sidebar-project-more')),true);
},{viewport:{width,height:850},...(width<700?{isMobile:true,hasTouch:true}:{})});
}}).then(code=>process.exitCode=code).catch(e=>{console.error(e);process.exitCode=1;});
