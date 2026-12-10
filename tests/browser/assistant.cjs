/* Browser scenarios use synthetic fixtures only; native database tests are separate. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({assistant:true,workspaces:true,run:async({scenario,login,send,base})=>{
 async function optIn(page,mode='approval',knowledge=false,memoryIndex=false){
  await page.goto(base+'/dashboard?tab=profile');
  await page.locator('#assistant-settings input[name=agent_enabled]').check();
  await page.locator('#assistant-settings select[name=permission_mode]').selectOption(mode);
  if(knowledge){await page.locator('#assistant-settings input[name=knowledge_enabled]').check();await page.locator('#assistant-settings input[name=auto_index_enabled]').check();}
  if(memoryIndex){await page.locator('#assistant-settings input[name=memory_index_enabled]').check();await page.locator('#assistant-settings input[name=recall_enabled]').check();}
  await page.locator('#assistant-settings input[name=timezone_name]').fill('Asia/Kolkata');
  await page.getByRole('button',{name:'Save assistant settings'}).click();
  await page.waitForURL(/dashboard\?tab=profile/);
  await page.waitForFunction(()=>document.querySelector('#assistant-settings input[name=agent_enabled]').checked);
 }
 async function records(page){return page.evaluate(()=>fetch('/__test__/assistant').then(r=>r.json()));}
 await scenario('Today and Tasks manual CRUD and exact task read use no generation',async page=>{
  await login(page,true);await optIn(page);
  await page.goto(base+'/tasks');
  const create=page.locator('form').filter({has:page.getByRole('button',{name:'Create task'})});
  await create.locator('[name=title]').fill('QA manual');
  await create.locator('[name=due_date]').fill('2026-12-31');
  await create.locator('[name=priority]').selectOption('high');
  await create.getByRole('button',{name:'Create task'}).click();
  await page.getByText('QA manual',{exact:true}).waitFor();
  await page.goto(base+'/today');assert.equal(await page.getByText('QA manual',{exact:true}).count(),1);
  assert.equal((await records(page)).generation_calls,0);
  await page.goto(base+'/?conversation_id=1');await send(page,'Show my tasks');
  await page.locator('.ai-message').last().getByText('QA manual',{exact:true}).waitFor();
  assert.equal((await records(page)).generation_calls,0);
  await page.reload();
  await page.locator('.ai-message').last().getByText('QA manual',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.ai-message:last-of-type .regenerate-response-button')?.getAttribute('aria-disabled')==='true');
  assert.equal(await page.locator('.ai-message').last().locator('.assistant-result').count(),1);
  const table=page.locator('.ai-message').last().locator('.assistant-task-table');
  await table.getByRole('button',{name:'Complete QA manual'}).click();
  await table.getByRole('button',{name:'Reopen QA manual'}).waitFor();
  assert.equal((await records(page)).tasks[0].status,'done');
  await table.getByRole('button',{name:'Reopen QA manual'}).click();
  await table.getByRole('button',{name:'Complete QA manual'}).waitFor();
  assert.equal((await records(page)).tasks[0].status,'todo');
  await page.goto(base+'/tasks');await page.getByText('QA manual',{exact:true}).click();
  const edit=page.locator('details').filter({hasText:'QA manual'}).locator('form').first();
  await edit.locator('[name=status]').selectOption('done');await edit.getByRole('button',{name:'Save changes'}).click();
  await page.getByText('Task saved.',{exact:true}).waitFor();
  assert.equal((await records(page)).tasks[0].status,'done');
 });
 await scenario('default approval retains exact review and only commits after user approves',async page=>{
  await login(page,true);await optIn(page);
  await page.goto(base+'/?conversation_id=1');await send(page,'Create a task named QA API Test, high priority, due December 31, 2026.');
  await page.locator('.ai-message').last().getByText(/requires your approval/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  const dialog=page.locator('.assistant-review-dialog');
  await dialog.waitFor();
  await dialog.getByText(/Deadline: 2026-12-31/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await records(page)).tasks.length,0);
  await page.getByRole('button',{name:'Review actions',exact:true}).last().click();
  await dialog.getByRole('button',{name:'Approve',exact:true}).click();
  await dialog.getByText('Applied',{exact:true}).first().waitFor();
  await page.locator('.ai-message').last().locator('.assistant-action-summary').getByText(/Task created: QA API Test/).filter({visible:true}).waitFor();
  assert.equal(await page.locator('.ai-message').last().locator('.ai-response').getByText(/requires your approval/).filter({visible:true}).count(),0);
  assert.match(await page.locator('.ai-message').last().locator('.ai-response').evaluate(n=>originalAiMarkdown.get(n)),/requires your approval/);
  await page.reload();
  await page.getByRole('button',{name:'View activity',exact:true}).last().waitFor();
  assert.equal(await dialog.isVisible(),false);
  await page.locator('.ai-message').last().locator('.assistant-action-summary').getByText(/Task created: QA API Test/).filter({visible:true}).waitFor();
  await page.goto(base+'/tasks');
  await page.getByText('Activity',{exact:false}).first().waitFor();
  assert.equal((await records(page)).tasks[0].due_date,'2026-12-31');
  assert.equal((await records(page)).generation_calls,0);
 });
 await scenario('natural shopping request respects approval and exact polite task listing',async page=>{
  await login(page,true);await optIn(page,'approval');
  await page.goto(base+'/?conversation_id=1');
  const request='I need to pick up vegetables tomorrow evening. Could you add that to my to-do list?';
  await send(page,request);
  await page.locator('.ai-message').last().getByText(/requires your approval/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  await page.goto(base+'/tasks');
  await page.getByRole('button',{name:'Reject',exact:true}).click();
  await page.getByText('Assistant review: rejected.',{exact:true}).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  await optIn(page,'all');await page.goto(base+'/?conversation_id=1');
  await send(page,request);
  await page.locator('.ai-message').last().getByText(/Task created: Pick up vegetables/).filter({visible:true}).waitFor();
  assert.match((await records(page)).tasks[0].due_date,/^\d{4}-\d{2}-\d{2}$/);
  await send(page,'Can you show me all the tasks?');
  await page.locator('.ai-message').last().getByText('Pick up vegetables',{exact:true}).waitFor();
  assert.equal((await records(page)).generation_calls,0);
 });
 await scenario('allow all exact action, native proposal requires review and native task read returns real rows',async page=>{
  await login(page,true);await optIn(page,'all');
  await page.goto(base+'/?conversation_id=1');
  await send(page,'Create task named Exact task');
  await page.locator('.ai-message').last().getByText(/Task created: Exact task/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,1);
  await send(page,'Add a task about Native proposal with high priority');
  await page.locator('.ai-message').last().getByText(/requires your approval/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,1);
  await page.locator('.assistant-review-dialog').getByRole('button',{name:'Dismiss approval dialog'}).click();
  await send(page,'What tasks do I have?');
  await page.locator('.ai-message').last().getByText('Exact task',{exact:true}).waitFor();
  assert.equal((await records(page)).generation_calls,3);
 });
 await scenario('existing Memory panel supports categorized personal memory and revisions',async page=>{
  await login(page,true);await optIn(page,'approval',true,true);await page.goto(base+'/?conversation_id=1');
  await page.locator('#account-trigger').click();await page.locator('.workspace-launch').click();
  await page.getByRole('button',{name:'Personal Memory',exact:true}).click();
  await page.locator('#workspace-chat-memory-add').click();
  await page.locator('#workspace-memory-title').fill('Tea');
  await page.locator('#workspace-memory-category').selectOption('preference');
  await page.locator('#workspace-memory-content').fill('Tea at 7 PM');
  await page.locator('#workspace-memory-save').click();
  await page.locator('#workspace-memory-list').getByText('Tea at 7 PM',{exact:true}).waitFor();
  await page.locator('#workspace-memory-list').getByText('Index: keyword',{exact:true}).waitFor();
  await page.locator('#workspace-memory-list').getByRole('button',{name:'Edit',exact:true}).click();
  await page.locator('#workspace-memory-content').fill('Tea at 8 PM');
  await page.locator('#workspace-memory-save').click();
  await page.locator('#workspace-memory-list').getByText('Tea at 8 PM',{exact:true}).waitFor();
  await page.locator('#workspace-memory-list').getByRole('button',{name:'History',exact:true}).click();
  await page.locator('#workspace-memory-list').getByText('Tea at 7 PM',{exact:true}).waitFor();
 });
 await scenario('Dropbox indexing requires separate explicit consent and shows keyword citation',async page=>{
  await login(page,true);await optIn(page,'approval',true);await page.goto(base+'/?conversation_id=1');
  await page.locator('#account-trigger').click();await page.locator('.workspace-launch').click();
  await page.getByRole('button',{name:'Common Dropbox',exact:true}).click();
  const choosing=page.waitForEvent('filechooser');await page.locator('#workspace-common-upload-add').click();
  const chooser=await choosing;await chooser.setFiles({name:'QA knowledge.md',mimeType:'text/markdown',buffer:Buffer.from('Maple-83 is a synthetic integration reference.')});
  assert.equal(await page.locator('#workspace-index-on-upload').isChecked(),false);
  await page.locator('#workspace-index-on-upload').check();
  await page.locator('#workspace-common-upload-save').click();
  await page.locator('.common-file-row').getByText('Index: keyword',{exact:true}).waitFor();
  await page.locator('#workspace-close').click();
  await send(page,'Search my documents for Maple-83');
  await page.locator('.ai-message').last().getByText(/QA knowledge.md/).waitFor();
  await page.locator('.ai-message').last().getByText(/Maple-83 is a synthetic integration reference/).filter({visible:true}).waitFor();
 });
 await scenario('final cuts mixed request applies once and approval reviews are independent',async page=>{
  await login(page,true);await optIn(page,'all',true,true);
  await page.locator('#assistant-settings input[name=capture_enabled]').check();
  await page.getByRole('button',{name:'Save assistant settings'}).click();
  await page.goto(base+'/?conversation_id=1');
  const prompt='Create a task named QA Revision, due tomorrow, and remember that I prefer learning through small projects.';
  await send(page,prompt);
  await page.locator('.ai-message').last().getByText(/Task created: QA Revision/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,1);
  assert.equal((await records(page)).memories.length,1);
  assert.equal((await records(page)).memories[0].category,'preference');
  const due=(await records(page)).tasks[0].due_date;
  assert.match(due,/^\d{4}-\d{2}-\d{2}$/);
  await send(page,prompt);
  await page.locator('.ai-message').last().getByText(/Task already exists: QA Revision/).filter({visible:true}).waitFor();
  assert.equal((await records(page)).tasks.length,1);
  assert.equal((await records(page)).memories.length,1);
  await optIn(page,'approval',true,true);
  await page.goto(base+'/?conversation_id=1');
  await send(page,'Remember that I prefer concise examples, and then create a task named QA Approval, due tomorrow.');
  const dialog=page.locator('.assistant-review-dialog');await dialog.waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Approve',exact:true}).count(),2);
  assert.equal((await records(page)).tasks.length,1);
  assert.equal((await records(page)).memories.length,1);
  await dialog.locator('.assistant-review-row').filter({hasText:'QA Approval'}).getByRole('button',{name:'Approve'}).click();
  await dialog.locator('.assistant-review-row').filter({hasText:'QA Approval'}).getByText('Applied',{exact:true}).waitFor();
  await dialog.locator('.assistant-review-row').filter({hasText:'concise examples'}).getByRole('button',{name:'Reject'}).click();
  await dialog.locator('.assistant-review-row').filter({hasText:'concise examples'}).getByText('Rejected',{exact:true}).waitFor();
  assert.equal((await records(page)).tasks.length,2);
  assert.equal((await records(page)).memories.length,1);
  await page.reload();assert.equal(await dialog.isVisible(),false);
  const summary=page.locator('.ai-message').last().locator('.assistant-action-summary');
  await summary.getByText(/Task created: QA Approval/).filter({visible:true}).waitFor();
  await summary.getByText(/Memory not saved: I prefer concise examples/).waitFor();
  assert.equal(await summary.getByText(/requires your approval/).count(),0);
 });
 await scenario('final cuts pre-admission 500 preserves draft and same conversation remains usable',async page=>{
  await login(page,true);await optIn(page,'all',true,true);
  await page.locator('#assistant-settings input[name=capture_enabled]').check();
  await page.getByRole('button',{name:'Save assistant settings'}).click();
  await page.goto(base+'/?conversation_id=1');
  await send(page,'I need to pick up vegetables tomorrow evening. Could you add that to my to-do list?');
  await send(page,'Remember that my preferred study time is 8 PM.');
  await send(page,'Search my memories for preferred study time');
  await page.locator('.ai-message').last().getByText(/8 PM/).filter({visible:true}).first().waitFor();
  await page.locator('#account-trigger').click();await page.locator('.workspace-launch').click();
  await page.getByRole('button',{name:'Common Dropbox',exact:true}).click();
  const choosing=page.waitForEvent('filechooser');await page.locator('#workspace-common-upload-add').click();
  const chooser=await choosing;await chooser.setFiles({name:'Aurora QA.md',mimeType:'text/markdown',buffer:Buffer.from('Aurora protocol uses Cedar-47 and seven tests.')});
  await page.locator('#workspace-index-on-upload').check();
  await page.locator('#workspace-common-upload-save').click();
  await page.locator('.common-file-row').getByText('Index: keyword',{exact:true}).waitFor();
  await page.locator('#workspace-close').click();
  const before=await records(page);
  const armed=await page.evaluate(()=>fetch('/__test__/assistant-fail-next-context',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken}}).then(r=>r.status));
  assert.equal(armed,204);
  const question='Answer from my documents: Aurora protocol';
  const failed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===base+'/');
  await send(page,question);
  const response=await failed;assert.equal(response.status(),500);assert.equal((await response.json()).outcome,'rejected');
  assert.equal(await page.locator('#prompt-input').inputValue(),question);
  assert.equal(await page.locator('.existing-chat-recovery').count(),0);
  assert.equal(await page.locator('#send-button').isEnabled(),true);
  assert.equal((await records(page)).generation_calls,before.generation_calls);
  assert.equal((await records(page)).message_count,before.message_count);
  await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),question);
  await send(page,question);
  await page.locator('.ai-message').last().getByText(/Cedar-47 and seven tests/).filter({visible:true}).first().waitFor();
  await send(page,'Explain a loop in Python.');
  assert.equal(await page.locator('#conversation-id').inputValue(),'1');
  assert.equal((await records(page)).tasks.length,1);
  assert.equal((await records(page)).memories.length,1);
  assert.equal(await page.locator('.existing-chat-recovery').count(),0);
 });
 await scenario('QA05 delayed recovery shows checking then generating without warning flicker and reconciles actual saved reply',async page=>{
  await login(page,true);
  let received,release;const started=new Promise(r=>received=r),gate=new Promise(r=>release=r);
  let posts=0,checks=0;
  await page.route(base+'/',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    posts++;const response=await route.fetch();assert.equal((await response.json()).outcome,'saved');received();await gate;
    try{await route.abort();}catch(_){}
  });
  await page.route('**/conversation/1/dispatch-status?*',async route=>{
    checks++;
    if(checks===1){
      await new Promise(r=>setTimeout(r,500));
      const dispatch=new URL(route.request().url()).searchParams.get('dispatch_id');
      return route.fulfill({json:{state:'pending',user_id:'1',conversation_id:'1',dispatch_id:dispatch,committed_actions:0}});
    }
    await new Promise(r=>setTimeout(r,300));return route.continue();
  });
  await page.locator('#prompt-input').fill('QA05 exact recovery fixture');await page.locator('#send-button').click();await started;
  await page.locator('#prompt-input').fill('Independent next draft');
  await page.reload();
  await page.getByText('Checking saved response…',{exact:false}).waitFor();
  assert.equal(await page.locator('.recovery-notice').isVisible(),false);
  await page.locator('.confirmed-progress').getByText('Generating response…',{exact:false}).waitFor();
  assert.equal(await page.locator('.recovery-notice').isVisible(),false);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(()=>!window.tarvxChat.state().unknown&&document.querySelector('#prompt-input').value==='Independent next draft');
  release();
  assert.equal(posts,1);
  await page.locator('.user-message').getByText('QA05 exact recovery fixture',{exact:true}).waitFor();
  assert.equal(await page.locator('.user-message').getByText('QA05 exact recovery fixture',{exact:true}).count(),1);
  await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);
  assert.equal(await page.locator('.recovery-notice').count(),0);
  assert.ok(checks>=2);
  await page.unroute(base+'/');
  await send(page,'QA05 independent follow-up');
  await page.locator('.user-message').getByText('QA05 independent follow-up',{exact:true}).waitFor();
 });
 for(const outcome of ['failed','unknown','committed','unavailable','pending'])await scenario('QA05 exact recovery '+outcome+' keeps safe distinction',async page=>{
  await login(page,true);
  const dispatch='9f5dc718-1bf3-4820-959a-117a2ff24f8d';
  let calls=0,posts=0;
  page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')posts++;});
  await page.route('**/conversation/1/dispatch-status?*',async route=>{
    calls++;await new Promise(r=>setTimeout(r,200));
    if(outcome==='unavailable')return route.fulfill({status:503,json:{state:'unavailable'}});
    return route.fulfill({json:{state:outcome==='committed'?'pending':outcome,user_id:'1',conversation_id:'1',dispatch_id:dispatch,committed_actions:outcome==='committed'?1:0}});
  });
  await page.evaluate(dispatch=>sessionStorage.setItem('chat-draft-v1:1:1',JSON.stringify({id:'1',text:'Independent draft',submitted:'Original action',unknown:true,dispatchId:dispatch})),dispatch);
  await page.reload();
  await page.locator('.confirmed-progress').waitFor();
  assert.equal(await page.locator('.recovery-notice').isVisible(),false);
  if(outcome==='failed'){
    await page.waitForFunction(()=>!window.tarvxChat.state().unknown);
    await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);
  }else{
    await page.locator('.existing-chat-recovery').waitFor({timeout:35000});
    if(outcome==='pending')await page.getByText(/Automatic checks paused/).waitFor();
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    if(outcome==='committed')await page.getByText(/1 assistant action\(s\) confirmed committed/).waitFor();
    if(outcome==='unavailable')assert.ok(calls>=2);
    await page.locator('#prompt-form').evaluate(form=>form.requestSubmit());
  }
  assert.equal(await page.locator('#prompt-input').inputValue(),'Independent draft');
  assert.equal(posts,0);
 });
 await scenario('assistant pages fit mobile widths without horizontal overflow',async page=>{
  await login(page);await page.goto(base+'/tasks');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.goto(base+'/today');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 },{viewport:{width:320,height:720},hasTouch:true,isMobile:true});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
