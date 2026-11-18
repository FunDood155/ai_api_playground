/* MODEL_03: missing identity must never be guessed from saved history. Offline fakes only. */
'use strict';
const assert=require('node:assert/strict');
require('./groq_provider.cjs')({run:async({scenario,login,base})=>{
  async function open(page){await login(page,true);}
  async function seed(page){
    await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:1',JSON.stringify({id:'1',text:'Independent newer draft',submitted:'Original uncertain request',unknown:true})));
    await page.reload();await page.locator('.existing-recovery-lock').waitFor();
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
      release();await page.locator('.existing-recovery-lock').waitFor();await page.waitForFunction(()=>!isRequestInProgress);
      await page.getByRole('button',{name:'Refresh chat',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.recovery-notice strong')?.textContent==='Outcome not confirmed');
      // Canonical saved IDs are known to the fake backend/test, NOT acknowledged to this client.
      assert.equal(await page.locator('#message-'+saved.user_message_id+' > p').textContent(),original);
      assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(await page.getByRole('button',{name:'Try again',exact:true}).count(),0);
      assert.equal(await page.locator('#prompt-input').inputValue(),'Distinct newer unsent draft');
      await page.getByRole('button',{name:'Close notice',exact:true}).click();assert.equal(await page.locator('.existing-recovery-explanation').isVisible(),false);
      assert.equal(await page.locator('.existing-recovery-lock').isVisible(),true);assert.equal(await page.locator('#send-button').isDisabled(),true);
      const record=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:1')));assert.equal(record.unknown,true);assert.equal(record.submitted,original);
      await page.reload();assert.equal(await page.locator('#prompt-input').inputValue(),'Distinct newer unsent draft');
      await page.locator('#prompt-form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});assert.equal(posts,1);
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
  for(const invalid of ['foreign','conversation','missing'])await scenario(invalid+' history response cannot verify delivery or unlock',async page=>{
    await open(page);await seed(page);let posts=0;page.on('request',r=>{if(r.method()==='POST')posts++;});
    await page.route('**/*_chat_recovery*',route=>{
      const token=new URL(route.request().url()).searchParams.get('_chat_recovery');
      const body=invalid==='missing'?'<form id="prompt-form"></form>':'<form id="prompt-form" data-recovery-check="'+token+'" data-recovery-user="'+(invalid==='foreign'?'2':'1')+'"></form><input id="conversation-id" value="'+(invalid==='conversation'?'2':'1')+'">';
      return route.fulfill({status:200,contentType:'text/html',body});
    });
    await page.getByRole('button',{name:'Refresh chat',exact:true}).click();await page.getByText("Couldn't refresh the chat. Check your connection and try again.",{exact:true}).waitFor();
    assert.equal(await page.locator('#send-button').isDisabled(),true);assert.equal(await page.locator('#prompt-input').inputValue(),'Independent newer draft');assert.equal(posts,0);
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
