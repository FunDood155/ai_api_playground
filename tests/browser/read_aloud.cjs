/* Real UI + owned routes, synthetic WAV/provider and media APIs; no external calls. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const main=require('./regeneration.cjs');
main(async({scenario,open})=>{
  async function control(page,mode='reset') {
    return page.evaluate(async mode=>(await fetch('/__test__/speech',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode})})).json(),mode);
  }
  async function setup(page,context,mode='reset') {
    await page.addInitScript(()=>{
      window.mockAudio=[];window.revokedAudio=[];
      const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=url=>{window.revokedAudio.push(url);revoke(url);};
      window.Audio=class {
        constructor(){this.paused=true;window.mockAudio.push(this);}
        play(){this.paused=false;return Promise.resolve();}
        pause(){this.paused=true;}
        removeAttribute(){this.src='';}
        load(){}
      };
    });
    await open(page,context);await control(page);if(mode!=='reset')await control(page,mode);
    await page.reload();await page.getByRole('button',{name:'Read Aloud',exact:true}).first().waitFor();
  }
  const status=page=>page.locator('.read-aloud-status').last();
  async function play(page,index=0) {
    const button=page.getByRole('button',{name:'Read Aloud',exact:true}).nth(index);
    assert.equal((await button.textContent()).trim(),'');assert.equal(await button.getAttribute('title'),'Read Aloud');assert.equal(await button.locator('svg[aria-hidden=true]').count(),1);
    await button.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>[...document.querySelectorAll('.read-aloud-status')].some(n=>n.textContent.startsWith('Playing')));
  }
  async function selectSpan(page) {
    await page.locator('.ai-response').evaluate(response=>{
      const range=document.createRange();
      range.setStart(response.querySelector('a').firstChild,2);
      range.setEnd(response.querySelector('code').firstChild,3);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    const button=page.getByRole('button',{name:'Read selected text',exact:true});
    await button.waitFor();
    return button;
  }
  for(const [theme,width] of [['graphite',1366],['porcelain',390],['dark',320],['espresso',1366],['forest',390],['plum',320]]) {
    await scenario('selected speech preserves the exact saved span and controls in '+theme,async(page,context)=>{
      await setup(page,context,'selection');
      await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
      const button=await selectSpan(page), box=await button.boundingBox();
      assert(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=844);
      assert.equal((await control(page,'inspect')).calls,0);
      if(process.env.PATCH_SCREENSHOTS&&['graphite','porcelain'].includes(theme))
        await page.screenshot({path:path.join(process.env.PATCH_SCREENSHOTS,'Selected-speech-'+theme+'.png')});
      if(width===1366){await page.keyboard.press('Alt+Shift+R');assert(await button.evaluate(n=>n===document.activeElement));await page.keyboard.press('Enter');}
      else await button.tap();
      await page.getByText('Playing 1 / 1',{exact:true}).waitFor();
      assert.deepEqual((await control(page,'inspect')).chunks,['peat phrase with a_b']);
      await page.getByRole('button',{name:'Pause',exact:true}).click();
      await page.getByRole('button',{name:'Resume',exact:true}).click();
      await page.getByRole('button',{name:'Stop',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.mockAudio.at(-1).paused),true);
      await play(page);
      assert.match((await control(page,'inspect')).chunks.at(-1),/Café.*notes.*First repeat phrase/);
    },{viewport:{width,height:844},hasTouch:width<700,isMobile:width<700});
  }
  await scenario('selected speech dismisses on Escape, scroll and replacement and rejects mixed selection',async(page,context)=>{
    await setup(page,context,'selection');
    const button=await selectSpan(page);
    await page.keyboard.press('Escape');await button.waitFor({state:'hidden'});
    await selectSpan(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('scroll')));
    await button.waitFor({state:'hidden'});
    await page.evaluate(()=>{
      const range=document.createRange();
      range.setStartBefore(document.querySelector('.user-message'));
      range.setEndAfter(document.querySelector('.ai-response'));
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    assert(await button.isHidden());
    await selectSpan(page);
    await page.locator('#message-2').hover();
    await page.getByRole('button',{name:'Regenerate Response',exact:true}).click();
    await button.waitFor({state:'hidden'});
    assert.equal((await control(page,'inspect')).calls,0);
  });
  await scenario('oversized selected speech is explained without posting a speech request',async(page,context)=>{
    await setup(page,context,'long');
    await page.locator('.ai-response').evaluate(response=>getSelection().selectAllChildren(response));
    await page.getByText('Select up to 3,000 characters.',{exact:true}).waitFor();
    assert(await page.getByRole('button',{name:'Read selected text',exact:true}).isHidden());
    assert.equal((await control(page,'inspect')).calls,0);
  });
  await scenario('definitive speech rejection needs one active browser acknowledgement before app audio',async(page,context)=>{
    await setup(page,context);let requests=0;
    await page.route('**/read-aloud',async route=>{
      const data=route.request().postDataJSON();if(!data.playback_id)return route.continue();
      requests++;if(requests===1)return route.fulfill({status:403,json:{audio_fallback:true}});
      assert.equal(data.app_fallback,true);delete data.app_fallback;
      // Browser handshake mock only; server entitlement/source binding has unit coverage.
      return route.continue({postData:JSON.stringify(data)});
    });
    await play(page);assert.equal(requests,2);assert.equal((await control(page,'inspect')).calls,1);
  });
  await scenario('Stop before definitive speech rejection never acknowledges app fallback',async(page,context)=>{
    await setup(page,context);let requests=0,release,arrive;const arrived=new Promise(r=>arrive=r),gate=new Promise(r=>release=r);
    await page.route('**/read-aloud',async route=>{if(!route.request().postDataJSON().playback_id)return route.continue();requests++;arrive();await gate;await route.fulfill({status:403,json:{audio_fallback:true}}).catch(()=>{});});
    await page.getByRole('button',{name:'Read Aloud',exact:true}).focus();await page.keyboard.press('Enter');await arrived;await page.getByRole('button',{name:'Stop',exact:true}).click();release();await page.waitForTimeout(100);assert.equal(requests,1);assert.equal((await control(page,'inspect')).calls,0);
  });
  await scenario('Gemini Read aloud is user-triggered, deduplicated, keyboard accessible, pausable and memory-only',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Keep my unsent draft');
    assert.equal((await control(page,'inspect')).calls,0);
    await play(page);assert.equal((await control(page,'inspect')).calls,1);
    await page.getByRole('button',{name:'Read Aloud',exact:true}).evaluate(n=>{n.click();n.click();});
    assert.equal((await control(page,'inspect')).calls,1);
    await page.getByRole('button',{name:'Pause',exact:true}).click();assert.equal(await status(page).innerText(),'Paused.');
    await page.getByRole('button',{name:'Resume',exact:true}).click();assert.match(await status(page).innerText(),/^Playing/);
    await page.evaluate(()=>window.mockAudio.at(-1).onended());await page.getByText('Finished.',{exact:true}).waitFor();
    await status(page).waitFor({state:'hidden',timeout:5000});
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep my unsent draft');
    assert.equal(await page.locator('.message').count(),2);assert.equal(await page.evaluate(()=>window.revokedAudio.length),1);
  });
  await scenario('medium reply requests next chunk only after ended and Stop prevents further requests',async(page,context)=>{
    await setup(page,context,'medium');await play(page);
    const first=await control(page,'inspect');assert.equal(first.calls,1);assert(first.chunks[0].length<=200);
    await page.evaluate(()=>window.mockAudio.at(-1).onended());
    await page.waitForFunction(()=>document.querySelector('.read-aloud-status').textContent.startsWith('Playing 2'));
    assert.equal((await control(page,'inspect')).calls,2);
    await page.getByRole('button',{name:'Stop',exact:true}).click();assert.match(await status(page).innerText(),/^Stopped/);
    assert.equal(await page.evaluate(()=>window.mockAudio.at(-1).paused),true);assert.equal((await control(page,'inspect')).calls,2);
  });
  await scenario('stopped status clears and stale dismissal cannot hide restarted playback',async(page,context)=>{
    await setup(page,context);await page.clock.install();await play(page);
    const stop=page.getByRole('button',{name:'Stop',exact:true});
    await stop.click();await page.clock.fastForward(3001);assert.equal(await status(page).isVisible(),false);
    await play(page);await stop.click();await play(page);await page.clock.fastForward(8100);
    assert.match(await status(page).innerText(),/^Playing/);assert.equal(await stop.isVisible(),true);
  });
  for(const mode of ['missing','quota','unknown','long','mixed'])await scenario(mode+' speech failure is explicit and never retried or sent to chat',async(page,context)=>{
    await setup(page,context,mode);const before=await page.locator('.message').count();
    await page.getByRole('button',{name:'Read Aloud',exact:true}).focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('.read-aloud-status').textContent.startsWith('Failed:'));
    const inspect=await control(page,'inspect');assert.equal(inspect.calls,['quota','unknown'].includes(mode)?1:0);
    assert.equal(await page.locator('.message').count(),before);
    if(mode==='unknown')await status(page).waitFor({state:'hidden',timeout:10000});
    if(mode==='long')assert.match(await status(page).innerText(),/3,000/);
    if(mode==='mixed')assert.match(await status(page).innerText(),/English/);
  });
  await scenario('Stop aborts a held request and stale completion cannot begin audio or another chunk',async(page,context)=>{
    await setup(page,context,'medium');await control(page,'delay');
    await page.getByRole('button',{name:'Read Aloud',exact:true}).focus();await page.keyboard.press('Enter');
    await page.waitForFunction(async()=>{const r=await fetch('/__test__/speech',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'inspect'})});return (await r.json()).waiting;});
    await page.locator('#prompt-input').focus();await page.mouse.move(0,0);assert.equal(await page.locator('.read-aloud-button').evaluate(e=>getComputedStyle(e).opacity),'1');await page.getByRole('button',{name:'Stop',exact:true}).click();await control(page,'release');
    await page.waitForFunction(async()=>{const r=await fetch('/__test__/speech',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'inspect'})});return !(await r.json()).waiting;});
    assert.match(await status(page).innerText(),/^Stopped/);assert.equal((await control(page,'inspect')).calls,1);
    assert.equal(await page.evaluate(()=>window.mockAudio.every(a=>a.paused)),true);
  });
  await scenario('selecting a regenerated version stops audio and reads only the new effective reply',async(page,context)=>{
    await setup(page,context);await play(page);
    const reply=page.locator('#message-2');await reply.hover();await reply.getByRole('button',{name:'Regenerate Response',exact:true}).click();
    await reply.getByText('2 / 2',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('.read-aloud-status').textContent.startsWith('Stopped: response'));
    await play(page);assert.equal((await control(page,'inspect')).chunks.at(-1),'Synthetic browser reply');
    await reply.getByRole('button',{name:'Previous response version'}).click();
    await page.waitForFunction(()=>document.querySelector('.read-aloud-status').textContent.startsWith('Stopped: response'));
  });
  await scenario('starting a second reply stops the first; deleting the active exchange releases audio',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Another turn');await page.locator('#send-button').click();
    await page.getByRole('button',{name:'Read Aloud',exact:true}).nth(1).waitFor();
    await play(page,0);await play(page,1);
    assert.equal(await page.evaluate(()=>window.mockAudio.filter(a=>!a.paused).length),1);
    const last=page.locator('.user-message').last();await last.hover();await last.getByRole('button',{name:'Delete sent prompt'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();
    await page.waitForFunction(()=>window.mockAudio.every(a=>a.paused));
  });
  for(const model of ['groq:openai/gpt-oss-20b','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b'])await scenario(model+' newly generated reply has independent Orpheus Read aloud without changing model or draft',async(page,context)=>{
    await setup(page,context);await page.locator('#model-selector').selectOption(model);await page.waitForFunction(id=>!modelSaving && chatPageConfig.globalRouting.primary===id,model);
    await page.locator('#prompt-input').fill('Groq turn');await page.locator('#send-button').click();await page.waitForFunction(()=>!isRequestInProgress);
    await page.getByRole('button',{name:'Read Aloud',exact:true}).nth(1).waitFor();await page.locator('#prompt-input').fill('Untouched draft');
    await play(page,1);assert.equal((await control(page,'inspect')).chunks.at(-1),'Synthetic Groq reply');
    assert.equal(await page.locator('#model-selector').inputValue(),model);assert.equal(await page.locator('#prompt-input').inputValue(),'Untouched draft');
    await page.reload();assert.equal(await page.getByRole('button',{name:'Read Aloud',exact:true}).count(),2);
    assert.equal((await control(page,'inspect')).calls,1);
  });
  for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const touch of [false,true])await scenario(theme+' Read aloud action aligns and supports '+(touch?'touch':'desktop hover and focus'),async(page,context)=>{
    await setup(page,context);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    const message=page.locator('#message-2'),button=message.locator('.read-aloud-button'),copy=message.locator('.copy-message-button');
    await page.locator('#prompt-input').focus();await page.mouse.move(0,0);
    assert.equal(await button.evaluate(e=>e.parentElement.classList.contains('ai-message-actions')),true);
    assert.equal(await button.evaluate(e=>getComputedStyle(e).opacity),touch?'1':'0');
    const before=await button.boundingBox();if(!touch){await message.hover();assert.equal(await button.evaluate(e=>getComputedStyle(e).opacity),'1');await page.mouse.move(0,0);await button.focus();assert.equal(await button.evaluate(e=>getComputedStyle(e).opacity),'1');}
    const after=await button.boundingBox();assert(Math.abs(before.height-after.height)<1);assert(Math.abs(before.y-after.y)<1);
    const cb=await copy.boundingBox();assert(Math.abs((after.y+after.height/2)-(cb.y+cb.height/2))<2);assert.equal(after.height,touch?44:32);
    await play(page);await page.locator('#prompt-input').focus();await page.mouse.move(0,0);assert.equal(await button.evaluate(e=>getComputedStyle(e).opacity),'1');assert.equal(await page.getByRole('button',{name:'Pause',exact:true}).isVisible(),true);
    await page.getByRole('button',{name:'Pause',exact:true}).click();await page.locator('#prompt-input').focus();assert.equal(await page.getByRole('button',{name:'Resume',exact:true}).isVisible(),true);
    await page.evaluate(()=>window.mockAudio.at(-1).onerror());await page.waitForFunction(()=>document.querySelector('.read-aloud-status').textContent.startsWith('Failed:'));await page.locator('#prompt-input').focus();assert.equal(await page.locator('.read-aloud-panel').isVisible(),true);assert.equal(await button.evaluate(e=>getComputedStyle(e).opacity),'1');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  },{viewport:{width:touch?390:1366,height:844},hasTouch:touch,isMobile:touch});
  for(const theme of ['graphite','porcelain','dark','espresso','forest','plum'])for(const width of [1366,320,390])await scenario(theme+' Read aloud controls fit '+width+'px with focus and draft preserved',async(page,context)=>{
    await setup(page,context);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    await page.locator('#prompt-input').fill('My draft');await play(page);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    const box=await page.getByRole('button',{name:'Read Aloud',exact:true}).boundingBox();assert(box.x>=0&&box.x+box.width<=width+1);
    assert.equal(await page.locator('#prompt-input').inputValue(),'My draft');
    if(process.env.SPEECH_SCREENSHOT_DIR&&['graphite','porcelain'].includes(theme))await page.screenshot({path:path.join(process.env.SPEECH_SCREENSHOT_DIR,theme+'-'+width+'.png'),fullPage:true});
  },{viewport:{width,height:844}});
},{speech:true,groq:true}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
