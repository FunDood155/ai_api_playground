/* Synthetic workspace RPC/storage and providers; no live service calls. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,send,base})=>{
 async function control(page,mode){return page.evaluate(async mode=>(await fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode})})).json(),mode);}
 async function open(page){await login(page);await control(page,'reset');await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');}
 async function launch(page,view){if(view==='projects'){const id=await page.locator('[data-sidebar-project]').first().getAttribute('data-sidebar-project');return require('./project_test_helpers.cjs')(page).details(id);}if(page.viewportSize().width<=700&&!await page.evaluate(()=>document.body.classList.contains('sidebar-open')))await page.locator('#sidebar-toggle').click();await menuLaunch(page);if(view!=='projects')await page.locator('[data-workspace-view="'+view+'"]').click();}
 async function menuLaunch(page){if(page.viewportSize().width<=700&&!await page.evaluate(()=>document.body.classList.contains('sidebar-open')))await page.locator('#sidebar-toggle').click();if(await page.locator('#account-menu').isHidden())await page.locator('#account-trigger').click();await page.locator('.workspace-launch').click();}
 async function commonActions(page,name='notes.md'){await page.getByRole('button',{name:'Actions for '+name,exact:true}).click();}
 async function workspaceFromTools(page){
  if(await page.locator('#tools-sidebar').isVisible())await page.locator('#tools-close').click();
  await menuLaunch(page);
 }
 async function createProject(page){const h=require('./project_test_helpers.cjs')(page);const id=await h.create();await h.details(id);return id;}
 async function moveCurrent(page,id){if(await page.locator('#workspace-dialog').isVisible())await page.locator('#workspace-close').click();const h=require('./project_test_helpers.cjs')(page);await h.move('1',id);await h.details(id);}

 async function upload(page,name='notes.md',text='PRIVATE FILE ✓'){
  await page.locator('[data-workspace-view="files"]').click();await page.locator('#workspace-common-upload-add').click();await page.locator('#workspace-common-upload').setInputFiles({name,mimeType:'text/markdown',buffer:Buffer.from(text)});await page.locator('#workspace-common-upload-save').click();await page.locator('.workspace-item').filter({hasText:name}).waitFor();
 }
 await scenario('Common Dropbox opens the native picker and validates before confirmation',async page=>{
  await open(page);await launch(page,'files');
  const add=page.locator('#workspace-common-upload-add'),editor=page.locator('#workspace-common-upload-editor');
  const save=editor.getByRole('button',{name:'Upload',exact:true}),replace=editor.getByRole('button',{name:'Replace'});
  let requests=0;
  page.on('request',request=>{if(request.url()===base+'/workspace/upload-url')requests++;});
  async function pick(button,file){
   const pending=page.waitForEvent('filechooser');
   await button.click();
   const chooser=await pending;
   assert.equal(await chooser.element().getAttribute('id'),'workspace-common-upload');
   await chooser.setFiles(file??[]);
  }
  await pick(add);
  assert.equal(await editor.isHidden(),true);
  await pick(add,{name:'notes.TXT',mimeType:'text/plain',buffer:Buffer.from('hello')});
  assert.equal(await editor.isVisible(),true);
  assert.equal(await editor.locator('#workspace-common-upload-name').textContent(),'notes.TXT');
  assert.equal(await editor.locator('#workspace-common-upload-size').textContent(),'5 B');
  await pick(replace);
  assert.equal(await editor.locator('#workspace-common-upload-name').textContent(),'notes.TXT');
  assert.equal(await save.isEnabled(),true);
  const input=page.locator('#workspace-common-upload');
  for(const ext of ['txt','md','markdown','csv','json','py','js','java','pdf','docx']){
   await input.setInputFiles({name:'document.'+ext,mimeType:'application/octet-stream',buffer:Buffer.from('Selection only')});
   assert.equal(await save.isEnabled(),true,ext);
  }
  for(const [name,size,message] of [['bad.exe',2,/Unsupported file type/],['empty.md',0,/This file is empty/],['large.pdf',5*1024*1024+1,/up to 5 MiB/]]){
   await input.setInputFiles({name,mimeType:'application/octet-stream',buffer:Buffer.alloc(size)});
   assert.equal(await save.isDisabled(),true);
   assert.match(await editor.locator('#workspace-common-upload-status').textContent(),message);
  }
  await editor.getByRole('button',{name:'Cancel'}).click();
  assert.equal(await editor.isHidden(),true);
  assert.equal(await add.evaluate(node=>node===document.activeElement),true);
  assert.equal(requests,0);
 },{viewport:{width:390,height:824},hasTouch:true,isMobile:true});
 await scenario('Confirmed Common upload prevents duplicates and retains the file after a quota error',async page=>{
  await open(page);await launch(page,'files');
  const editor=page.locator('#workspace-common-upload-editor'),save=editor.getByRole('button',{name:'Upload',exact:true});
  await page.locator('#workspace-common-upload').setInputFiles({name:'pending.md',mimeType:'text/markdown',buffer:Buffer.from('PRIVATE FILE')});
  let writes=0,entered,release;
  const started=new Promise(resolve=>{entered=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  const intercept=async route=>{
   writes++;entered();await hold;
   await route.fulfill({status:413,json:{error:'The account storage limit is 50 MiB.'}});
  };
  await page.route(base+'/workspace/upload-url',intercept);
  assert.equal(writes,0);await save.click();
  try{
   await started;
   assert.equal(await save.isDisabled(),true);
   assert.equal(await editor.getByRole('button',{name:'Replace'}).isDisabled(),true);
   await save.evaluate(button=>button.click());
   assert.equal(writes,1);
  }finally{release();}
  await editor.getByText('The account storage limit is 50 MiB.',{exact:true}).waitFor();
  assert.equal(await save.isEnabled(),true);
  await page.unroute(base+'/workspace/upload-url',intercept);
  await save.click();
  await editor.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Actions for pending.md'}).waitFor();
 });
 await scenario('Memory header, feedback and source metadata stay useful at every width',async page=>{
  await open(page);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const holdMemories=async route=>{
   if(route.request().postDataJSON()?.action==='memories')await gate;
   await route.continue();
  };
  await page.route(base+'/workspace/action',holdMemories);
  await menuLaunch(page);
  const status=page.locator('#workspace-status');
  const drawer=page.locator('#workspace-dialog');
  try{assert.equal(await status.innerText(),'Loading workspace…');}
  finally{release();}
  await page.waitForFunction(()=>!document.querySelector('#workspace-status').textContent);
  await page.unroute(base+'/workspace/action',holdMemories);
  assert.equal(await drawer.getByRole('heading',{name:'Memory',exact:true}).count(),1);
  assert.equal(await drawer.getByText('YOUR MEMORY',{exact:true}).isVisible(),false);
  assert.equal(await drawer.getByText('Used automatically in this chat only.',{exact:true}).isVisible(),true);
  assert.equal(await status.isVisible(),false);

  await page.locator('#workspace-chat-memory-add').click();
  assert.equal(await page.locator('#workspace-memory-save').isDisabled(),true);
  assert.equal(await drawer.getByText('4,000 characters max',{exact:true}).isVisible(),true);
  await page.locator('#workspace-memory-title').fill('Manual note');
  assert.equal(await page.locator('#workspace-memory-save').isDisabled(),true);
  await page.locator('#workspace-memory-content').fill('   ');
  assert.equal(await page.locator('#workspace-memory-save').isDisabled(),true);
  await page.locator('#workspace-memory-content').fill('Keep this in the current chat.');
  await page.locator('#workspace-memory-save').click();
  const manual=page.locator('#workspace-memory-list .workspace-item').filter({hasText:'Manual note'});
  await manual.waitFor();
  assert.equal(await manual.locator('small').count(),0);
  assert.match(await status.innerText(),/Memory saved/);
  await page.locator('#workspace-close').click();
  const saveResponse=page.getByRole('button',{name:'Save response to…',exact:true}).first();
  await saveResponse.focus();
  await page.keyboard.press('Enter');
  await page.locator('#workspace-response-name').fill('Saved reply');
  await page.locator('#workspace-response-destination').selectOption('chat_memory');
  await page.locator('#workspace-response-save').click();
  await page.waitForFunction(()=>document.querySelector('#workspace-response-status').textContent==='Saved.');
  await page.locator('#workspace-response-close').click();
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');
  await menuLaunch(page);
  const saved=page.locator('#workspace-memory-list .workspace-item').filter({hasText:'Saved reply'});
  await saved.locator('small').waitFor();
  assert.match(await saved.locator('small').innerText(),/^Source: .*"message_id"/);
  assert.equal(await manual.locator('small').count(),0);

  for(const width of [1366,390,320]){
   await page.setViewportSize({width,height:800});
   await page.waitForFunction(()=>document.querySelector('#workspace-dialog').getBoundingClientRect().right<=innerWidth+1);
   assert(await drawer.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
   const refresh=drawer.getByRole('button',{name:'Refresh workspace state',exact:true});
   assert.equal(await refresh.isEnabled(),true);
   const boxes=await Promise.all([refresh,drawer.getByRole('button',{name:'Tools',exact:true}),drawer.getByRole('button',{name:'Close memory panel',exact:true})].map(button=>button.boundingBox()));
   assert(boxes.every(box=>box&&box.x>=0&&box.x+box.width<=width+1));
   assert(boxes[0].x+boxes[0].width<=boxes[1].x && boxes[1].x+boxes[1].width<=boxes[2].x);
   if(process.env.WORKSPACE_SCREENSHOT_DIR)await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/chat-memory-'+width+'.png'});
  }
  await manual.getByRole('button',{name:'Edit',exact:true}).click();
  await page.locator('#workspace-memory-content').fill('Updated chat note.');
  await page.locator('#workspace-memory-save').click();
  await manual.getByText('Updated chat note.',{exact:true}).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await manual.getByRole('button',{name:'Delete',exact:true}).click();
  await manual.waitFor({state:'detached'});
  await status.filter({hasText:'Memory deleted'}).waitFor();
 });
 await scenario('default disabled readiness is honest and ordinary chat remains usable',async page=>{await open(page);await control(page,'off');await page.reload();await page.waitForFunction(()=>document.querySelector('.workspace-launch').textContent.includes('inactive'));await menuLaunch(page);assert.equal(await page.locator('#workspace-active').isHidden(),true);await page.locator('#workspace-close').click();await send(page,'Ordinary send');assert.equal(await page.locator('.ai-message').count(),2);});
 await scenario('create rename project and move chat while deletion remains separately inactive',async page=>{
  await open(page);const h=require('./project_test_helpers.cjs')(page);const id=await h.create();await h.move('1',id);await h.action(id,'Delete Project');await page.waitForFunction(()=>document.querySelector('#project-delete-status').textContent.includes('not activated'));assert.equal(await page.locator('#project-delete-submit').isDisabled(),true);assert.equal(await page.locator('#project-delete-chats').isChecked(),false);await page.locator('#project-delete-cancel').click();await h.action(id,'Rename project');await page.locator('#project-org-name').fill('Renamed project');await page.locator('#project-org-submit').click();await page.locator('#project-org-dialog').waitFor({state:'hidden'});await h.details(id);assert.equal(await page.locator('#workspace-title').innerText(),'Renamed project');
 });
 await scenario('inspect edit/delete scoped memory and inject only authorized context',async page=>{
  await open(page);const projectId=await createProject(page);await moveCurrent(page,projectId);
  await page.locator('#workspace-project-memory-add').click();await page.locator('#workspace-memory-title').fill('Preference');await page.locator('#workspace-memory-content').fill('Use concise examples');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-project-memory-list').getByText('Use concise examples',{exact:true}).waitFor();
  await page.locator('#workspace-project-memory-list').getByRole('button',{name:'Edit',exact:true}).click();await page.locator('#workspace-memory-content').fill('Use short examples');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-project-memory-list').getByText('Use short examples',{exact:true}).waitFor();
  await page.locator('#workspace-close').click();await send(page,'Memory question');assert((await control(page)).history.includes('Use short examples'));
 });
 await scenario('private upload preview/download and no default AI access',async page=>{
  await open(page);await launch(page,'files');await upload(page);await commonActions(page);await page.locator('#workspace-file-list').getByRole('button',{name:'Preview',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-file-preview').textContent.includes('PRIVATE FILE'));
  const href=await page.locator('.workspace-download').getAttribute('href');const r=await page.request.get(base+href);assert.equal(await r.text(),'PRIVATE FILE ✓');assert(r.headers()['content-disposition'].includes('attachment'));
  await page.locator('#workspace-close').click();await send(page,'No grant');assert(!(await control(page)).history.includes('PRIVATE FILE'));
 });
 await scenario('empty composer stages a Dropbox file and blocks manual Send until fresh consent',async page=>{
  await open(page);await launch(page,'files');
  const filename='long-dropbox-attachment-'+('reference-'.repeat(7))+'.md';
  await upload(page,filename,'ONE SEND FILE');
  let grants=0,sends=0;
  page.on('request',request=>{
   if(request.method()!=='POST')return;
   if(request.url()===base+'/workspace/grant')grants++;
   if(request.url()===base+'/')sends++;
  });
  await commonActions(page,filename);await page.getByRole('button',{name:'Use once with AI…'}).click();
  const chip=page.locator('#workspace-attachment'), input=page.locator('#prompt-input'),sendButton=page.locator('#send-button');
  const review=chip.getByRole('button',{name:'Review access',exact:true});
  assert.equal(await page.locator('#workspace-dialog').isHidden(),true);
  assert.equal(await page.locator('#workspace-consent-dialog').isVisible(),false);
  assert.match(await chip.innerText(),/Consent needed/);
  assert.equal(await chip.locator('strong').getAttribute('title'),filename);
  assert.equal(await review.isVisible(),false);
  assert.equal(await sendButton.isDisabled(),true);assert.equal(grants,0);
  await input.fill('Initial message');
  await input.press('Enter');
  await page.locator('#prompt-form').evaluate(form=>form.requestSubmit());
  assert.equal(await sendButton.isDisabled(),true);assert.equal(sends,0);
  await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
  for(const width of [1366,390,320]){
   await page.setViewportSize({width,height:800});
   if(width<700)await page.waitForFunction(()=>document.querySelector('#conversation-sidebar').getBoundingClientRect().right<=1);
   assert(await chip.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth));
   const geometry=await chip.evaluate(node=>{
    const textarea=document.getElementById('prompt-input'),mic=document.getElementById('voice-start');
    const c=node.getBoundingClientRect(),t=textarea.getBoundingClientRect(),v=mic.getBoundingClientRect(),p=node.parentElement.getBoundingClientRect();
    return {inside:node.parentElement.matches('.prompt-composer')&&node.nextElementSibling===textarea&&c.top>=p.top&&c.bottom<=p.bottom&&c.left>=p.left&&c.right<=p.right,
     above:c.bottom<=t.top,voiceAtTextarea:v.top>=t.top&&v.bottom<=t.bottom};
   });
   assert.deepEqual(geometry,{inside:true,above:true,voiceAtTextarea:true});
   if(process.env.WORKSPACE_SCREENSHOT_DIR)await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/attachment-pending-'+width+'.png'});
  }
  for(const theme of ['dark','light','espresso','aqua','forest','plum','tarvx']){
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   assert(await chip.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  }
  await review.click();await page.locator('#workspace-consent-close').click();
  assert.match(await chip.innerText(),/Consent needed/);assert.equal(grants,0);
  await review.click();await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();
  await chip.getByText('Ready for one send',{exact:true}).waitFor();
  assert.equal(await sendButton.isEnabled(),true);assert.equal(grants,1);assert.equal(sends,0);
  for(const width of [320,390,1366]){
   await page.setViewportSize({width,height:800});
   if(process.env.WORKSPACE_SCREENSHOT_DIR)await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/attachment-ready-'+width+'.png'});
  }
  await input.fill('Updated message');
  assert.match(await chip.innerText(),/Consent needed/);assert.equal(await sendButton.isDisabled(),true);
  await review.click();await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();
  await chip.getByText('Ready for one send',{exact:true}).waitFor();
  assert.equal(grants,2);assert.equal(sends,0);
  for(const source of ['quick','auto']){
   const result=await page.evaluate(source=>window.tarvxChat.submit('External message',source),source);
   assert.equal(result.outcome,'saved');
   assert(!(await control(page)).history.includes('ONE SEND FILE'));
   assert.match(await chip.innerText(),/Ready for one send/);
  }
  assert.equal(await input.inputValue(),'Updated message');
  await sendButton.click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);
  assert.equal(sends,3);assert.equal(await chip.isHidden(),true);assert((await control(page)).history.includes('ONE SEND FILE'));
  await send(page,'Later turn');assert(!(await control(page)).history.includes('ONE SEND FILE'));
 });
 await scenario('compact Dropbox consent toggles Attach and recovers from a definite rejection',async page=>{
  await open(page);await launch(page,'files');await upload(page);
  await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();
  const input=page.locator('#prompt-input'),modal=page.getByRole('dialog',{name:'One-time file access'});
  await input.fill('Use these notes');
  const review=page.getByRole('button',{name:'Review access'}),check=modal.getByRole('checkbox');
  const attach=modal.getByRole('button',{name:'Attach file',exact:true});
  await review.click();
  assert.equal(await check.isChecked(),false);assert.equal(await attach.isDisabled(),true);
  assert.equal(await modal.locator('#workspace-consent-filename').innerText(),'notes.md');
  assert.deepEqual(await modal.locator('#workspace-recipient-order li').allTextContents(),['Gemini 3.6 Flash']);
  assert.match(await modal.locator('.workspace-consent-privacy').innerText(),/OpenRouter.*upstream data-use policies/);
  const details=modal.locator('#workspace-consent-details');
  assert.equal(await details.evaluate(node=>node.open),false);
  await details.locator('summary').press('Enter');
  assert.equal(await details.evaluate(node=>node.open),true);
  await details.locator('summary').press('Enter');
  await check.check();assert.equal(await attach.isEnabled(),true);
  await check.uncheck();assert.equal(await attach.isDisabled(),true);
  await modal.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement.id==='prompt-input');
  await review.click();assert.equal(await check.isChecked(),false);
  await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement.id==='prompt-input');
  assert.match(await page.locator('#workspace-attachment').innerText(),/Consent needed/);
  await review.click();
  await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
  for(const width of [1366,390,320]){
   await page.setViewportSize({width,height:800});
   assert(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth));
   if(process.env.WORKSPACE_SCREENSHOT_DIR)await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/file-consent-'+width+'.png'});
  }
  let posts=0,release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route(base+'/workspace/grant',async route=>{
   if(++posts!==1)return route.continue();
   await held;
   return route.fulfill({status:400,json:{error:'Review the file access and try again.'}});
  });
  await check.check();await attach.click();
  try{
   await modal.getByText('Requesting file access…',{exact:true}).waitFor();
   assert.equal(await attach.isDisabled(),true);assert.equal(await check.isDisabled(),true);
   await attach.evaluate(button=>button.click());
  }finally{release();}
  await modal.getByText('Review the file access and try again.',{exact:true}).waitFor();
  assert.equal(posts,1);assert.equal(await attach.isEnabled(),true);
  await check.uncheck();assert.equal(await modal.locator('#workspace-consent-status').innerText(),'');
  assert.equal(await attach.isDisabled(),true);
  await check.check();await attach.click();
  await modal.waitFor({state:'hidden'});
  assert.equal(posts,2);
  await page.locator('#workspace-attachment').getByText('Ready for one send',{exact:true}).waitFor();
 });
 await scenario('uncertain Dropbox consent stays blocked until recovery and never retries automatically',async page=>{
  await open(page);await launch(page,'files');await upload(page);
  await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();
  await page.locator('#prompt-input').fill('Draft preserved');
  const review=page.getByRole('button',{name:'Review access',exact:true});
  let posts=0;
  await page.route(base+'/workspace/grant',route=>{posts++;return route.fulfill({status:503,json:{error:'Grant outcome uncertain.'}});});
  await review.click();await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();
  await page.waitForFunction(()=>document.querySelector('#workspace-consent-status').textContent.includes('uncertain'));
  assert.equal(await page.locator('#workspace-consent-save').isDisabled(),true);
  await page.locator('#workspace-consent-close').click();
  await review.click();
  assert.match(await page.locator('#workspace-attachment').innerText(),/Refresh workspace state/);
  assert.equal(posts,1);assert.equal(await page.locator('#send-button').isDisabled(),true);
  await page.locator('#sidebar-project-refresh').click();
  await page.locator('#sidebar-project-recovery').waitFor({state:'hidden'});
  assert.equal(posts,1);
  await page.locator('#workspace-attachment').getByRole('button',{name:'Remove',exact:true}).click();
  assert.equal(await page.locator('#workspace-attachment').isHidden(),true);
  assert.equal(await page.locator('#prompt-input').inputValue(),'Draft preserved');
  assert.equal(await page.locator('#send-button').isEnabled(),true);
 });
 await scenario('expired Dropbox consent returns to pending without sending',async page=>{
  await open(page);await launch(page,'files');await upload(page);
  await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();
  const input=page.locator('#prompt-input'),chip=page.locator('#workspace-attachment');
  await input.fill('Keep the expired file selected');
  await page.route(base+'/workspace/grant',async route=>{
   const response=await route.fetch();
   await route.fulfill({response,json:{...(await response.json()),expires_in:2}});
  });
  await chip.getByRole('button',{name:'Review access',exact:true}).click();
  await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();
  await chip.getByText('Ready for one send',{exact:true}).waitFor();
  await chip.getByText('File access expired. Review it again before sending.',{exact:true}).waitFor();
  assert.match(await chip.innerText(),/notes.md[\s\S]*Consent needed/);
  assert.equal(await page.locator('#send-button').isDisabled(),true);
  await input.press('Enter');
  assert.equal(await page.locator('.user-message').count(),1);
 });
 await scenario('explicit recipient consent grants exactly one manual send and never later history',async page=>{
  await open(page);await launch(page,'files');await upload(page);await page.locator('#workspace-close').click();await page.locator('#prompt-input').fill('Use this once');await menuLaunch(page);await page.locator('[data-workspace-view="files"]').click();await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();
  assert.match(await page.locator('#workspace-recipient-order').innerText(),/Gemini 3.6 Flash/);await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();await page.waitForFunction(()=>!document.querySelector('#workspace-consent-dialog').open);assert.match(await page.locator('#workspace-attachment').innerText(),/Ready for one send/);
  await page.locator('#send-button').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);assert((await control(page)).history.includes('PRIVATE FILE'));
  await send(page,'Later turn');assert(!(await control(page)).history.includes('PRIVATE FILE'));assert.equal(await page.locator('#workspace-attachment').innerText(),'');
 });
 await scenario('Automatic one-send file consent follows the exact route and a direct switch revokes it',async page=>{
  await open(page);await page.evaluate(()=>revealOpenFallbackPanel());await page.getByRole('radio',{name:'Automatic',exact:true}).check();await page.getByRole('radio',{name:'6 total',exact:true}).check();await page.locator('#tools-close').click();await page.locator('#tools-window').waitFor({state:'hidden'});
  const saved=await page.evaluate(async()=>(await fetch('/models/settings')).json());
  assert.deepEqual(saved.order,['gemini-3.6-flash','groq:openai/gpt-oss-20b','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b']);
  await page.keyboard.press('Alt+r');
  assert.equal(await page.locator('#fallback-preview-count').innerText(),'4 model recipients');
  await page.locator('#tools-close').click();await launch(page,'files');await upload(page);await page.locator('#workspace-close').click();
  await page.locator('#prompt-input').fill('One approved file request');await menuLaunch(page);await page.locator('[data-workspace-view="files"]').click();await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();
  const preview=await page.locator('#workspace-recipient-order').innerText();assert(preview.indexOf('Gemini')<preview.indexOf('20B'));assert(preview.indexOf('20B')<preview.indexOf('120B'));assert(preview.indexOf('120B')<preview.indexOf('Qwen'));
  const request=page.waitForRequest(r=>r.url()===base+'/workspace/grant'&&r.method()==='POST');
  await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();assert.deepEqual((await request).postDataJSON().order,saved.order);
  await page.waitForFunction(()=>!document.querySelector('#workspace-consent-dialog').open);assert.match(await page.locator('#workspace-attachment').innerText(),/Ready for one send/);
  await page.locator('#model-selector').selectOption('gemini-3.8-flash');await page.waitForFunction(()=>!modelSaving&&chatPageConfig.globalRouting.primary==='gemini-3.8-flash');
  await page.waitForFunction(()=>document.querySelector('#workspace-attachment').textContent.includes('Consent needed'));
  assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
  assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(await page.locator('#prompt-input').inputValue(),'One approved file request');
  assert(!(await control(page)).history.includes('PRIVATE FILE'));
 });
 await scenario('direct selected response snapshot saves without manual export/reupload',async page=>{
  await open(page);const save=page.getByRole('button',{name:'Save response to…',exact:true}).first();assert.equal((await save.innerText()).trim(),'');assert.equal(await save.getAttribute('title'),'Save response to…');await save.focus();await page.keyboard.press('Enter');await page.locator('#workspace-response-destination').selectOption('common_dropbox');const exact=await page.locator('#workspace-response-content').inputValue();await page.locator('#workspace-response-save').click();await page.waitForFunction(()=>document.querySelector('#workspace-response-status').textContent==='Saved.');const state=await control(page);assert.equal(state.files.length,1);assert.equal(state.memories.length,0);
  const file=await page.request.get(base+'/workspace/file/'+state.files[0].id);assert.equal(await file.text(),exact);
 });
 await scenario('existing export preview saves its selected format to Common Dropbox',async page=>{
  await open(page);await page.locator('#tools-toggle').click();await page.locator('#tools-tab-export-menu').click();await page.locator('#preview-full-export').click();await page.waitForFunction(()=>!document.querySelector('#export-preview-download').disabled);await page.getByRole('button',{name:'Save to Common Dropbox',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#export-preview-status').textContent==='Saved to Dropbox.');const state=await control(page);assert.equal(state.files.length,1);assert(state.files[0].name.endsWith('.pdf'));
 });
 await scenario('project workspace manages memory and Dropbox without changing destinations or membership implicitly',async page=>{
  await open(page);const pid=await createProject(page);
  assert.equal((await control(page)).members?.['1'],undefined);
  assert.equal(await page.locator('#workspace-project-label').isVisible(),true);
  assert.equal(await page.locator('#workspace-title').innerText(),await page.locator('[data-sidebar-project="'+pid+'"] .sidebar-project-name').innerText());
  assert.equal(await page.getByText("Automatically used in this project's chats.",{exact:true}).isVisible(),true);
  await page.locator('#workspace-project-memory-add').click();await page.locator('#workspace-memory-title').fill('Project note');await page.locator('#workspace-memory-content').fill('PROJECT ONLY');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-project-memory-list').getByText('PROJECT ONLY',{exact:true}).waitFor();
  await page.locator('#workspace-project-upload-add').click();await page.locator('#workspace-upload').setInputFiles({name:'project.md',mimeType:'text/markdown',buffer:Buffer.from('PROJECT FILE')});await page.locator('#workspace-upload-save').click();await page.locator('#workspace-project-file-list').getByText('project.md',{exact:true}).waitFor();
  await page.locator('#workspace-project-file-list').getByRole('button',{name:'Preview',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-file-preview').textContent==='PROJECT FILE');
  page.once('dialog',d=>d.accept('renamed.md'));await page.locator('#workspace-project-file-list').getByRole('button',{name:'Rename',exact:true}).click();await page.locator('#workspace-project-file-list').getByText('renamed.md',{exact:true}).waitFor();
  if(process.env.WORKSPACE_SCREENSHOT_DIR)await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/project-workspace.png'});await page.locator('#workspace-close').click();await launch(page,'files');assert.equal(await page.locator('#workspace-file-list .workspace-item').count(),0);
  await page.locator('[data-workspace-view="memory"]').click();assert.equal(await page.locator('#workspace-memory-list').getByText('PROJECT ONLY',{exact:true}).count(),0);
  await page.locator('#workspace-close').click();await require('./project_test_helpers.cjs')(page).details(pid);assert.equal(await page.locator('#workspace-dialog').getAttribute('data-project-id'),pid);
  page.once('dialog',d=>d.accept());await page.locator('#workspace-project-file-list').getByRole('button',{name:'Delete',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('#workspace-project-file-list .workspace-item').length===0);
  page.once('dialog',d=>d.accept());await page.locator('#workspace-project-memory-list').getByRole('button',{name:'Delete',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('#workspace-project-memory-list .workspace-item').length===0);
  await page.locator('#workspace-close').click();const h=require('./project_test_helpers.cjs')(page);await h.move('1',pid);await h.conversation('1','Remove from Project');await page.getByRole('dialog',{name:'Remove from Project?',exact:true}).getByRole('button',{name:'Remove from Project',exact:true}).click();await page.locator('#sidebar-recent-content [data-conversation-id="1"]').waitFor({state:'attached'});
 });
 await scenario('Tools keeps staged fields when navigating and transfers to Workspace after close',async page=>{
  await open(page);await page.locator('#tools-toggle').click();
  assert.equal(await page.getByRole('tab').count(),5);
  assert.equal(await page.getByRole('tabpanel',{name:'Models & Fallback'}).isVisible(),true);
  await page.getByRole('tab',{name:'Auto Repeat'}).click();
  await page.locator('#auto-repeat-prompt').fill('Preserved form');
  await page.getByRole('tab',{name:'Quick Prompts'}).click();
  assert.equal(await page.locator('#auto-repeat-prompt').inputValue(),'Preserved form');
  assert.equal(await page.getByRole('tabpanel').count(),1);
  await page.locator('#tools-close').click();
  await page.locator('#tools-close-review').getByRole('button',{name:'Discard changes',exact:true}).click();
  await page.locator('#tools-sidebar').waitFor({state:'hidden'});
  await menuLaunch(page);await page.locator('#workspace-dialog').waitFor();
  await page.locator('#workspace-tools').click();
  assert.equal(await page.locator('#workspace-dialog').isHidden(),true);
  assert.equal(await page.locator('#tools-sidebar').isVisible(),true);
 });
 await scenario('new chat keeps Projects/Common usable and exposes honest Chat Memory/Export empty states',async page=>{
  await open(page);await page.goto(base+'/');await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');await launch(page,'memory');assert.equal(await page.locator('#workspace-chat-memory-add').isDisabled(),true);assert.match(await page.locator('#workspace-memory-list').innerText(),/saved conversation/);
  await page.locator('[data-workspace-view="files"]').click();assert.equal(await page.locator('#workspace-common-upload-add').isEnabled(),true);await page.locator('#workspace-tools').click();await page.keyboard.press('Alt+x');assert.equal(await page.locator('#tools-export-empty').isVisible(),true);assert.equal(await page.locator('#export-menu .export-options').isHidden(),true);
  await page.keyboard.press('Alt+/');assert.equal(await page.locator('#keyboard-shortcuts-guide').evaluate(e=>e.open),true);
 });
 await scenario('desktop workspace is nonmodal and chat sends still work',async page=>{
  await open(page);await launch(page,'memory');assert.equal(await page.locator('#workspace-dialog').getAttribute('role'),'complementary');await send(page,'Workspace stays open');assert.equal(await page.locator('#workspace-dialog').isVisible(),true);await page.locator('#account-trigger').click();await page.locator('#help-about-launcher').click();await page.locator('#help-about-dialog').waitFor();assert.equal(await page.locator('#workspace-dialog').isHidden(),true);
 });
 await scenario('running Auto Repeat survives panel switches and Stop stays accessible',async page=>{
  await open(page);await page.evaluate(async()=>fetch('/conversation/1/tools',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({quick_prompts:[],auto_repeat:{prompt:'Next',count:3,retry_once:false}})}));await page.reload();await page.waitForFunction(()=>document.querySelector('#tools-settings-status').textContent!=='Loading settings…');
  let pending=[],count=0;await page.route(base+'/',async route=>{if(route.request().method()!=='POST')return route.continue();count++;await new Promise(resolve=>pending.push(async()=>{await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({outcome:'saved',conversation_id:1,user_message_id:String(900+count),ai_message:'Saved synthetic reply'})});resolve();}));});
  await page.locator('#tools-toggle').click();await page.locator('#tools-tab-tools-auto-section').click();await page.locator('#auto-repeat-start').click();await page.waitForFunction(()=>window.tarvxAutomationActive);for(let i=0;!pending.length&&i<200;i++)await page.waitForTimeout(20);assert(pending.length,'Expected the next automatic send');
  await page.getByRole('tab',{name:'Quick Prompts'}).click();assert.equal(await page.locator('#tools-stop-header').isVisible(),true);assert.match(await page.locator('#tools-header-run').innerText(),/Running/);
  await workspaceFromTools(page);assert.equal(await page.locator('#tools-sidebar').isHidden(),true);assert.equal(await page.locator('#workspace-run-slot #tools-stop-outside').isVisible(),true);assert.equal(await page.evaluate(()=>window.tarvxAutomationActive),true);
  await pending.shift()();for(let i=0;!pending.length&&i<200;i++)await page.waitForTimeout(20);assert(pending.length,'Expected the next automatic send');assert.equal(count,2);await page.locator('#workspace-run-slot #tools-stop-outside').click();await pending.shift()();await page.waitForFunction(()=>!window.tarvxAutomationActive);assert.equal(count,2);
 });
 await scenario('project Start chat retains project scope and Chat Memory remains local',async page=>{
  await open(page);const selected=await createProject(page);await page.locator('#workspace-close').click();await require('./project_test_helpers.cjs')(page).action(selected,'New conversation');await page.waitForURL(url=>url.searchParams.has('conversation_id')&&url.searchParams.get('conversation_id')!=='1');await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');await launch(page,'projects');await page.locator('#workspace-close').click();await require('./project_test_helpers.cjs')(page).details(selected);assert.equal(await page.locator('#workspace-dialog').getAttribute('data-project-id'),selected);assert.equal(await page.locator('#workspace-title').innerText(),'Scoped project');
  await page.locator('#workspace-close').click();await launch(page,'memory');await page.locator('#workspace-chat-memory-add').click();await page.locator('#workspace-memory-title').fill('Local note');await page.locator('#workspace-memory-content').fill('CHAT ONLY');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-memory-list').getByText('CHAT ONLY',{exact:true}).waitFor();await page.locator('#workspace-close').click();await require('./project_test_helpers.cjs')(page).details(selected);assert.equal(await page.locator('#workspace-project-memory-list').getByText('CHAT ONLY',{exact:true}).count(),0);
 });
 await scenario('first saved reply refreshes the open Chat Memory scope without reopening the drawer',async page=>{
  await open(page);await page.goto(base+'/');await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');await launch(page,'memory');assert.equal(await page.locator('#workspace-chat-memory-add').isDisabled(),true);await send(page,'First saved question');await page.waitForFunction(()=>!document.querySelector('#workspace-chat-memory-add').disabled);assert.equal(await page.locator('#workspace-dialog').isVisible(),true);await page.waitForFunction(()=>document.querySelector('#workspace-memory-list').textContent.includes('No memories yet'));assert.match(await page.locator('#workspace-memory-list').innerText(),/No memories yet/);
 });
 await scenario('uncertain upload stays guarded across destination changes until explicit refresh',async page=>{
  await open(page);await launch(page,'files');await page.locator('#workspace-common-upload-add').click();await page.locator('#workspace-common-upload').setInputFiles({name:'uncertain.md',mimeType:'text/markdown',buffer:Buffer.from('PRIVATE FILE')});let writes=0,aborts=0;
  page.on('request',request=>{if(request.url()===base+'/workspace/upload-abort')aborts++;});
  await page.route(base+'/workspace/upload-complete',route=>{writes++;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Upload outcome is uncertain. Inspect existing items.'})});});
  await page.locator('#workspace-common-upload-save').click();await page.waitForFunction(()=>document.querySelector('#workspace-status').textContent.includes('uncertain'));assert.equal(await page.locator('#workspace-common-upload-save').isDisabled(),true);await page.locator('[data-workspace-view="memory"]').click();assert.equal(writes,1);assert.match(await page.locator('#workspace-status').innerText(),/Refresh workspace state/);await page.locator('#workspace-reload').click();await page.waitForFunction(()=>document.querySelector('#workspace-status').textContent.startsWith('Refreshed'));assert.equal(writes,1);assert.equal(aborts,0);
 });
 await scenario('mobile project memory, files and explicit membership stay inside Projects',async page=>{
  await open(page);await createProject(page);await page.locator('#workspace-project-memory-add').click();await page.locator('#workspace-memory-title').fill('Mobile note');await page.locator('#workspace-memory-content').fill('MOBILE PROJECT');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-project-memory-list').getByText('MOBILE PROJECT',{exact:true}).waitFor();
  await page.locator('#workspace-project-upload-add').click();await page.locator('#workspace-upload').setInputFiles({name:'mobile.md',mimeType:'text/markdown',buffer:Buffer.from('MOBILE FILE')});await page.locator('#workspace-upload-save').click();await page.locator('#workspace-project-file-list').getByRole('button',{name:'Preview',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-file-preview').textContent==='MOBILE FILE');
  await moveCurrent(page,await page.locator('#workspace-dialog').getAttribute('data-project-id'));assert.equal(await page.locator('#workspace-general-nav').isHidden(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 },{viewport:{width:390,height:700}});
 await scenario('removed composer launcher leaves one-send indicator and Remove revocation intact',async page=>{
  await open(page);assert.equal(await page.getByRole('button',{name:'Dropbox file…',exact:true}).count(),0);await launch(page,'files');await upload(page);await page.locator('#workspace-close').click();await page.locator('#prompt-input').fill('Use one file');await launch(page,'files');await commonActions(page);await page.getByRole('button',{name:'Use once with AI…'}).click();await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();await page.waitForFunction(()=>document.querySelector('#workspace-attachment').textContent.includes('Ready for one send'));await page.locator('#workspace-attachment').getByRole('button',{name:'Remove',exact:true}).click();assert.equal(await page.locator('#workspace-attachment').isHidden(),true);await send(page,'Use one file');assert(!(await control(page)).history.includes('PRIVATE FILE'));
 });
 await scenario('mobile workspace focus, backdrop and panel switching remain accessible',async page=>{
  await open(page);await launch(page,'memory');assert.equal(await page.locator('#workspace-dialog').getAttribute('aria-modal'),'true');await page.keyboard.press('Shift+Tab');assert.equal(await page.locator('#workspace-dialog').evaluate(e=>e.contains(document.activeElement)),true);
  await page.locator('#workspace-tools').click();assert.equal(await page.locator('#workspace-dialog').isHidden(),true);await workspaceFromTools(page);assert.equal(await page.locator('#tools-sidebar').isHidden(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#workspace-dialog').isHidden(),true);assert.equal(await page.evaluate(()=>['tools-toggle','account-trigger','sidebar-toggle'].includes(document.activeElement.id)||document.activeElement.classList.contains('workspace-launch')),true);
  await page.locator('#tools-toggle').click();await workspaceFromTools(page);await page.locator('#workspace-backdrop').click({position:{x:1,y:1}});assert.equal(await page.locator('#workspace-dialog').isHidden(),true);
 },{viewport:{width:800,height:480}});
 await scenario('Common menus are exclusive, keyboard reachable and preserve real downloads',async page=>{
  await open(page);await launch(page,'files');await upload(page,'first.md','FIRST');await upload(page,'second.md','SECOND');const first=page.getByRole('button',{name:'Actions for first.md',exact:true}),second=page.getByRole('button',{name:'Actions for second.md',exact:true});await first.click();await second.click();assert.equal(await first.getAttribute('aria-expanded'),'false');assert.equal(await second.getAttribute('aria-expanded'),'true');assert.equal(await page.locator('.common-file-actions:visible').count(),1);
  await page.keyboard.press('Home');await page.keyboard.press('Tab');const link=page.locator('.common-file-actions:visible').getByRole('link',{name:'Download',exact:true});assert.equal(await link.evaluate(e=>e===document.activeElement),true);const download=page.waitForEvent('download');await page.keyboard.press('Enter');assert.equal((await download).suggestedFilename(),'second.md');assert.equal(await second.getAttribute('aria-expanded'),'false');
  await first.focus();await page.keyboard.press('Enter');assert.equal(await first.getAttribute('aria-expanded'),'true');await page.locator('#workspace-common-upload-add').click();assert.equal(await first.getAttribute('aria-expanded'),'false');
 });
 await scenario('Common pending states retain recovery guidance and a missing saved chat denies file use',async page=>{
  await open(page);await launch(page,'files');await upload(page);const file=(await control(page)).files[0];let state='uploading';await page.route(base+'/workspace/action',async route=>{const data=route.request().postDataJSON();if(data.action==='files')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({files:[{...file,state}]})});return route.continue();});
  for(state of ['uploading','deleting']){await page.locator('#workspace-reload').click();await page.waitForFunction(s=>document.querySelector('.common-file-meta')?.textContent.includes(s),state==='uploading'?'Upload pending':'Deletion pending');const row=page.locator('.common-file-row');assert.match(await row.innerText(),state==='uploading'?/operator to reconcile/:/retry Delete/);await commonActions(page);for(const name of ['Preview','Download','Rename','Use once with AI…'])assert.equal(await row.getByRole('button',{name,exact:true}).isDisabled(),true);assert.equal(await row.getByRole('button',{name:'Delete',exact:true}).isEnabled(),true);page.once('dialog',d=>d.dismiss());await row.getByRole('button',{name:'Delete',exact:true}).click();}
  await page.unroute(base+'/workspace/action');await page.goto(base+'/');await page.waitForFunction(()=>document.querySelector('[data-workspace-launch-label]').textContent==='Memory');await launch(page,'files');assert.match(await page.locator('.common-file-row').innerText(),/Open a saved chat/);await commonActions(page);assert.equal(await page.getByRole('button',{name:'Use once with AI…',exact:true}).isDisabled(),true);
 });
 await scenario('Project Dropbox keeps inline actions and one-send file consent',async page=>{
  await open(page);const projectId=await createProject(page);await moveCurrent(page,projectId);await page.locator('#workspace-close').click();await launch(page,'projects');await page.locator('#workspace-project-upload-add').click();await page.locator('#workspace-upload').setInputFiles({name:'project-once.md',mimeType:'text/markdown',buffer:Buffer.from('PROJECT ONCE')});await page.locator('#workspace-upload-save').click();const files=page.locator('#workspace-project-file-list');await files.getByRole('button',{name:'Use once with AI…',exact:true}).click();assert.equal(await files.locator('.common-file-trigger').count(),0);assert.equal(await page.locator('#workspace-consent-dialog').isVisible(),false);await page.locator('#prompt-input').fill('Use project file');await page.getByRole('button',{name:'Review access',exact:true}).click();await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();await page.waitForFunction(()=>document.querySelector('#workspace-attachment').textContent.includes('project-once.md'));await page.locator('#send-button').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);assert((await control(page)).history.includes('PROJECT ONCE'));await send(page,'Later project turn');assert(!(await control(page)).history.includes('PROJECT ONCE'));
 });
 for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const touch of [false,true])await scenario(theme+' action geometry, tabs and Common file menu '+(touch?'touch':'desktop'),async page=>{
  await open(page);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  const message=page.locator('#message-2');await message.hover();
  const geometry=await message.locator('.ai-message-actions').evaluate(row=>[...row.querySelectorAll(':scope > .copy-message-button,:scope > .regenerate-response-button,:scope > .workspace-save-response,:scope > .read-aloud-button')].map(b=>({type:b.className,x:b.getBoundingClientRect().x,y:b.getBoundingClientRect().y,w:b.getBoundingClientRect().width,h:b.getBoundingClientRect().height})));
  assert.equal(geometry.length,4);assert.match(geometry[0].type,/copy-message/);assert.match(geometry[1].type,/regenerate/);assert.match(geometry[2].type,/workspace-save/);assert.match(geometry[3].type,/read-aloud/);
  for(const box of geometry){assert.equal(box.w,touch?44:32);assert.equal(box.h,touch?44:32);assert(box.x>=0&&box.x+box.w<=page.viewportSize().width+1);}
  if(!touch){assert(geometry.every(b=>Math.abs(b.y-geometry[0].y)<1));for(let i=1;i<geometry.length;i++)assert(Math.abs(geometry[i].x-geometry[i-1].x-geometry[i-1].w-6)<1);}
  else for(let i=1;i<geometry.length;i++)assert(geometry[i].y>=geometry[i-1].y&&!(geometry[i].y===geometry[i-1].y&&geometry[i].x<geometry[i-1].x+geometry[i-1].w));
  // Actual regeneration/version switching is exercised by read_aloud.cjs;
  // this fixture checks all four actions together and observer stability.
  assert.equal(await message.locator('.read-aloud-button').count(),1);assert.equal(await message.locator('.workspace-save-response').count(),1);
  await page.evaluate(()=>{const row=document.querySelector('#message-2 .ai-message-actions'),probe=document.createElement('span');row.append(probe);probe.remove();});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await message.locator('.read-aloud-button').count(),1);
  if(process.env.WORKSPACE_SCREENSHOT_DIR&&['light','tarvx'].includes(theme))await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/actions-'+theme+'-'+touch+'.png'});await launch(page,'files');const tabs=await page.locator('[data-workspace-view]').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};}));assert.equal(tabs.length,2);for(const t of tabs){assert(Math.abs(t.y-tabs[0].y)<1);assert(Math.abs(t.h-tabs[0].h)<1);assert(Math.abs(t.w-tabs[0].w)<1);}assert(Math.abs(tabs[1].x-tabs[0].x-tabs[0].w-4)<1);
  const name='AI_API_Playground_Project_Knowledge_'+('Very_Long_Name_'.repeat(4))+'Revised.md';await upload(page,name,'x'.repeat(13462));const row=page.locator('.common-file-row').filter({hasText:name});assert.match(await row.innerText(),/13.1 KiB · Ready/);assert.match(await row.innerText(),/12,000/);assert.equal(await row.locator('strong').getAttribute('title'),name);
  const trigger=row.getByRole('button',{name:'Actions for '+name,exact:true});await trigger.focus();await page.keyboard.press('ArrowDown');assert.equal(await row.getByRole('button',{name:'Preview',exact:true}).evaluate(e=>document.activeElement===e),true);assert.equal(await trigger.getAttribute('aria-expanded'),'true');assert.equal(await row.getByRole('button',{name:'Use once with AI…',exact:true}).isDisabled(),true);
  await page.keyboard.press('End');assert.equal(await row.getByRole('button',{name:'Delete',exact:true}).evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Escape');assert.equal(await trigger.getAttribute('aria-expanded'),'false');assert.equal(await trigger.evaluate(e=>e===document.activeElement),true);assert.equal(await page.locator('#workspace-dialog').isVisible(),true);
  await trigger.click();await row.getByRole('button',{name:'Preview',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-file-preview').textContent.includes('12,000'));await trigger.click();const link=row.getByRole('link',{name:'Download',exact:true});const response=await page.request.get(base+await link.getAttribute('href'));assert.equal((await response.body()).length,13462);
  if(process.env.WORKSPACE_SCREENSHOT_DIR&&['light','tarvx'].includes(theme))await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/common-'+theme+'-'+touch+'.png'});await page.locator('#workspace-title').click();assert.equal(await trigger.getAttribute('aria-expanded'),'false');await trigger.click();page.once('dialog',d=>d.accept('renamed.md'));await row.getByRole('button',{name:'Rename',exact:true}).click();await page.getByRole('button',{name:'Actions for renamed.md',exact:true}).waitFor();
  const renamed=page.getByRole('button',{name:'Actions for renamed.md',exact:true});await renamed.click();page.once('dialog',d=>d.dismiss());await page.locator('#workspace-file-list').getByRole('button',{name:'Delete',exact:true}).click();assert.equal(await renamed.getAttribute('aria-expanded'),'false');await renamed.click();page.once('dialog',d=>d.accept());await page.locator('#workspace-file-list').getByRole('button',{name:'Delete',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.common-file-row').length===0);
  assert.equal(await page.locator('#workspace-common-upload-add').evaluate(e=>e===document.activeElement),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 },{viewport:{width:touch?390:1366,height:844},hasTouch:touch,isMobile:touch});
 for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [320,1366,480])await scenario(theme+' workspace dialog and scope controls fit '+width,async page=>{
  await open(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await launch(page,'files');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.waitForFunction(()=>document.querySelector('#workspace-dialog').getBoundingClientRect().right<=innerWidth+1);const box=await page.locator('#workspace-dialog').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
  await page.locator('#workspace-common-upload').setInputFiles({name:'Quarterly notes.md',mimeType:'text/markdown',buffer:Buffer.from('theme check')});
  const uploadButton=page.locator('#workspace-common-upload-save');
  await uploadButton.waitFor();
  assert(await uploadButton.evaluate(node=>{
   const style=getComputedStyle(node),sample=document.createElement('span');
   sample.style.color='var(--accent)';node.append(sample);
   const same=style.backgroundColor===getComputedStyle(sample).color;sample.remove();return same;
  }));
  assert(await page.locator('#workspace-common-upload-editor').evaluate(node=>node.scrollWidth<=node.clientWidth));
  await page.locator('#workspace-common-upload-cancel').click();
  if(process.env.WORKSPACE_SCREENSHOT_DIR&&['light','tarvx'].includes(theme))await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/'+theme+'-'+width+'.png'});await page.keyboard.press('Escape');assert.equal(await page.locator('#workspace-dialog').isVisible(),false);await page.locator('#tools-toggle').click();await page.getByRole('tab',{name:'Export Conversation'}).click();assert.equal(await page.getByRole('tabpanel').count(),1);assert.equal(await page.locator('#export-menu').evaluate(e=>e.scrollWidth<=e.clientWidth),true);if(process.env.WORKSPACE_SCREENSHOT_DIR&&['light','tarvx'].includes(theme))await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/tools-'+theme+'-'+width+'.png'});await page.locator('#tools-close').click();
 },{viewport:{width,height:width===480?360:844},hasTouch:width<700,isMobile:width<700});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
