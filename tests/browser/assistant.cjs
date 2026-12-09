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
  await page.locator('.ai-message').last().getByText(/requires your approval/).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  const dialog=page.locator('.assistant-review-dialog');
  await dialog.waitFor();
  await dialog.getByText(/Deadline: 2026-12-31/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await records(page)).tasks.length,0);
  await page.getByRole('button',{name:'Review actions',exact:true}).last().click();
  await dialog.getByRole('button',{name:'Approve',exact:true}).click();
  await dialog.getByText('Applied',{exact:true}).first().waitFor();
  await page.reload();
  await page.getByRole('button',{name:'View activity',exact:true}).last().waitFor();
  assert.equal(await dialog.isVisible(),false);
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
  await page.locator('.ai-message').last().getByText(/requires your approval/).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  await page.goto(base+'/tasks');
  await page.getByRole('button',{name:'Reject',exact:true}).click();
  await page.getByText('Assistant review: rejected.',{exact:true}).waitFor();
  assert.equal((await records(page)).tasks.length,0);
  await optIn(page,'all');await page.goto(base+'/?conversation_id=1');
  await send(page,request);
  await page.locator('.ai-message').last().getByText(/Task created: Pick up vegetables/).waitFor();
  assert.match((await records(page)).tasks[0].due_date,/^\d{4}-\d{2}-\d{2}$/);
  await send(page,'Can you show me all the tasks?');
  await page.locator('.ai-message').last().getByText('Pick up vegetables',{exact:true}).waitFor();
  assert.equal((await records(page)).generation_calls,0);
 });
 await scenario('allow all exact action, native proposal requires review and native task read returns real rows',async page=>{
  await login(page,true);await optIn(page,'all');
  await page.goto(base+'/?conversation_id=1');
  await send(page,'Create task named Exact task');
  await page.locator('.ai-message').last().getByText(/Task created: Exact task/).waitFor();
  assert.equal((await records(page)).tasks.length,1);
  await send(page,'Add a task about Native proposal with high priority');
  await page.locator('.ai-message').last().getByText(/requires your approval/).waitFor();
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
 await scenario('assistant pages fit mobile widths without horizontal overflow',async page=>{
  await login(page);await page.goto(base+'/tasks');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.goto(base+'/today');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 },{viewport:{width:320,height:720},hasTouch:true,isMobile:true});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
