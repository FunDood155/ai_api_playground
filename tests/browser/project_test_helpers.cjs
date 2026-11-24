/* User-visible organization workflows shared by focused browser regressions. */
module.exports=page=>{
const folder=id=>page.locator('[data-sidebar-project="'+id+'"]');
async function left(){if(await page.locator('#workspace-dialog').isVisible())await page.locator('#workspace-close').click();if(page.viewportSize().width<=700&&!await page.evaluate(()=>document.body.classList.contains('sidebar-open')))await page.locator('#sidebar-toggle').click();await page.waitForFunction(()=>{const r=document.querySelector('#conversation-sidebar').getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;});}
async function create(name='Scoped project'){
 await left();await page.locator('#sidebar-project-new').click();await page.locator('#project-org-name').fill(name);await page.locator('#project-org-submit').click();await page.locator('#project-org-dialog').waitFor({state:'hidden'});return page.locator('[data-sidebar-project]').filter({has:page.locator('.sidebar-project-name',{hasText:name})}).getAttribute('data-sidebar-project');
}
async function action(id,name){
 await left();
 const trigger=folder(id).locator('.sidebar-project-more');
 await trigger.scrollIntoViewIfNeeded();
 // Let the sidebar process any scroll event before opening its menu.
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await trigger.click();
 await page.locator('#sidebar-project-menu').getByRole('button',{name,exact:true}).click();
}
async function details(id){await left();await folder(id).locator('.sidebar-project-manage').click();await page.waitForFunction(id=>document.querySelector('#workspace-dialog').dataset.projectId===id,id);await page.locator('#workspace-project-content').waitFor();await page.waitForFunction(()=>{const r=document.querySelector('#workspace-dialog').getBoundingClientRect();return r.x>=0&&r.right<=innerWidth+1;});}
async function conversation(cid,name){await left();const row=page.locator('.conversation-item:not([data-sidebar-shortcut])[data-conversation-id="'+cid+'"]');const ancestor=row.locator('xpath=ancestor::*[@data-project-chats]');if(await ancestor.count()&&await ancestor.isHidden())await ancestor.locator('..').locator('[data-project-toggle]').click();if(await row.isHidden()){const group=row.locator('xpath=ancestor::*[@data-sidebar-group]');await group.locator('[data-sidebar-toggle]').click();}await row.locator('.conversation-row').hover();await row.locator('.conversation-actions').click();await page.locator('#conversation-action-menu').getByRole('button',{name,exact:true}).click();}
async function move(cid,pid){await conversation(cid,/^(Add|Move) to Project$/);await page.locator('#project-org-target').selectOption(pid);await page.locator('#project-org-submit').click();await page.locator('#project-org-dialog').waitFor({state:'hidden'});}
return {create,action,details,conversation,move,folder,left};
};
