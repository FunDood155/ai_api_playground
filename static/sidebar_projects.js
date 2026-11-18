/* Account-local disclosure preferences. Workspace ownership remains server-enforced. */
(()=>{'use strict';
const list=document.querySelector('.conversation-list'),folders=document.getElementById('sidebar-project-folders');
if(!folders)return; // Archived conversations keep their established separate view.
const $=id=>document.getElementById(id),key='tarvx-sidebar-sections-'+chatPageConfig.userId;
let preferences={groups:{},projects:{}},query=$('conversation-search').value.trim().toLowerCase(),overview=null,rebuilding=false,nextOrder=0,ready=false;
try{const saved=JSON.parse(localStorage.getItem(key));if(saved&&typeof saved==='object')for(const kind of ['groups','projects'])if(saved[kind]&&typeof saved[kind]==='object')for(const [id,value] of Object.entries(saved[kind]))if(typeof value==='boolean')preferences[kind][id]=value;}catch(_){}
list.querySelectorAll('.conversation-item').forEach((row,i)=>row.dataset.sidebarOrder=String(i+1));
function persist(){try{localStorage.setItem(key,JSON.stringify(preferences));}catch(_){} }
function expanded(kind,id,fallback=true){return Object.hasOwn(preferences[kind],id)?preferences[kind][id]:fallback;}
function disclosure(button,body,open){
 if(!open&&body.contains(document.activeElement))button.focus({preventScroll:true});
 body.hidden=!open;button.setAttribute('aria-expanded',String(open));button.setAttribute('aria-disabled',String(Boolean(query)));
 button.title=query?'Search temporarily reveals matching conversations. Clear search to restore folders.':'';
}
function sync(){
 for(const folder of folders.children){
  const body=folder.querySelector('[data-project-chats]'),button=folder.querySelector('[data-project-toggle]');
  const match=Boolean(body.querySelector('.conversation-item:not([hidden])'));
  folder.hidden=Boolean(query&&!match);
  disclosure(button,body,query?match:expanded('projects',folder.dataset.sidebarProject,Boolean(body.querySelector('[aria-current="page"]'))));
 }
 document.querySelectorAll('[data-sidebar-group]').forEach(group=>{
  const id=group.dataset.sidebarGroup,body=$('sidebar-'+id+'-content'),button=group.querySelector('[data-sidebar-toggle]');
  const match=Boolean(body.querySelector('.conversation-item:not([hidden])'));
  group.hidden=Boolean(query&&!match);disclosure(button,body,query?match:expanded('groups',id));
 });
 for(const note of list.querySelectorAll('[data-sidebar-empty]'))note.hidden=Boolean(query)||Boolean(note.parentElement.querySelector('.conversation-item'));
}
function toggle(kind,id){if(query)return;const before=list.scrollTop;preferences[kind][id]=!expanded(kind,id,kind==='projects'?Boolean(folders.querySelector('[data-sidebar-project="'+CSS.escape(id)+'"] [aria-current="page"]')):true);persist();sync();list.scrollTop=before;}
list.addEventListener('click',event=>{const group=event.target.closest('[data-sidebar-toggle]'),project=event.target.closest('[data-project-toggle]');if(group)toggle('groups',group.dataset.sidebarToggle);else if(project)toggle('projects',project.dataset.projectToggle);});
function notice(text){const top=list.scrollTop,status=$('sidebar-project-status');status.textContent=text;status.hidden=false;window.tarvxProjectOrganization?.recovery(text);sync();list.scrollTop=top;ready=true;document.dispatchEvent(new Event('sidebar-projects-settled'));}
function update(data){
 if(!Array.isArray(data.projects)||!Array.isArray(data.chats)){notice('Projects could not be refreshed. Existing chats remain available.');return;}
 overview=data;rebuilding=true;const top=list.scrollTop;
 // Move the existing owned, non-archived server-rendered rows; never synthesize a
 // conversation from privileged overview metadata or duplicate action forms/IDs.
 const rows=[...list.querySelectorAll('.conversation-item:not([data-sidebar-shortcut])')];
 for(const row of rows)if(!row.dataset.sidebarOrder)row.dataset.sidebarOrder=String(--nextOrder);
 rows.sort((a,b)=>Number(a.dataset.sidebarOrder)-Number(b.dataset.sidebarOrder));
 for(const form of list.querySelectorAll('[data-rename-home]')){const home=rows.find(row=>row.dataset.conversationId===form.dataset.renameHome);if(home)home.append(form);delete form.dataset.renameHome;}
 folders.querySelectorAll('[data-sidebar-shortcut]').forEach(n=>n.remove());
 const projects=new Map(),members=new Map(data.chats.map(c=>[String(c.id),c.project_id]));
 for(const row of rows)$(row.dataset.pinned==='true'?'sidebar-pinned-content':'sidebar-recent-content').append(row);
 folders.replaceChildren();
 for(const project of data.projects){
  if(typeof project.id!=='string'||typeof project.name!=='string'||projects.has(project.id))continue;
  const folder=document.createElement('div');folder.className='sidebar-project';folder.dataset.sidebarProject=project.id;
  const header=document.createElement('div');header.className='sidebar-project-header';
  const button=document.createElement('button');button.type='button';button.className='sidebar-project-toggle';button.dataset.projectToggle=project.id;
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.classList.add('sidebar-folder-icon');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.6');icon.setAttribute('aria-hidden','true');const path=document.createElementNS(icon.namespaceURI,'path');path.setAttribute('d','M3 7V5h7l2 2h9v13H3Z');icon.append(path);
  const title=document.createElement('span');title.className='sidebar-project-name';title.textContent=project.name;
  const arrow=document.createElement('span');arrow.className='sidebar-chevron';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');button.append(icon,title,arrow);
  const body=document.createElement('div');body.dataset.projectChats='';body.id='sidebar-project-'+project.id;button.setAttribute('aria-controls',body.id);
  const manage=document.createElement('button');manage.type='button';manage.className='sidebar-project-manage';const openIcon=document.createElementNS('http://www.w3.org/2000/svg','svg');openIcon.setAttribute('viewBox','0 0 24 24');openIcon.setAttribute('fill','none');openIcon.setAttribute('stroke','currentColor');openIcon.setAttribute('stroke-width','1.7');openIcon.setAttribute('aria-hidden','true');const openPath=document.createElementNS(openIcon.namespaceURI,'path');openPath.setAttribute('d','m7 17 10-10M7 7h10v10');openIcon.append(openPath);manage.append(openIcon);manage.setAttribute('aria-label','Project details for '+project.name);manage.onclick=()=>window.tarvxWorkspace?.open('projects',project.id);
  const actions=document.createElement('button');actions.type='button';actions.className='sidebar-project-more';actions.textContent='⋯';actions.setAttribute('aria-label','Actions for project '+project.name);actions.setAttribute('aria-expanded','false');actions.setAttribute('aria-controls','sidebar-project-menu');actions.onclick=()=>window.tarvxProjectOrganization?.menu(project.id,actions);
  header.append(button,actions,manage);folder.append(header,body);folders.append(folder);projects.set(project.id,body);
 }
 for(const row of rows){
  const body=projects.get(members.get(row.dataset.conversationId));if(!body)continue;
  if(row.dataset.pinned==='true'){
   const shortcut=document.createElement('div');shortcut.className='conversation-item';shortcut.dataset.conversationId=row.dataset.conversationId;shortcut.dataset.sidebarShortcut='true';shortcut.dataset.pinned=row.dataset.pinned;shortcut.hidden=row.hidden;
   const line=document.createElement('div');line.className='conversation-row';line.append(row.querySelector('.conversation-row > a').cloneNode(true),row.querySelector('.conversation-actions').cloneNode(true));shortcut.append(line);body.append(shortcut);
  }else body.append(row);
 }
 for(const body of projects.values())if(!body.children.length){const note=document.createElement('p');note.className='conversation-list-note';note.textContent='No conversations yet.';body.append(note);}
 $('sidebar-project-status').hidden=projects.size>0;$('sidebar-project-status').textContent=projects.size?'':'No projects.';
 sync();document.dispatchEvent(new Event('sidebar-projects-updated'));list.scrollTop=top;rebuilding=false;ready=true;document.dispatchEvent(new Event('sidebar-projects-settled'));
}
window.tarvxSidebarProjects={update,notice,ready:()=>ready,search(value){query=value;sync();}};
// New Chat inserts an owned row without navigation. Reuse confirmed membership;
// this observer performs no queries and ignores the tree's own DOM moves.
new MutationObserver(records=>{if(rebuilding||!overview)return;if(records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&n.matches('.conversation-item:not([data-sidebar-order]):not([data-sidebar-shortcut])'))))update(overview);}).observe(list,{childList:true,subtree:true});
sync();
})();
