/* Browser-native recorder/media APIs mocked; actual CSRF/upload/draft paths exercised. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const main=require('./regeneration.cjs');
main(async({scenario,open,base})=>{
  async function control(page,mode='reset') {
    return page.evaluate(async mode=>(await fetch('/__test__/voice',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode})})).json(),mode);
  }
  async function setup(page,context) {
    await page.addInitScript(()=>{
      const state=window.mockMic={calls:0,stopped:0,recorders:[],error:null,empty:false,oversize:false,format:'webm'};
      function stream(){return {getTracks:()=>[{stop(){state.stopped++;}}]};}
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
        state.calls++;
        if(state.error==='pending')return new Promise(resolve=>{state.resolve=()=>resolve(stream());});
        if(state.error)throw new DOMException('Synthetic microphone failure',state.error);
        return stream();
      }}});
      window.MediaRecorder=class {
        static isTypeSupported(type){return state.format==='webm'&&type.startsWith('audio/webm');}
        constructor(input,options){this.mimeType=options.mimeType;this.state='inactive';state.recorders.push(this);}
        start(){this.state='recording';}
        stop(){
          if(this.state==='inactive')return;this.state='inactive';
          const header=[0x1a,0x45,0xdf,0xa3,...new TextEncoder().encode('webm'+'\0'.repeat(20)+'A_OPUS'),0x1f,0x43,0xb6,0x75,0x81,0x82,...new TextEncoder().encode('audio')];
          const data=new Blob(state.empty?[]:[state.oversize?new Uint8Array(8*1024*1024+1):new Uint8Array(header)],{type:'audio/webm'});
          queueMicrotask(()=>{this.ondataavailable?.({data});this.onstop?.();if(state.duplicate)this.onstop?.();});
        }
      };
      window.mockAudio=[];
      window.Audio=class {constructor(){this.paused=true;window.mockAudio.push(this);}play(){this.paused=false;return Promise.resolve();}pause(){this.paused=true;}removeAttribute(){this.src='';}load(){}};
    });
    await open(page,context);await control(page);await page.reload();
    await page.waitForFunction(()=>!document.querySelector('#voice-start').disabled);
  }
  const status=page=>page.locator('#voice-status');
  async function start(page){await page.locator('#voice-start').focus();await page.keyboard.press('Enter');await page.locator('#voice-stop').waitFor();}
  async function finish(page){await page.locator('#voice-stop').click();await page.waitForFunction(()=>document.querySelector('#voice-cancel').hidden);}
  await scenario('idle microphone only; Settings owns mode selection without microphone permission',async(page,context)=>{
    await setup(page,context);
    assert.equal(await page.locator('#voice-start').isVisible(),true);
    assert.equal(await page.locator('#voice-panel').isVisible(),false);
    assert.equal(await page.locator('.voice-input button:visible').count(),1);
    assert.equal(await page.locator('#voice-settings-toggle').count(),0);
    assert.equal(await page.locator('#prompt-form #voice-mode').count(),0);
    await page.locator('#account-trigger').click();await page.locator('#settings-launcher').click();
    assert.equal(await page.locator('#account-menu').isVisible(),false);
    assert.equal(await page.locator('#settings-dialog').evaluate(n=>n.matches(':modal')),true);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'voice-mode');
    await page.locator('#voice-mode').selectOption('accuracy');
    await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-close');
    await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'voice-mode');
    await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>document.activeElement.id),'account-trigger');
    assert.equal(await page.evaluate(()=>window.mockMic.calls),0);
    await page.locator('#account-trigger').click();await page.locator('#settings-launcher').click();
    assert.equal(await page.locator('#voice-mode').inputValue(),'accuracy');
    await page.locator('#settings-close').click();
    await start(page);await finish(page);assert.equal((await control(page,'inspect')).requests[0].mode,'accuracy');
    await page.locator('#voice-dismiss').click();assert.equal(await page.locator('#voice-panel').isVisible(),false);
  });
  await scenario('inline transcription keeps Cancel accessible when typing outside voice controls',async(page,context)=>{
    await setup(page,context);await control(page,'delay');await start(page);
    assert.equal(await page.locator('#voice-mode').isDisabled(),true);
    assert.equal(await page.locator('#settings-launcher').isDisabled(),true);
    assert.equal(await page.locator('#voice-panel').evaluate(n=>getComputedStyle(n).position),'static');
    await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));
    await page.locator('#prompt-input').fill('Keep typed draft');
    assert.equal(await page.locator('#voice-cancel').isVisible(),true);
    await page.locator('#voice-cancel').focus();await page.keyboard.press('Escape');await control(page,'release');
    await page.waitForFunction(()=>!document.querySelector('#voice-start').disabled);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep typed draft');
    assert.equal(await page.locator('#voice-preview').isVisible(),false);
  });
  await scenario('definitive personal audio rejection permits one active browser acknowledgement only',async(page,context)=>{
    await setup(page,context);let requests=0;
    await page.route('**/audio/transcribe',async route=>{
      requests++;if(requests===1)return route.fulfill({status:403,json:{error:'Definitive permission denial',audio_fallback:'synthetic-action-token'}});
      assert.match(route.request().postData(),/synthetic-action-token/);
      return route.fulfill({json:{text:'Fallback transcript',model_used:'whisper-large-v3-turbo'}});
    });
    await start(page);await finish(page);assert.equal(requests,2);assert.equal(await page.locator('#prompt-input').inputValue(),'Fallback transcript');
  });
  await scenario('Cancel before definitive audio rejection cannot acknowledge fallback',async(page,context)=>{
    await setup(page,context);let requests=0,release,arrive;const arrived=new Promise(r=>arrive=r),gate=new Promise(r=>release=r);
    await page.route('**/audio/transcribe',async route=>{requests++;arrive();await gate;await route.fulfill({status:403,json:{audio_fallback:'synthetic-action-token'}}).catch(()=>{});});
    await start(page);await page.locator('#voice-stop').click();await arrived;await page.locator('#voice-cancel').click();release();await page.waitForTimeout(100);assert.equal(requests,1);assert.equal(await page.locator('#prompt-input').inputValue(),'');
  });
  for(const [mode,model] of [['auto','whisper-large-v3-turbo'],['fast','whisper-large-v3-turbo'],['accuracy','whisper-large-v3']])await scenario(mode+' recording appends editable text, saves draft and never sends chat automatically',async(page,context)=>{
    await setup(page,context);await page.locator('#account-trigger').click();await page.locator('#settings-launcher').click();
    await page.locator('#voice-mode').selectOption(mode);await page.locator('#settings-close').click();await page.locator('#prompt-input').fill('Typed first');
    assert.equal(await page.evaluate(()=>window.mockMic.calls),0);const before=await page.locator('.message').count();let sends=0;
    page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/')sends++;});
    await start(page);await page.locator('#voice-start').evaluate(n=>{n.click();n.click();});assert.equal(await page.evaluate(()=>window.mockMic.calls),1);
    await finish(page);assert.equal(await page.locator('#prompt-input').inputValue(),'Typed first\nA synthetic transcript');
    assert.equal(sends,0);assert.equal(await page.locator('.message').count(),before);assert.equal((await control(page,'inspect')).calls,1);
    assert.equal((await control(page,'inspect')).requests[0].mode,mode);assert.equal(await page.evaluate(()=>window.mockMic.stopped),1);
    await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),'Typed first\nA synthetic transcript');
  });
  await scenario('Cancel discards recording without upload and releases mic; recorder can be used again',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Keep draft');await start(page);await page.locator('#voice-cancel').click();
    assert.equal((await control(page,'inspect')).calls,0);assert.equal(await page.evaluate(()=>window.mockMic.stopped),1);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep draft');
    await start(page);await finish(page);assert.equal((await control(page,'inspect')).calls,1);
  });
  for(const error of ['NotAllowedError','NotFoundError','NotReadableError'])await scenario(error+' microphone error is safe and never uploads',async(page,context)=>{
    await setup(page,context);await page.evaluate(error=>window.mockMic.error=error,error);await page.locator('#voice-start').click();
    await page.waitForFunction(()=>!document.querySelector('#voice-start').disabled);assert.equal((await control(page,'inspect')).calls,0);
    assert.match(await status(page).innerText(),/microphone/i);
  });
  for(const kind of ['api','format'])await scenario('unsupported microphone '+kind+' explains browser requirements without permission request',async(page,context)=>{
    await setup(page,context);await page.evaluate(kind=>{if(kind==='api')window.MediaRecorder=undefined;else window.mockMic.format='none';},kind);
    await page.locator('#voice-start').click();assert.equal(await page.evaluate(()=>window.mockMic.calls),0);assert.match(await status(page).innerText(),/browser/i);
  });
  await scenario('cancel while permission is pending ignores late stream and releases its track',async(page,context)=>{
    await setup(page,context);await page.evaluate(()=>window.mockMic.error='pending');await page.locator('#voice-start').click();await page.locator('#voice-cancel').waitFor();
    await page.locator('#voice-cancel').click();await page.evaluate(()=>window.mockMic.resolve());
    await page.waitForFunction(()=>window.mockMic.stopped===1);assert.equal((await control(page,'inspect')).calls,0);
  });
  await scenario('typing and ABA edits during transcription preserve draft and require explicit preview insertion',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Original');await control(page,'delay');await start(page);await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));
    await page.locator('#prompt-input').fill('New draft');await page.locator('#prompt-input').fill('Original');await control(page,'release');
    await page.locator('#voice-preview').waitFor();assert.equal(await page.locator('#prompt-input').inputValue(),'Original');
    assert.equal(await page.locator('#voice-start').isDisabled(),true);
    await page.locator('#voice-discard').focus();await page.keyboard.press('Escape');
    assert.equal(await page.locator('#voice-preview').isVisible(),true);
    await page.locator('#voice-insert').click();assert.equal(await page.locator('#prompt-input').inputValue(),'Original\nA synthetic transcript');assert.equal((await control(page,'inspect')).calls,1);
  });
  await scenario('conflicting editor holds returned transcript in preview until composer is safe',async(page,context)=>{
    await setup(page,context);await control(page,'delay');await start(page);await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));
    await page.evaluate(()=>{const editor=document.createElement('div');editor.className='exchange-editor';document.querySelector('.chat').append(editor);});
    await control(page,'release');await page.locator('#voice-preview').waitFor();assert.equal(await page.locator('#voice-insert').isDisabled(),true);
    await page.evaluate(()=>document.querySelector('.exchange-editor').remove());await page.waitForFunction(()=>!document.querySelector('#voice-insert').disabled);
    await page.locator('#voice-insert').click();assert.equal(await page.locator('#prompt-input').inputValue(),'A synthetic transcript');
  });
  await scenario('manual chat send during transcription causes preview rather than a late composer overwrite',async(page,context)=>{
    await setup(page,context);await control(page,'delay');await start(page);await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));
    await page.locator('#prompt-input').fill('Manual prompt');await page.locator('#send-button').click();await page.waitForFunction(()=>!isRequestInProgress);
    await control(page,'release');await page.locator('#voice-preview').waitFor();assert.equal(await page.locator('#prompt-input').inputValue(),'');
    assert.equal(await page.locator('.user-message').count(),2);assert.equal((await control(page,'inspect')).calls,1);
  });
  await scenario('navigation during pending transcription cannot write into the destination draft',async(page,context)=>{
    await setup(page,context);await control(page,'delay');await start(page);await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));
    await page.goto(base+'/');await page.locator('#prompt-input').fill('Destination draft');await control(page,'release');
    await page.waitForFunction(async()=>{const r=await fetch('/__test__/voice',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'inspect'})});return !(await r.json()).waiting;});
    assert.equal(await page.locator('#prompt-input').inputValue(),'Destination draft');assert.equal(await page.locator('#voice-preview').isVisible(),false);
  });
  await scenario('prompt cap never truncates transcript or draft and preview remains discardable',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('x'.repeat(32000));await start(page);await finish(page);
    await page.locator('#voice-preview').waitFor();assert.equal(await page.locator('#voice-insert').isDisabled(),true);assert.equal((await page.locator('#prompt-input').inputValue()).length,32000);
    assert.match(await status(page).innerText(),/32,000/);
    await page.locator('#voice-discard').click();assert.equal(await page.locator('#voice-preview').isVisible(),false);
  });
  await scenario('literal HTML/multilingual transcript stays plain editable text without translation or execution',async(page,context)=>{
    await setup(page,context);await control(page,'markup');await start(page);await finish(page);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Voice <b>text</b> வணக்கம்');assert.equal(await page.locator('#prompt-input b').count(),0);
  });
  for(const failure of ['missing','quota','silence','unknown','malformed'])await scenario(failure+' transcription error keeps draft, stops mic and never retries',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Draft stays');await control(page,failure);await start(page);await finish(page);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Draft stays');assert.equal((await control(page,'inspect')).calls,failure==='missing'?0:1);
    assert.equal(await page.evaluate(()=>window.mockMic.stopped),1);assert.equal(await page.locator('#voice-preview').isVisible(),false);
  });
  for(const kind of ['empty','oversize'])await scenario(kind+' local recording is discarded before uploading',async(page,context)=>{
    await setup(page,context);await page.evaluate(kind=>window.mockMic[kind]=true,kind);await start(page);await finish(page);
    assert.equal((await control(page,'inspect')).calls,0);assert.equal(await page.evaluate(()=>window.mockMic.stopped),1);
  });
  await scenario('duplicate recorder stop events cannot upload twice',async(page,context)=>{
    await setup(page,context);await page.evaluate(()=>window.mockMic.duplicate=true);await start(page);await finish(page);assert.equal((await control(page,'inspect')).calls,1);
  });
  await scenario('60-second capture cap stops tracks and transcribes once',async(page,context)=>{
    await setup(page,context);await page.clock.install();await start(page);await page.clock.fastForward(61000);
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcript added'));
    assert.equal((await control(page,'inspect')).calls,1);assert.equal(await page.evaluate(()=>window.mockMic.stopped),1);
  });
  await scenario('Cancel during pending upload aborts locally; late response never overwrites draft',async(page,context)=>{
    await setup(page,context);await control(page,'delay');await start(page);await page.locator('#voice-stop').click();
    await page.waitForFunction(()=>document.querySelector('#voice-status').textContent.startsWith('Transcribing'));await page.locator('#voice-cancel').click();
    await page.locator('#prompt-input').fill('After cancel');await control(page,'release');
    await page.waitForFunction(async()=>{const r=await fetch('/__test__/voice',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'inspect'})});return !(await r.json()).waiting;});
    assert.equal(await page.locator('#prompt-input').inputValue(),'After cancel');assert.equal(await page.locator('#voice-preview').isVisible(),false);
  });
  await scenario('starting recording stops Read Aloud and prevents playback feedback',async(page,context)=>{
    await setup(page,context);await page.getByRole('button',{name:'Read aloud',exact:true}).focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.mockAudio.some(a=>!a.paused));await start(page);
    assert.equal(await page.evaluate(()=>window.mockAudio.every(a=>a.paused)),true);
    await page.getByRole('button',{name:'Read aloud',exact:true}).evaluate(n=>n.click());assert.equal(await page.evaluate(()=>window.mockAudio.every(a=>a.paused)),true);
    await page.locator('#voice-cancel').click();
  });
  await scenario('conversation navigation during recording discards audio and keeps saved draft',async(page,context)=>{
    await setup(page,context);await page.locator('#prompt-input').fill('Saved draft');await start(page);await page.goto(base+'/');
    assert.equal((await control(page,'inspect')).calls,0);assert.equal(await page.locator('#voice-stop').isVisible(),false);
    await page.goto(base+'/?conversation_id=1');assert.equal(await page.locator('#prompt-input').inputValue(),'Saved draft');
  });
  for(const theme of ['tarvx','dark','light','espresso','aqua','forest','plum'])for(const width of [1366,320,390])await scenario(theme+' compact voice controls fit '+width+'px with keyboard recording',async(page,context)=>{
    await setup(page,context);await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    if(width<=700)await page.locator('#sidebar-toggle').click();
    await page.locator('#account-trigger').click();await page.locator('#settings-launcher').click();
    const settingsBox=await page.locator('#settings-dialog').boundingBox();
    assert(settingsBox.x>=0&&settingsBox.x+settingsBox.width<=width+1);
    await page.locator('#settings-close').click();
    if(width<=700)await page.locator('#sidebar-toggle').click();
    await start(page);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    const bounds=await page.locator('.prompt-composer').boundingBox(),panel=await page.locator('#voice-panel').boundingBox();
    assert(panel.x>=bounds.x&&panel.x+panel.width<=bounds.x+bounds.width+1);
    assert(panel.y>=bounds.y&&panel.y+panel.height<=bounds.y+bounds.height+1);
    for(const id of ['voice-stop','voice-cancel']){const b=await page.locator('#'+id).boundingBox();assert(b.x>=0&&b.x+b.width<=width+1);}
    if(process.env.VOICE_SCREENSHOT_DIR&&['tarvx','light'].includes(theme))await page.screenshot({path:path.join(process.env.VOICE_SCREENSHOT_DIR,theme+'-'+width+'.png'),fullPage:true});
    await page.locator('#voice-cancel').click();assert.equal((await control(page,'inspect')).calls,0);
  },{viewport:{width,height:844}});
},{voice:true,speech:true,groq:true}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
