/* Synthetic workspace RPC/storage and providers; no live service calls. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,send,base})=>{
 async function control(page,mode){return page.evaluate(async mode=>(await fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode})})).json(),mode);}
 async function open(page){await login(page);await control(page,'reset');await page.goto(base+'/?conversation_id=1');await page.waitForFunction(()=>document.querySelector('.workspace-launch').textContent==='Memory & Projects');}
 async function launch(page,view){if(page.viewportSize().width<=700&&!await page.evaluate(()=>document.body.classList.contains('sidebar-open')))await page.locator('#sidebar-toggle').click();await page.locator('.workspace-launch').click();await page.locator('[data-workspace-view="'+view+'"]').click();}
 async function createProject(page){await launch(page,'projects');await page.locator('#workspace-project-name').fill('Scoped project');await page.locator('#workspace-project-create').click();await page.waitForFunction(()=>document.querySelector('#workspace-project').options.length===2);const id=await page.locator('#workspace-project option').last().getAttribute('value');await page.locator('#workspace-project').selectOption(id);return id;}
 async function upload(page,name='notes.md',text='PRIVATE FILE ✓'){
  await page.locator('[data-workspace-view="files"]').click();await page.locator('#workspace-upload').setInputFiles({name,mimeType:'text/markdown',buffer:Buffer.from(text)});await page.locator('#workspace-upload-save').click();await page.locator('.workspace-item').filter({hasText:name}).waitFor();
 }
 await scenario('default disabled readiness is honest and ordinary chat remains usable',async page=>{await open(page);await control(page,'off');await page.reload();await page.waitForFunction(()=>document.querySelector('.workspace-launch').textContent.includes('inactive'));await page.locator('.workspace-launch').click();assert.equal(await page.locator('#workspace-active').isHidden(),true);await page.locator('#workspace-close').click();await send(page,'Ordinary send');assert.equal(await page.locator('.ai-message').count(),2);});
 await scenario('create rename project, move chat and block nonempty deletion',async page=>{
  await open(page);await createProject(page);await page.locator('#workspace-move').click();await page.waitForFunction(()=>document.querySelector('#workspace-effective').textContent.includes('Scoped project'));
  page.once('dialog',d=>d.accept());await page.locator('#workspace-project-delete').click();await page.waitForFunction(()=>document.querySelector('#workspace-status').textContent.includes('Move/unassign'));
  await page.locator('#workspace-project-name').fill('Renamed project');await page.locator('#workspace-project-rename').click();await page.waitForFunction(()=>document.querySelector('#workspace-project').selectedOptions[0].textContent==='Renamed project');
 });
 await scenario('inspect edit/delete scoped memory and inject only authorized context',async page=>{
  await open(page);await createProject(page);await page.locator('#workspace-move').click();await page.waitForFunction(()=>document.querySelector('#workspace-effective').textContent.includes('Scoped project'));
  await page.locator('[data-workspace-view="memory"]').click();await page.locator('#workspace-memory-title').fill('Preference');await page.locator('#workspace-memory-content').fill('Use concise examples');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-memory-list').getByText('Use concise examples',{exact:true}).waitFor();
  await page.locator('#workspace-memory-list').getByRole('button',{name:'Edit',exact:true}).click();await page.locator('#workspace-memory-content').fill('Use short examples');await page.locator('#workspace-memory-save').click();await page.locator('#workspace-memory-list').getByText('Use short examples',{exact:true}).waitFor();
  await page.locator('#workspace-close').click();await send(page,'Memory question');assert((await control(page)).history.includes('Use short examples'));
 });
 await scenario('private upload preview/download and no default AI access',async page=>{
  await open(page);await launch(page,'files');await upload(page);await page.locator('#workspace-file-list').getByRole('button',{name:'Preview',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#workspace-file-preview').textContent.includes('PRIVATE FILE'));
  const href=await page.locator('.workspace-download').getAttribute('href');const r=await page.request.get(base+href);assert.equal(await r.text(),'PRIVATE FILE ✓');assert(r.headers()['content-disposition'].includes('attachment'));
  await page.locator('#workspace-close').click();await send(page,'No grant');assert(!(await control(page)).history.includes('PRIVATE FILE'));
 });
 await scenario('explicit recipient consent grants exactly one manual send and never later history',async page=>{
  await open(page);await launch(page,'files');await upload(page);await page.locator('#workspace-close').click();await page.locator('#prompt-input').fill('Use this once');await page.locator('.workspace-launch').click();await page.locator('[data-workspace-view="files"]').click();await page.getByRole('button',{name:'Use once with AI…'}).click();
  assert.match(await page.locator('#workspace-recipient-order').innerText(),/Gemini 3.6 Flash/);await page.locator('#workspace-file-consent').check();await page.locator('#workspace-consent-save').click();await page.waitForFunction(()=>!document.querySelector('#workspace-consent-dialog').open);assert.match(await page.locator('#workspace-attachment').innerText(),/One manual send/);
  await page.locator('#send-button').click();await page.waitForFunction(()=>!window.tarvxChat.state().busy);assert((await control(page)).history.includes('PRIVATE FILE'));
  await send(page,'Later turn');assert(!(await control(page)).history.includes('PRIVATE FILE'));assert.equal(await page.locator('#workspace-attachment').innerText(),'');
 });
 await scenario('direct selected response snapshot saves without manual export/reupload',async page=>{
  await open(page);await page.locator('.workspace-save-response').first().click();await page.locator('#workspace-response-destination').selectOption('common_dropbox');const exact=await page.locator('#workspace-response-content').inputValue();await page.locator('#workspace-response-save').click();await page.waitForFunction(()=>document.querySelector('#workspace-response-status').textContent==='Saved.');const state=await control(page);assert.equal(state.files.length,1);assert.equal(state.memories.length,0);
  const file=await page.request.get(base+'/workspace/file/'+state.files[0].id);assert.equal(await file.text(),exact);
 });
 await scenario('existing export preview saves its selected format to Common Dropbox',async page=>{
  await open(page);await page.locator('#export-menu summary').click();await page.locator('#preview-full-export').click();await page.waitForFunction(()=>!document.querySelector('#export-preview-download').disabled);await page.getByRole('button',{name:'Save to Common Dropbox',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#export-preview-status').textContent==='Saved to Dropbox.');const state=await control(page);assert.equal(state.files.length,1);assert(state.files[0].name.endsWith('.pdf'));
 });
 for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [320,1366])await scenario(theme+' workspace dialog and scope controls fit '+width,async page=>{
  await open(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await launch(page,'files');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const box=await page.locator('#workspace-dialog').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);if(process.env.WORKSPACE_SCREENSHOT_DIR&&['light','tarvx'].includes(theme))await page.screenshot({path:process.env.WORKSPACE_SCREENSHOT_DIR+'/'+theme+'-'+width+'.png'});await page.keyboard.press('Escape');assert.equal(await page.locator('#workspace-dialog').isVisible(),false);
 },{viewport:{width,height:844}});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
