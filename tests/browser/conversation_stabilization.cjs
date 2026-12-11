/* Focused full-page browser test using the existing offline Flask fixture.
 * Requires Chromium, Playwright and the pinned Markdown assets.
 */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,assistant:true,run:async({scenario,login,base})=>{
 for(const width of [1366,390])await scenario('initial history settles before delayed window load '+width,async page=>{
   await login(page,true);
   // Add synthetic content to the fixture's first stored response so the
   // history must scroll. Hold a non-script image request across DOMContentLoaded.
   await page.route('**/?conversation_id=1',async route=>{
     const reply=await route.fetch();
     let html=await reply.text();
     assert(html.includes('<template class="markdown-source">'));
     html=html.replace('<template class="markdown-source">','<template class="markdown-source">'+('Synthetic long paragraph. '.repeat(40)+'\n\n').repeat(45));
     await route.fulfill({response:reply,body:html});
   });
   const images=[];
   await page.route('**/static/tarvx-mark.svg',route=>new Promise(resolve=>images.push(()=>resolve(route.continue()))));
   await page.goto(base+'/?conversation_id=1',{waitUntil:'commit'});
   await page.waitForFunction(()=>document.querySelector('.chat[data-initial-history]')&&!document.documentElement.classList.contains('initializing-history'));
   const before=await page.locator('.chat').evaluate(n=>({top:n.scrollTop,remaining:n.scrollHeight-n.clientHeight-n.scrollTop,loaded:document.readyState}));
   assert(before.top>0);assert(before.remaining<=2);assert.equal(before.loaded,'interactive');
   assert(images.length>0);images.splice(0).forEach(release=>release());
   await page.waitForLoadState('load');
   const after=await page.locator('.chat').evaluate(n=>n.scrollHeight-n.clientHeight-n.scrollTop);
   assert(after<=2);
   await page.unroute('**/static/tarvx-mark.svg');
   await page.unroute('**/?conversation_id=1');
   // A normal refresh must retain formatted history and not hide the saved chat.
   await page.reload();
   await page.waitForFunction(()=>!document.documentElement.classList.contains('initializing-history'));
   assert.equal(await page.locator('.chat').isVisible(),true);
   assert.equal(await page.locator('.markdown-source').count(),0);
 },{viewport:{width,height:768},hasTouch:width<700,isMobile:width<700});
}});
