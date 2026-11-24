/* MODEL_03: missing identity must never be guessed from saved history. Offline fakes only. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({regeneration:true,run:async({scenario,login,base})=>{
  async function open(page){await login(page,true);}
  async function checkHint(page){
    const hint=page.locator('.existing-recovery-status[role="status"]');
    assert.equal(await hint.isVisible(),true);
    assert.equal(await hint.textContent(),'Previous send unconfirmed. Refresh to review, or start a new chat.');
    const link=hint.getByRole('link',{name:'start a new chat',exact:true});
    assert.equal(await link.getAttribute('href'),'/new-chat');
    return link;
  }
  async function seed(page){
    await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:1',JSON.stringify({id:'1',text:'Independent newer draft',submitted:'Original uncertain request',unknown:true})));
    await page.reload();await page.locator('.existing-chat-recovery').waitFor();
  }
  for(const mode of ['clean','cancel','foreign','stale','blocked-second','draft-changed','storage-denied']){
    await scenario('Resume keeps recovery scoped and fails closed: '+mode,async page=>{
      await open(page);
      await seed(page);
      let checks=0,posts=0;
      page.on('request',request=>{if(request.method()==='POST')posts++;});
      await page.route('**/conversation/1/recovery-readiness',async route=>{
        checks++;
        assert.equal(route.request().method(),'GET');
        assert.ok(route.request().headers()['x-csrf-token']);
        const blocked=mode==='blocked-second'&&checks===2;
        await route.fulfill({json:{
          state:blocked?'blocked':'clear_of_known_blocks',
          user_id:mode==='foreign'?'2':'1',conversation_id:'1',
          pending_send:blocked,unresolved_regeneration:false,
          checked_at:new Date(Date.now()-(mode==='stale'?60000:0)).toISOString()
        }});
      });
      await page.waitForFunction(()=>window.tarvxExistingRecoveryReady?.('1')===true);
      await page.getByRole('button',{name:'Close notice',exact:true}).click();
      const resume=page.locator('.existing-recovery-panel').getByRole('button',{name:'Resume chat',exact:true});
      await resume.click();
      const dialog=page.getByRole('dialog',{name:'Resume this chat?'});
      if(mode==='foreign'||mode==='stale') {
        await page.getByText("Can't verify chat status right now. Try again.",{exact:true}).waitFor();
        assert.equal(await dialog.count(),0);
      } else {
        await dialog.waitFor();
        if(mode==='draft-changed') {
          await page.locator('#prompt-input').evaluate(input=>{
            input.value='Draft changed during confirmation';
            input.dispatchEvent(new Event('input',{bubbles:true}));
          });
        }
        if(mode==='storage-denied') {
          await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new Error('Storage denied');};});
        }
        await dialog.getByRole('button',{name:mode==='cancel'?'Cancel':'Resume chat',exact:true}).click();
        if(mode==='clean') {
          await resume.waitFor({state:'detached'});
          await page.waitForFunction(()=>!document.getElementById('send-button').disabled);
          await page.reload();
          await page.waitForFunction(()=>!document.getElementById('send-button').disabled);
          assert.equal(await resume.count(),0);
        } else {
          await page.waitForFunction(()=>!document.querySelector('.existing-recovery-panel button').disabled);
          assert.equal(await dialog.count(),0);
        }
      }
      const record=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:1')));
      assert.equal(record.unknown,mode!=='clean');
      if(mode!=='clean')assert.equal(record.submitted,'Original uncertain request');
      assert.equal(await page.locator('#send-button').isDisabled(),mode!=='clean');
      assert.equal(await page.locator('#prompt-input').inputValue(),
        mode==='draft-changed'?'Draft changed during confirmation':'Independent newer draft');
      assert.equal(checks,['clean','blocked-second','storage-denied'].includes(mode)?2:1);
      assert.equal(posts,0);
    });
  }
  await scenario('existing saved reply with lost acknowledgment remains honest and cannot duplicate without request identity',async(page,context)=>{
    await open(page);let arrived,release,saved,posts=0;
    const started=new Promise(r=>{arrived=r;}),gate=new Promise(r=>{release=r;});
    await page.route(base+'/',async route=>{
      if(route.request().method()!=='POST')return route.continue();posts++;
      const result=await route.fetch();saved=await result.json();arrived();await gate;try{await route.abort();}catch(_){}
    });
    try {
      const original='One saved exchange with lost acknowledgment';await page.locator('#prompt-input').fill(original);await page.locator('#prompt-input').press('Enter');await started;
      assert.equal(saved.outcome,'saved');assert(saved.user_message_id);assert.equal(String(saved.conversation_id),'1');
      await page.locator('#prompt-input').fill('Distinct newer unsent draft');
      await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
      await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
      release();await page.locator('.existing-chat-recovery').waitFor();await page.waitForFunction(()=>!isRequestInProgress);
      assert.equal(await page.locator('.existing-chat-recovery').count(),1);
      await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'Refresh chat',exact:true}).click()]);
      // Canonical saved IDs are known to the fake backend/test, NOT acknowledged to this client.
      assert.equal(await page.locator('#message-'+saved.user_message_id+' > p').textContent(),original);
      assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Try again',exact:true}).count(),0);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Distinct newer unsent draft');
      assert.equal(await page.locator('.existing-chat-recovery').count(),0);
      await checkHint(page);
      const record=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:1')));assert.equal(record.unknown,true);assert.equal(record.submitted,original);assert.equal(record.noticeDismissed,true);
      for(let reload=0;reload<2;reload++){
        await page.reload();
        assert.equal(await page.locator('.existing-chat-recovery').count(),0);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal(await page.locator('#prompt-input').inputValue(),'Distinct newer unsent draft');
      }
      await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});assert.equal(posts,1);
    } finally {release();}
  });
  await scenario('reload during send and Close preserve the draft and lock across repeated reloads',async page=>{
    await open(page);
    let arrive,release,posts=0;
    const started=new Promise(resolve=>{arrive=resolve;}),gate=new Promise(resolve=>{release=resolve;});
    await page.route(base+'/',async route=>{
      if(route.request().method()!=='POST')return route.continue();
      posts++;arrive();await gate;try{await route.abort();}catch(_){}
    });
    try {
      await page.locator('#prompt-input').fill('Original interrupted request');
      await page.locator('#prompt-input').press('Enter');await started;
      await page.reload();
      await page.getByRole('button',{name:'Close notice',exact:true}).click();
      assert.equal(await page.locator('.existing-chat-recovery').count(),0);
      await checkHint(page);
      await page.locator('#prompt-input').fill('Newer draft after closing');
      for(let reload=0;reload<2;reload++){
        await page.reload();
        assert.equal(await page.locator('.existing-chat-recovery').count(),0);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal(await page.locator('#prompt-input').inputValue(),'Newer draft after closing');
      }
      const record=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:1')));
      assert.equal(record.unknown,true);assert.equal(record.submitted,'Original interrupted request');
      await page.locator('#prompt-form').evaluate(form=>form.requestSubmit());
      assert.equal(posts,1);
      const originalUrl=page.url();
      const link=await checkHint(page);
      for(const width of [1280,390,320]){
        await page.setViewportSize({width,height:800});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        await checkHint(page);
      }
      await link.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.equal(await link.evaluate(anchor=>anchor===document.activeElement),true);
      await Promise.all([page.waitForURL(base+'/'),page.keyboard.press('Enter')]);
      assert.equal(await page.locator('#conversation-id').inputValue(),'');
      await page.goto(originalUrl);
      await checkHint(page);
      assert.equal(await page.locator('#send-button').isDisabled(),true);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Newer draft after closing');
      assert.equal(posts,1);
    } finally {release();}
  });
  await scenario('departed existing send ignores a late acknowledgment and restores the newer protected draft',async page=>{
    await open(page);let arrived,release,posts=0;const started=new Promise(r=>{arrived=r;}),gate=new Promise(r=>{release=r;});
    await page.route(base+'/',async route=>{
      if(route.request().method()!=='POST')return route.continue();posts++;arrived();await gate;
      return route.fulfill({status:200,json:{outcome:'saved',conversation_id:1,ai_message:'Late synthetic answer',user_message_id:'98'}});
    });
    try {
      await page.locator('#prompt-input').fill('Original departed request');await page.locator('#prompt-input').press('Enter');await started;
      await page.evaluate(()=>{
        window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
        const key='chat-draft-v1:1:1',record=JSON.parse(sessionStorage.getItem(key));record.text='Newer document draft';sessionStorage.setItem(key,JSON.stringify(record));
      });
      const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===base+'/');release();await response;await page.waitForTimeout(50);
      assert.equal(await page.getByText('Late synthetic answer',{exact:true}).count(),0);
      assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:1')).text),'Newer document draft');
      await Promise.all([page.waitForEvent('load'),page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))]);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Newer document draft');assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(posts,1);
    } finally {release();}
  });
  for(const invalid of ['foreign','conversation','missing','token','timeout','non-html'])await scenario(invalid+' history response cannot verify delivery or unlock',async page=>{
    await open(page);await seed(page);let posts=0;page.on('request',r=>{if(r.method()==='POST')posts++;});
    await page.route('**/*_chat_recovery*',route=>{
      if(invalid==='timeout')return route.abort('timedout');
      if(invalid==='non-html')return route.fulfill({status:200,json:{ok:true}});
      const token=invalid==='token'?'wrong-token':new URL(route.request().url()).searchParams.get('_chat_recovery');
      const body=invalid==='missing'?'<form id="prompt-form"></form>':'<form id="prompt-form" data-recovery-check="'+token+'" data-recovery-user="'+(invalid==='foreign'?'2':'1')+'"></form><input id="conversation-id" value="'+(invalid==='conversation'?'2':'1')+'">';
      return route.fulfill({status:200,contentType:'text/html',body});
    });
    await page.getByRole('button',{name:'Refresh chat',exact:true}).click();await page.getByText("Couldn't refresh the chat. Check your connection and try again.",{exact:true}).waitFor();
    assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(await page.locator('#prompt-input').inputValue(),'Independent newer draft');assert.equal(posts,0);
    await page.getByRole('button',{name:'Close notice',exact:true}).click();
    assert.equal(await page.locator('.existing-chat-recovery').count(),0);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
  });
  await scenario('failed storage keeps Refresh on the current page and permits visual Close only',async page=>{
    await open(page);await seed(page);
    const url=page.url();
    await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new Error('Storage denied');};});
    await page.getByRole('button',{name:'Refresh chat',exact:true}).click();
    await page.getByText(/browser couldn't keep your message for refresh/).waitFor();
    assert.equal(page.url(),url);
    await page.getByRole('button',{name:'Close notice',exact:true}).click();
    assert.equal(await page.locator('.existing-chat-recovery').count(),0);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    const hint=page.locator('.existing-recovery-status');
    assert.equal(await hint.textContent(),'Sending paused. Browser storage is unavailable; copy your draft before reloading.');
    assert.equal(await hint.getByRole('link').count(),0);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Independent newer draft');
  });
  await scenario('other account and conversation records do not control this notice',async page=>{
    await open(page);
    await page.evaluate(()=>{
      for(const [key,id] of [['chat-draft-v1:2:1','1'],['chat-draft-v1:1:2','2']]){
        sessionStorage.setItem(key,JSON.stringify({id,text:'Unrelated draft',unknown:true,noticeDismissed:true}));
      }
    });
    await seed(page);
    await page.getByRole('button',{name:'Close notice',exact:true}).click();
    const other=await page.evaluate(()=>['chat-draft-v1:2:1','chat-draft-v1:1:2'].map(key=>JSON.parse(sessionStorage.getItem(key))));
    assert.deepEqual(other,[
      {id:'1',text:'Unrelated draft',unknown:true,noticeDismissed:true},
      {id:'2',text:'Unrelated draft',unknown:true,noticeDismissed:true}
    ]);
  });
  for(const depart of ['navigate','logout'])await scenario('late read-only refresh after '+depart+' never restores stale chat',async page=>{
    await open(page);await seed(page);let arrived,release;const started=new Promise(r=>{arrived=r;}),gate=new Promise(r=>{release=r;});
    await page.route('**/*_chat_recovery*',async route=>{
      const result=await route.fetch();arrived();await gate;try{await route.fulfill({response:result});}catch(_){}
    });
    try {
      await page.getByRole('button',{name:'Refresh chat',exact:true}).click();await started;
      if(depart==='navigate'){await page.goto(base+'/new-chat');await page.waitForURL(base+'/');await page.locator('#prompt-input').fill('New Chat stays independent');}
      else {await page.evaluate(()=>document.querySelector('form[action="/logout"]').requestSubmit());await page.waitForURL(base+'/login');}
      release();await page.waitForTimeout(100);
      if(depart==='navigate'){assert.equal(await page.locator('#conversation-id').inputValue(),'');assert.equal(await page.locator('#prompt-input').inputValue(),'New Chat stays independent');}
      else assert.equal(page.url(),base+'/login');
    } finally {release();}
  });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
