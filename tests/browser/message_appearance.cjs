/* UI_08: real DOM/actions, disposable owned records and synthetic provider responses. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({workspaces:true,run:async({scenario,login,send,base})=>{
  async function open(page){
    await login(page);
    await page.evaluate(()=>fetch('/__test__/workspace',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode:'reset'})}));
    await page.goto(base+'/?conversation_id=1');
    await page.getByRole('button',{name:'Save response to…',exact:true}).first().waitFor();
    await page.getByRole('button',{name:'Regenerate Response',exact:true}).first().waitFor();
  }
  async function promptGeometry(page,message){
    const result=await message.evaluate(m=>{
      const s=getComputedStyle(m),p=m.querySelector(':scope > p'),row=m.querySelector('.user-message-actions')||m.querySelector(':scope > .copy-message-button');
      const r=m.getBoundingClientRect(),chat=m.parentElement.getBoundingClientRect(),text=p.getBoundingClientRect(),actions=row.getBoundingClientRect();
      return {bg:s.backgroundColor,image:s.backgroundImage,border:parseFloat(s.borderTopWidth),shadow:s.boxShadow,before:getComputedStyle(m,'::before').content,right:r.right,chatRight:chat.right,textAlign:getComputedStyle(p).textAlign,textRight:text.right,rowTop:actions.top,rowBottom:actions.bottom,bottom:r.bottom,position:getComputedStyle(row).position};
    });
    assert.equal(result.bg,'rgba(0, 0, 0, 0)');assert.equal(result.image,'none');assert.equal(result.border,0);assert.equal(result.shadow,'none');assert(['none','normal'].includes(result.before));
    assert(Math.abs(result.right-result.chatRight)<2);assert.equal(result.textAlign,'left');assert(result.textRight<=result.right+1);assert(result.rowTop>=0&&result.rowBottom<=result.bottom+1);assert.equal(result.position,'static');
    assert.equal(await message.locator('strong').first().innerText(),'You');assert.equal(await message.locator('.message-time').count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }
  async function icons(message,touch){
    await message.hover();const buttons=message.locator('.ai-message-actions > .copy-message-button, .ai-message-actions > .regenerate-response-button, .ai-message-actions > .workspace-save-response, .ai-message-actions > .read-aloud-button');
    const labels=['Copy AI response','Regenerate Response','Save response to…','Read Aloud'];assert.deepEqual(await buttons.evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label'))),labels);
    const boxes=[];
    for(let i=0;i<labels.length;i++){
      const b=buttons.nth(i);assert.equal((await b.innerText()).trim(),'');assert.equal(await b.getAttribute('title'),labels[i]);assert.equal(await b.locator('svg[aria-hidden=true]').count(),1);
      await b.focus();assert.equal(await b.evaluate(n=>n===document.activeElement),true);const box=await b.boundingBox();assert.equal(box.width,touch?44:32);assert.equal(box.height,touch?44:32);boxes.push(box);
    }
    assert(boxes.every(b=>Math.abs(b.y-boxes[0].y)<1));
    for(let i=1;i<boxes.length;i++)assert(Math.abs(boxes[i].x-boxes[i-1].x-boxes[i-1].width-6)<1);
  }
  for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [1648,1366,390,320])await scenario(theme+' borderless prompts, icons and header '+width,async page=>{
    await open(page);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await promptGeometry(page,page.locator('#message-1'));await icons(page.locator('#message-2'),width<700);
    assert.equal(await page.locator('#tools-toggle').getAttribute('aria-label'),'Tools');assert.equal(await page.locator('#tools-toggle').getAttribute('title'),'Tools');assert.equal(await page.locator('#tools-toggle').innerText(),'');
    const header=await page.locator('.chat-toolbar').evaluate(n=>{const s=getComputedStyle(n),before=getComputedStyle(n,'::before');return {bg:s.backgroundColor,cover:parseFloat(before.height),position:s.position,top:s.top,boxes:[n.querySelector('#sidebar-toggle'),n.querySelector('.tarvx-brand'),n.querySelector('#tools-toggle')].map(x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,h:r.height,right:r.right};})};});
    assert(!header.bg.startsWith('rgba'));assert.equal(header.position,'sticky');assert.equal(header.top,'0px');assert.equal(header.cover,width<700?14:30);
    const surfaces=await page.locator('.chat-toolbar').evaluate(n=>[getComputedStyle(document.body),getComputedStyle(n),getComputedStyle(n,'::before')].map(s=>({image:s.backgroundImage,position:s.backgroundPosition,size:s.backgroundSize,attachment:s.backgroundAttachment,color:s.backgroundColor})));
    if(theme==='tarvx'){
      assert.match(surfaces[0].image,/tarvx-landscape/);assert.match(surfaces[0].image,/linear-gradient/);
      assert(surfaces.every(s=>!s.color.startsWith('rgba')));
      for(const key of ['image','position','size','attachment'])assert(surfaces.every(s=>s[key]===surfaces[0][key]),key);
      assert(surfaces[0].attachment.split(',').every(s=>s.trim()==='fixed'));
    }else assert(surfaces.slice(1).every(s=>s.image==='none'&&!s.color.startsWith('rgba')));
    assert(header.boxes.every(b=>Math.abs(b.y+b.h/2-header.boxes[0].y-header.boxes[0].h/2)<2));assert(header.boxes.every(b=>b.x>=0&&b.right<=width+1));
    const text=('A multiline prompt\n'+('Readable text and https://example.test/a_very_long_path/ '.repeat(18))).trim();await send(page,text);
    const last=page.locator('.user-message').last();assert.equal(await last.locator(':scope > p').innerText(),text);await promptGeometry(page,last);
    const html=await page.locator('.ai-response').last().innerHTML();await page.reload();await promptGeometry(page,page.locator('.user-message').last());assert.equal(await page.locator('.ai-response').last().innerHTML(),html);
    await page.keyboard.press('Alt+r');await page.getByRole('radio',{name:'Automatic',exact:true}).waitFor({state:'visible'});assert.equal(await page.locator('#prompt-form #fallback-settings, #fallback-settings-toggle').count(),0);await page.keyboard.press('Escape');
    await page.locator('#sidebar-toggle').click();if(width<700)await page.locator('#sidebar-close').click();else await page.locator('#sidebar-toggle').click();assert.equal(await page.locator('#model-selector').isVisible(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  },{viewport:{width,height:844},hasTouch:width<700,isMobile:width<700});
  await scenario('wallpaper mask is opaque over long text, tables and code with both drawers and resizing',async page=>{
    await open(page);await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
    await page.locator('.ai-response').first().evaluate(n=>{
      for(let i=0;i<18;i++){
        const p=document.createElement('p');p.textContent='Synthetic scrolling context '.repeat(35);n.append(p);
        const table=document.createElement('table');table.innerHTML='<tbody><tr><td>Table behind header</td><td>Must stay masked</td></tr></tbody>';n.append(table);
        const pre=document.createElement('pre'),code=document.createElement('code');code.textContent='const safeMask = true;\n'.repeat(16);pre.append(code);n.append(pre);
      }
    });
    await page.evaluate(()=>document.fonts.ready);await page.mouse.move(1,840);
    for(const width of [1648,1366,390,320]){
      await page.setViewportSize({width,height:844});
      for(const toolsOpen of [false,true]){
        if(toolsOpen)await page.locator('#tools-toggle').click();
        for(const ratio of [0,.5,1]){
          await page.evaluate(r=>scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*r,behavior:'instant'}),ratio);
          const clip=await page.locator('.chat-toolbar').evaluate(n=>{const r=n.getBoundingClientRect(),cover=parseFloat(getComputedStyle(n,'::before').height),y=Math.max(0,r.y-cover);return {x:r.x,y,width:r.width,height:r.bottom-y};});
          // Hiding underlying content without moving it must not change a single header pixel.
          const visible=await page.screenshot({clip,animations:'disabled'});
          const previous=await page.locator('.chat').evaluate(n=>{const old=n.style.visibility;n.style.visibility='hidden';return old;});
          const masked=await page.screenshot({clip,animations:'disabled'});
          await page.locator('.chat').evaluate((n,v)=>n.style.visibility=v,previous);
          assert(visible.equals(masked),'scrolling content must never paint through toolbar/top cover');
        }
        if(toolsOpen)await page.locator('#tools-close').click();
      }
      await page.locator('#sidebar-toggle').click();if(width<700)await page.locator('#sidebar-close').click();else await page.locator('#sidebar-toggle').click();
    }
  },{viewport:{width:1648,height:844}});
  await scenario('sticky header covers scrolling text; prompt navigation and highlight remain usable',async page=>{
    await open(page);await send(page,'Another prompt for navigation');
    await page.locator('.ai-response').first().evaluate(n=>{const p=document.createElement('p');p.textContent='Long synthetic response for scrolling. '.repeat(450);n.append(p);});
    await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
    await page.waitForFunction(()=>Math.abs(document.querySelector('.chat-toolbar').getBoundingClientRect().top)<1);
    const header=await page.locator('.chat-toolbar').evaluate(n=>({box:n.getBoundingClientRect().toJSON(),bg:getComputedStyle(n).backgroundColor}));assert(!header.bg.startsWith('rgba'));
    const jump=page.locator('#previous-user-prompt');await jump.waitFor({state:'visible'});await jump.click();await page.locator('.prompt-navigation-target').waitFor();
    assert.equal(await page.locator('#model-selector').count(),1);assert.equal(await page.locator('#fallback-max-attempts option').allTextContents().then(a=>a.length),2);
  });
  await scenario('Copy keeps exact Markdown and feedback; Save opens its original destination dialog',async page=>{
    await open(page);await page.evaluate(()=>{window.ui08Clipboard=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.ui08Clipboard.push(text)},configurable:true});});
    const message=page.locator('#message-2'),source=await message.locator('.ai-response').evaluate(n=>originalAiMarkdown.get(n));await message.hover();await message.getByRole('button',{name:'Copy AI response',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.copy-message-button[data-copy-state=success]'));assert.deepEqual(await page.evaluate(()=>window.ui08Clipboard),[source]);assert.match(await message.locator('.copy-message-feedback').innerText(),/Copied/);
    await message.getByRole('button',{name:'Save response to…',exact:true}).focus();await page.keyboard.press('Enter');await page.locator('#workspace-response-dialog').waitFor({state:'visible'});assert.equal(await page.locator('#workspace-response-content').inputValue(),source);await page.keyboard.press('Escape');
  });
  await scenario('UI_12 pending one-send Dropbox attachment is not silently omitted or consumed',async page=>{
    await open(page);await page.evaluate(()=>document.querySelector('#workspace-attachment').textContent='One manual send: selected.txt');
    let posts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/regeneration'))posts++;});
    await page.locator('#message-2').hover();await page.getByRole('button',{name:'Regenerate Response',exact:true}).click();
    await page.locator('#tools-sidebar').waitFor({state:'visible'});assert.match(await page.locator('#fallback-status').innerText(),/reserved for a new manual Send/);
    assert.equal(posts,0);assert.match(await page.locator('#workspace-attachment').innerText(),/selected.txt/);
  });
  await scenario('UI_12 Copy is persistent, shared, exact and safe across failures and changed content',async page=>{
    await open(page);
    await page.evaluate(()=>{
      renderAiMarkdown(document.querySelector('#message-2 .ai-response'),'Canonical **Markdown**\n\n```js\nconst exact = 1;\n```');
      window.copyWrites=[];window.failCopy=false;
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copyWrites.push(text);if(window.failCopy)throw Error('Synthetic failure');}}});
    });
    const reply=page.locator('#message-2'),user=page.locator('#message-1');
    const ai=reply.locator('.copy-message-button'),prompt=user.locator('.copy-message-button'),code=reply.locator('.copy-code-button');
    await reply.hover();await ai.click();await page.waitForTimeout(1800);
    assert.equal(await ai.getAttribute('data-copy-state'),'success');
    assert.equal(await code.getAttribute('title'),'Copy code');assert.equal(await code.innerText(),'');
    await code.click();assert.equal(await ai.getAttribute('data-copy-state'),null);assert.equal(await code.getAttribute('data-copy-state'),'success');
    assert.deepEqual(await page.evaluate(()=>window.copyWrites),['Canonical **Markdown**\n\n```js\nconst exact = 1;\n```','const exact = 1;\n']);
    await page.evaluate(()=>window.failCopy=true);await user.hover();await prompt.click();
    assert.equal(await prompt.getAttribute('data-copy-state'),'failed');assert.equal(await code.getAttribute('data-copy-state'),'success');
    await page.evaluate(()=>window.failCopy=false);await prompt.click();
    assert.equal(await code.getAttribute('data-copy-state'),null);assert.equal(await prompt.getAttribute('data-copy-state'),'success');
    await reply.hover();await ai.click();
    await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();await reply.getByText('2 / 2',{exact:true}).waitFor();
    assert.equal(await ai.getAttribute('data-copy-state'),null);
    // No overlapping write and no stale success when its source changes while permission is pending.
    await page.evaluate(()=>{window.pendingCopies=0;navigator.clipboard.writeText=()=>{window.pendingCopies++;return new Promise(resolve=>window.finishCopy=resolve);};});
    await ai.click();await user.hover();await prompt.click();assert.equal(await page.evaluate(()=>window.pendingCopies),1);
    await page.evaluate(()=>{renderAiMarkdown(document.querySelector('#message-2 .ai-response'),'Changed while copying');window.finishCopy();});
    await page.waitForFunction(()=>!document.querySelector('[aria-busy=true].copy-message-button'));
    assert.equal(await ai.getAttribute('data-copy-state'),null);
  });
  await scenario('edited prompts retain the same borderless group and user actions',async page=>{
    await open(page);const user=page.locator('#message-1');await user.hover();await user.getByRole('button',{name:'Edit sent prompt',exact:true}).click();
    await user.getByRole('textbox',{name:'Edit sent prompt',exact:true}).fill('Edited borderless prompt\nwith a second line');await user.getByRole('button',{name:'Save & Resend',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#message-1 > p').textContent==='Edited borderless prompt\nwith a second line');await user.locator('.exchange-editor').waitFor({state:'hidden'});await promptGeometry(page,user);
    assert.equal(await user.getByRole('button',{name:'Copy user message',exact:true}).count(),1);assert.equal(await user.getByRole('button',{name:'Delete sent prompt',exact:true}).count(),1);
  });
  await scenario('versions stay textual below the icon quartet; saved Groq route can regenerate',async page=>{
    await open(page);const message=page.locator('#message-2');await message.hover();await message.getByRole('button',{name:'Regenerate Response',exact:true}).click();await message.getByText('2 / 2',{exact:true}).waitFor();
    const row=await message.locator('.regeneration-controls').boundingBox(),icon=await message.locator('.regenerate-response-button').boundingBox();assert(row.y>=icon.y+icon.height);assert.equal(await message.getByRole('button',{name:'Previous response version'}).count(),1);
    await page.locator('#model-selector').selectOption('groq:openai/gpt-oss-20b');
    await page.getByRole('radio',{name:'Off',exact:true}).check();await page.locator('#fallback-save').click();
    await page.waitForFunction(()=>!fallbackSaving||document.querySelector('#tarvx-confirm[open]'));
    const confirm=page.getByRole('button',{name:'Save these recipients',exact:true});if(await confirm.isVisible())await confirm.click();
    await page.waitForFunction(()=>!fallbackSaving&&!fallbackDirty);await page.locator('#tools-close').click();
    const b=message.getByRole('button',{name:'Regenerate Response',exact:true});await page.waitForFunction(()=>document.querySelector('.regenerate-response-button').getAttribute('aria-disabled')==='false');assert.equal(await b.getAttribute('title'),'Regenerate Response');await b.click();await message.getByText('3 / 3',{exact:true}).waitFor();assert.match(await message.locator('.ai-model-line').innerText(),/Groq/);
  });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
