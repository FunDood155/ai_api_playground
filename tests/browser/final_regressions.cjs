/* Five-fix regressions: disposable fake services, no live database or migration. */
'use strict';
const assert=require('node:assert/strict');
const main=require('./regeneration.cjs');

main(async({scenario,open,base})=>{
  async function reset(page,context,legacy=false) {
    await open(page,context);
    const csrf=await page.locator('#prompt-form [name=csrf_token]').inputValue();
    assert.equal((await context.request.post(base+'/__test__/final-reset',{form:{csrf_token:csrf,legacy:legacy?'1':'0'}})).status(),204);
    await page.goto(base+'/?conversation_id=1');
    await page.locator('#message-1').getByRole('button',{name:'Edit sent prompt'}).waitFor();
    return csrf;
  }
  async function remove(page) {
    await page.locator('#message-1').hover();
    await page.locator('#message-1').getByRole('button',{name:'Delete sent prompt'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();
  }
  await scenario('DB-confirmed last exchange removes sidebar row and carries its unsent draft to New Chat',async(page,context)=>{
    await reset(page,context);
    let mutations=0;
    page.on('request',r=>{if(r.method()==='POST')mutations++;});
    await page.locator('#prompt-input').fill('Keep this composer draft');
    await Promise.all([page.waitForNavigation(),remove(page)]);
    assert.equal(await page.locator('#conversation-id').inputValue(),'');
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this composer draft');
    assert.equal(await page.locator('.conversation-item[data-conversation-id="1"]').count(),0);
    await page.reload();
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this composer draft');
    assert.equal(mutations,1,'no follow-up conversation delete or resend is allowed');
  });
  await scenario('deletion preserves conflicting New Chat drafts and handles old RPC contracts safely',async(page,context)=>{
    await reset(page,context);
    await page.evaluate(()=>sessionStorage.setItem('chat-draft-v1:1:new',JSON.stringify({id:'',text:'Other New Chat draft',unknown:false})));
    await page.locator('#prompt-input').fill('Current conversation draft');
    await remove(page);
    await page.getByText(/Conversation deleted\. Your draft is still here/).waitFor();
    assert.equal(await page.locator('#prompt-input').inputValue(),'Current conversation draft');
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    assert.equal(await page.locator('.message').count(),0);
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('chat-draft-v1:1:new')).text),'Other New Chat draft');
    await page.goto(base+'/new-chat');
    assert.equal(await page.locator('#prompt-input').inputValue(),'Other New Chat draft');
    await reset(page,context,true);
    await remove(page);
    await page.getByText(/Install the empty-conversation deletion migration/).waitFor();
    assert.equal(await page.locator('#conversation-id').inputValue(),'1');
    await page.reload();
    assert.equal(await page.locator('.conversation-item[data-conversation-id="1"]').count(),1);
  });
  await scenario('middle exchange deletion retains follow-ups and expires only its confirmed success notice',async(page,context)=>{
    await reset(page,context);
    await page.locator('#prompt-input').fill('Keep the later exchange');
    await page.locator('#prompt-input').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#prompt-input').value==='');
    await remove(page);
    await page.locator('#message-1').waitFor({state:'detached'});
    assert.equal(await page.locator('#conversation-id').inputValue(),'1');
    assert.equal(await page.locator('.message').count(),2);
    await page.getByText('Exchange deleted.',{exact:true}).waitFor();
    await page.locator('.regeneration-status').waitFor({state:'hidden',timeout:5500});
    await page.reload();
    assert.equal(await page.locator('.user-message > p').textContent(),'Keep the later exchange');
    assert.equal(await page.locator('.message').count(),2);
  });
  await scenario('provider-active cancellation persists; terminal notice expires and a newer error does not',async(page,context)=>{
    const csrf=await reset(page,context);
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{form:{...form,csrf_token:csrf}})).status(),204);
    await page.locator('#message-1').hover();
    await page.getByRole('button',{name:'Edit sent prompt'}).click();
    await page.getByRole('textbox',{name:'Edit sent prompt'}).fill('Synthetic canceled edit');
    await control({delay:'1'});
    await page.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await page.getByText(/Canceling edit…/).waitFor();
    await page.waitForTimeout(4200);
    assert.equal(await page.locator('.regeneration-status').isVisible(),true);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    await control({release:'1'});
    await page.waitForFunction(async()=> (await (await fetch('/conversation/1/regeneration')).json()).active===null);
    await page.getByText('Edit canceled.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Check status',exact:true}).isVisible(),false);
    await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='false');
    const pattern='**/conversation/1/regeneration**';
    const outage=r=>r.request().method()==='GET'?r.abort():r.continue();
    await page.route(pattern,outage);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.getByText(/^Unable to check saved response status\.(?: Check again to continue\.)?$/).waitFor();
    await page.waitForTimeout(4200);
    assert.equal(await page.locator('.regeneration-status').isVisible(),true);
    assert.equal(await page.getByRole('button',{name:'Check status',exact:true}).isEnabled(),true);
    await page.unroute(pattern,outage);
    await page.getByRole('button',{name:'Check status',exact:true}).click();
    await page.getByText('Edit canceled.',{exact:true}).waitFor();
    await page.locator('.regeneration-status').waitFor({state:'hidden',timeout:5500});
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.regeneration-status').isVisible(),false);
    assert.equal(await page.locator('#message-1 > p').textContent(),'Synthetic saved prompt');
  });
  await scenario('two-message cancellation polls one GET at a time without buttons or replay',async(page,context)=>{
    const csrf=await reset(page,context);
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{form:{...form,csrf_token:csrf}})).status(),204);
    const banner=page.locator('.regeneration-status');
    await page.locator('#prompt-input').fill('Independent composer draft');
    await page.locator('#message-1').hover();await page.getByRole('button',{name:'Edit sent prompt'}).click();
    await page.getByRole('textbox',{name:'Edit sent prompt'}).fill('Canceled synthetic revision');
    await control({delay:'1'});await page.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    await page.evaluate(()=>{
      window.cancelSequence=[];
      new MutationObserver(()=>{
        const text=document.querySelector('.regeneration-status [role=status]').textContent;
        if(window.cancelSequence.at(-1)!==text)window.cancelSequence.push(text);
      }).observe(document.querySelector('.regeneration-status'),{subtree:true,childList:true,characterData:true});
    });
    let release,arrived;
    const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{arrived=r;});
    let held=true,gets=0,cancels=0,edits=0,maxConcurrent=0;
    const pending=new Set(),times=[];
    const isStatus=r=>r.method()==='GET'&&new URL(r.url()).pathname==='/conversation/1/regeneration';
    page.on('request',r=>{
      if(isStatus(r)){gets++;times.push(Date.now());pending.add(r);maxConcurrent=Math.max(maxConcurrent,pending.size);}
      if(r.method()==='POST'&&r.url().endsWith('/edit/cancel'))cancels++;
      if(r.method()==='POST'&&r.url().endsWith('/regeneration/edit'))edits++;
    });
    page.on('requestfinished',r=>pending.delete(r));page.on('requestfailed',r=>pending.delete(r));
    const handler=async route=>{
      if(isStatus(route.request())&&held){arrived();await gate;}
      return route.continue();
    };
    await page.route('**/conversation/1/regeneration**',handler);
    const staleCancel=await page.getByRole('button',{name:'Cancel generation',exact:true}).elementHandle();
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();await started;
    await staleCancel.evaluate(button=>button.click());
    assert.equal(await banner.locator('[role=status]').textContent(),'Canceling edit…');
    assert.equal(await banner.getByRole('button').count(),0);
    await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('focus'));});
    await page.waitForTimeout(700);
    assert.equal(gets,1,'a held status read must not overlap with focus or poll checks');
    const confirmedDiscard=page.waitForResponse(async r=>isStatus(r.request())&&(await r.json()).active?.cancel_result==='discarded');
    held=false;release();await confirmedDiscard;
    await page.unroute('**/conversation/1/regeneration**',handler);
    const before=gets;
    await page.waitForTimeout(6500);
    assert.ok(gets>=before+2&&gets<=before+3,'normal polling cadence must be bounded');
    assert.equal(await banner.locator('[role=status]').textContent(),'Canceling edit…');
    assert.equal(await banner.getByRole('button').count(),0);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    assert.equal(maxConcurrent,1);
    assert.equal(cancels,1);assert.equal(edits,0,'polls must never resend an edit');
    const beforeHidden=gets;
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(3500);
    assert.equal(gets,beforeHidden,'hidden tabs must pause automatic polling');
    const resumed=page.waitForResponse(r=>isStatus(r.request()));
    await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
    await resumed;
    await control({release:'1'});
    await page.getByText('Edit canceled.',{exact:true}).waitFor();
    const settled=gets;
    assert.equal(await banner.getByRole('button').count(),0);
    await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);
    await banner.waitFor({state:'hidden',timeout:5500});
    assert.equal(gets,settled,'polling must stop at the authoritative safe result');
    assert.deepEqual(await page.evaluate(()=>window.cancelSequence),['Canceling edit…','Edit canceled.']);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(150);
    assert.equal(await banner.isVisible(),false);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Independent composer draft');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.reload();
    assert.equal(await page.locator('#message-1 > p').textContent(),'Synthetic saved prompt');
    assert.equal(await page.getByText(/Exchange 2/).count(),0);
  },{viewport:{width:390,height:844},hasTouch:true});

  await scenario('lost Cancel reply plus status outage persists across reload without replay or draft loss',async(page,context)=>{
    const csrf=await reset(page,context);
    const control=async form=>assert.equal((await context.request.post(base+'/__test__/regeneration',{form:{...form,csrf_token:csrf}})).status(),204);
    let outage=false,cancels=0,edits=0;
    page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/regeneration/edit'))edits++;});
    await page.route('**/conversation/1/regeneration**',async route=>{
      if(route.request().url().endsWith('/edit/cancel')){
        cancels++;assert.equal((await route.fetch()).status(),200);outage=true;return route.abort();
      }
      if(route.request().method()==='GET'&&outage)return route.abort();
      return route.continue();
    });
    await page.locator('#prompt-input').fill('Draft retained during lost cancellation');
    await page.locator('#message-1').hover();await page.getByRole('button',{name:'Edit sent prompt'}).click();
    await page.getByRole('textbox',{name:'Edit sent prompt'}).fill('Recoverable edited draft');
    await control({delay:'1'});await page.getByRole('button',{name:'Save & Resend'}).click();
    await page.waitForFunction(async()=> (await (await fetch('/__test__/regeneration-state')).json()).provider_waiting);
    await page.getByRole('button',{name:'Cancel generation',exact:true}).click();
    await page.getByText(/^Unable to check saved response status\.(?: Check again to continue\.)?$/).waitFor();
    await page.waitForTimeout(4200);
    assert.equal(await page.locator('.regeneration-status').isVisible(),true);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    await page.reload();
    await page.getByText(/^Unable to check saved response status\.(?: Check again to continue\.)?$/).waitFor();
    assert.equal(await page.locator('#prompt-input').inputValue(),'Draft retained during lost cancellation');
    assert.equal(await page.locator('#message-1 > p').textContent(),'Synthetic saved prompt');
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    await page.getByRole('button',{name:'Check status',exact:true}).click();
    await page.getByText(/^Unable to check saved response status\.(?: Check again to continue\.)?$/).waitFor();
    outage=false;
    await page.getByRole('button',{name:'Check status',exact:true}).click();
    await page.getByText('Canceling edit…',{exact:true}).waitFor();
    await control({release:'1'});
    await page.waitForFunction(async()=> (await (await fetch('/conversation/1/regeneration')).json()).active===null);
    await page.getByText('Edit canceled.',{exact:true}).waitFor();
    await page.locator('.regeneration-status').waitFor({state:'hidden',timeout:5500});
    assert.equal(cancels,1);assert.equal(edits,1);
  });

  await scenario('automatic cancellation checks stop at their budget and resume read-only on focus',async(page,context)=>{
    await reset(page,context);
    await page.locator('#prompt-input').fill('Keep this unresolved draft');
    let gets=0,posts=0;
    const isStatus=r=>r.method()==='GET'&&new URL(r.url()).pathname==='/conversation/1/regeneration';
    page.on('request',r=>{if(isStatus(r))gets++;if(r.method()==='POST')posts++;});
    await page.evaluate(()=>sessionStorage.setItem('tarvx-edit-draft-1-1-cancellation',JSON.stringify({
      id:'2',request:'7f44fbfa-f98c-46bd-8d4b-043f7db74596',sending:false
    })));
    await page.clock.install();await page.reload();
    await page.getByText('Cancellation was not confirmed. Check status or restore the edited draft.',{exact:true}).waitFor();
    const initial=gets;
    for(let i=0;i<30;i++){
      const response=page.waitForResponse(r=>isStatus(r.request()));
      await page.clock.fastForward(3000);await response;
      await page.waitForFunction(()=>document.querySelector('.regeneration-status').getAttribute('aria-busy')==='false');
    }
    await page.getByText("Cancellation couldn't be confirmed. Refresh the page or check status to continue.",{exact:true}).waitFor();
    assert.equal(gets,initial+30);
    await page.clock.fastForward(60000);assert.equal(gets,initial+30);
    assert.equal(await page.locator('#send-button').isDisabled(),true);
    assert.equal(await page.locator('#prompt-input').inputValue(),'Keep this unresolved draft');
    const resumed=page.waitForResponse(r=>isStatus(r.request()));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(3000);await resumed;
    assert.equal(gets,initial+31);assert.equal(posts,0);
    assert.equal(await page.getByText('Edit canceled.',{exact:true}).count(),0);
  });

  for(const result of ['saved_unchanged','ended','unknown','failed']) {
    await scenario(result+' cancellation/recovery warning remains actionable beyond four seconds',async(page,context)=>{
      await reset(page,context);
      await page.locator('#prompt-input').fill('Retain this draft during reconciliation');
      const pattern='**/conversation/1/regeneration**';
      const handler=async route=>{
        if(route.request().method()!=='GET')return route.continue();
        const response=await route.fetch(),data=await response.json();
        data.requested=result==='unknown'?'unknown':result==='failed'?'failed':'saved';
        data.requested_cancel=['saved_unchanged','ended'].includes(result)?result:null;
        if(result==='unknown')data.active={id:'a0196588-e7ac-4a09-a4a0-b4261e4d17dc',state:'unknown',conversation_id:'1',answer_id:'2',edit_prompt:'uncertain edit',can_retry:false,retry_after:'2030-01-01T00:00:00Z'};
        if(result==='failed')data.recent={state:'failed'};
        return route.fulfill({response,json:data});
      };
      await page.route(pattern,handler);
      await page.evaluate(()=>sessionStorage.setItem('tarvx-edit-draft-1-1-cancellation',JSON.stringify({
        id:'2',request:'a0196588-e7ac-4a09-a4a0-b4261e4d17dc',sending:false
      })));
      await page.reload();
      const banner=page.locator('.regeneration-status');
      const expected=result==='saved_unchanged'?'The edit had already saved. The selection or conversation changed, so it was left as saved.':
        result==='ended'?'This generation already ended. Review the saved exchange.':
        'Cancellation was not confirmed. Check status or restore the edited draft.';
      await page.getByText(expected,{exact:true}).waitFor();
      await page.waitForTimeout(4200);
      assert.equal(await banner.isVisible(),true);
      assert.equal(await page.getByRole('button',{name:'Check status',exact:true}).isEnabled(),true);
      await page.getByRole('button',{name:'Check status',exact:true}).click();
      await page.getByText(expected,{exact:true}).waitFor();
      assert.equal(await banner.locator('[role=status]').textContent(),expected);
      if(result==='unknown')assert.equal(await page.locator('#send-button').isDisabled(),true);
      assert.equal(await page.getByText('Edit canceled.',{exact:true}).count(),0);
    });
  }

  for(const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
    await scenario(theme+' export download rows retain links, focus, disabled dates and narrow fit',async(page,context)=>{
      const csrf=await reset(page,context);
      assert.equal((await context.request.post(base+'/dashboard/profile',{form:{csrf_token:csrf,action:'appearance',appearance:theme}})).status(),200);
      for(const width of [1366,390]) {
        await page.setViewportSize({width,height:844});await page.goto(base+'/?conversation_id=1');
        await page.locator('#tools-toggle').click();await page.locator('#tools-tab-export-menu').click();
        const links=page.locator('.export-options a');assert.equal(await links.count(),4);
        for(const link of await links.all()) {
          assert.match(await link.getAttribute('href'),/^\/export-conversation\/1\?format=(txt|md|pdf|json)/);
          assert.equal(await link.evaluate(e=>getComputedStyle(e).display),'flex');
          assert.ok((await link.boundingBox()).height>=42);
          await page.keyboard.press('Tab');await link.focus();assert.notEqual(await link.evaluate(e=>getComputedStyle(e).outlineStyle),'none');
        }
        const box=await page.locator('.export-options').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
        await page.locator('#export-date-from').fill('2026-11-14');
        await page.locator('#export-date-to').fill('2026-11-13');
        for(const link of await links.all()) {
          assert.equal(await link.getAttribute('aria-disabled'),'true');assert.equal(await link.getAttribute('href'),null);
        }
        await page.locator('#export-date-from').fill('');await page.locator('#export-date-to').fill('');
        const download=page.waitForEvent('download');
        if(width===390)await page.locator('#export-txt').tap();else await page.locator('#export-txt').click();
        assert.match((await download).suggestedFilename(),/\.txt$/);
      }
    },{hasTouch:true});
  }
  await scenario('sparse latency bars retain true dates, null gaps, exact values and continuous trend lines',async(page,context)=>{
    await reset(page,context);await page.goto(base+'/dashboard?tab=analytics');
    await page.setViewportSize({width:390,height:844});
    const rows=Array.from({length:30},(_,i)=>({date:'2026-10-'+String(i+1).padStart(2,'0'),avg_ms:[1,7,13,21,29].includes(i)?24123:null}));
    const chart=page.locator('#chart-latency');
    async function plot(data,seconds=true){await page.evaluate(({data,seconds})=>plotSeries(document.querySelector('#chart-latency'),data,'avg_ms','Average model-attempt time',seconds),{data,seconds});}
    await plot(rows);
    assert.equal(await chart.getAttribute('data-presentation'),'observed-days');
    assert.equal(await chart.locator('.chart-observed-bar').count(),5);
    assert.equal(await chart.locator('.chart-line').count(),0);
    assert.equal(await chart.getByText('Only days with recorded data (UTC)',{exact:true}).count(),1);
    await chart.locator('.chart-hit').first().focus();
    assert.equal(await chart.locator('.chart-tooltip').getAttribute('visibility'),'visible');
    assert.equal(await chart.locator('.chart-tooltip-date').textContent(),'2026-10-02');
    assert.equal(await chart.locator('.chart-tooltip-value').textContent(),'24.12s');
    const labels=await chart.locator(':scope > text.chart-axis-label').evaluateAll(es=>es.filter(e=>/^2026-/.test(e.textContent)).map(e=>({x:e.getBoundingClientRect().x,right:e.getBoundingClientRect().right})));
    for(let i=1;i<labels.length;i++)assert.ok(labels[i-1].right<labels[i].x);
    await plot(rows.map(r=>({...r,avg_ms:1000})));assert.equal(await chart.locator('.chart-observed-bar').count(),0);assert.equal(await chart.locator('.chart-line').count(),1);
    await plot([{date:'2026-10-01',avg_ms:0}]);assert.equal(await chart.locator('.chart-observed-bar').count(),1);assert.equal(await chart.locator('.chart-hit').getAttribute('aria-label'),'2026-10-01: 0.00s');
    await plot(rows.map(r=>({...r,avg_ms:null})));assert.equal(await chart.getByText('No tracked data for this period').count(),1);assert.equal(await chart.locator('.chart-hit').count(),0);
    await plot([]);assert.equal(await chart.getByText('No tracked data for this period').count(),1);
    await plot(rows,false);assert.equal(await chart.locator('.chart-observed-bar').count(),0,'token charts must keep their existing gap semantics');
  });
},{final:true}).then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=1;});
