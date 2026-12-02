/* Composer routing using the real app and isolated provider fixtures. */
'use strict';
const assert=require('node:assert/strict');
const harness=require('./groq_provider.cjs');
const G='gemini-3.6-flash', G2='gemini-3.8-flash', Q='groq:openai/gpt-oss-20b';
const Q2='groq:openai/gpt-oss-120b', O='openrouter:baidu/ernie-5.5-flash-preview:free';

harness({openrouter:true,mixed:true,apiKeys:true,run:async({scenario,login,send,base})=>{
    const post=(page,url,body)=>page.evaluate(async ({url,body})=>{
        const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify(body)});
        return {status:response.status,data:await response.json()};
    },{url,body});
    const current=page=>page.evaluate(async()=>(await fetch('/models/settings',{cache:'no-store'})).json());
    const tools=page=>page.locator('#tools-sidebar');
    const model=page=>page.locator('#model-selector');
    async function open(page, mode, backups, saved) {
        await login(page);
        await post(page,'/__test__/keys',{reset:true});
        await post(page,'/__test__/mixed',{reset:true});
        const state=await current(page);
        const order=mode==='auto'?state.automatic_orders['3']:[G,...backups];
        const result=await post(page,'/models/settings',{primary:G,mode,backups,max_attempts:3,
            revision:state.revision,key_revision:state.key_revision,confirmed_models:order});
        assert.equal(result.status,200,JSON.stringify(result.data));
        await page.goto(base+(saved?'/?conversation_id=1':'/'));
        await page.waitForFunction(()=>window.tarvxChat && !window.tarvxChat.state().blocked);
    }
    async function choose(page, id) {
        await model(page).selectOption(id);
        await page.waitForFunction(id=>!modelSaving && chatPageConfig.globalRouting.primary===id,id);
        assert.equal(await tools(page).isHidden(),true);
        assert.equal(await page.locator('#tarvx-confirm[open]').count(),0);
        assert.equal(await model(page).inputValue(),id);
        return current(page);
    }
    async function sendAndVerify(page, id, label, message) {
        await post(page,'/__test__/mixed',{clear_calls:true});
        await send(page,message);
        const trace=(await post(page,'/__test__/mixed',{})).data.calls;
        assert.deepEqual(trace.filter(call=>!call.prompt.startsWith('Return only one concise, plain-text title of 2 to 7 words')).map(call=>call.model),[id]);
        assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),label);
        assert.equal(await tools(page).isHidden(),true);
    }

    await scenario('shared keys switch within Gemini and across all providers in a new chat',async page=>{
        await open(page,'off',[],false);
        let state=await choose(page,G2);
        assert.deepEqual(state.order,[G2]);
        await sendAndVerify(page,G2,'Gemini 3.8 Flash','First prompt on Gemini');
        for(const [id,label] of [[Q,'Groq · GPT-OSS 20B'],[O,'OpenRouter · ERNIE 5.5 Flash Preview']]){
            state=await choose(page,id);
            assert.equal(state.mode,'off');
            await sendAndVerify(page,id,label,'Switch providers to '+label);
        }
        await page.reload();
        assert.equal(await model(page).inputValue(),O);
        assert.equal((await page.locator('.ai-model-label').last().textContent()).trim(),'OpenRouter · ERNIE 5.5 Flash Preview');
    });

    await scenario('mobile Automatic sends selected primary first and preserves quota-aware fallback',async page=>{
        await open(page,'auto',[],true);
        const state=await choose(page,O);
        assert.equal(state.mode,'auto');
        assert.equal(state.order[0],O);
        assert.equal(new Set(state.order).size,state.order.length);
        await post(page,'/__test__/mixed',{failures:{[O]:429}});
        await send(page,'Fallback from the selected primary');
        const trace=(await post(page,'/__test__/mixed',{})).data.calls;
        assert.deepEqual(trace.map(call=>call.model),[O,Q]);
        assert.match(await page.locator('.ai-model-label').last().textContent(),/Groq · GPT-OSS 20B/);
        assert.equal(await model(page).inputValue(),O);
        assert.equal(await tools(page).isHidden(),true);
    },{viewport:{width:390,height:844},hasTouch:true,isMobile:true});

    await scenario('Automatic stays usable when shared backup keys are unavailable',async page=>{
        await open(page,'auto',[],true);
        await post(page,'/__test__/keys',{missing_apps:['groq','openrouter']});
        await page.reload();
        await page.waitForFunction(()=>window.tarvxChat && !window.tarvxChat.state().blocked);
        assert.equal(await model(page).locator('option').filter({hasText:/Groq|OpenRouter/}).count(),0);
        const state=await choose(page,G2);
        assert.equal(state.mode,'auto');
        assert.deepEqual(state.order,[G2]);
        await sendAndVerify(page,G2,'Gemini 3.8 Flash','Automatic can send without backups');
    });

    await scenario('Custom preserves the backup order and skips a promoted backup',async page=>{
        await open(page,'custom',[Q,O],true);
        const selected=await choose(page,Q);
        assert.deepEqual(selected.backups,[Q,O]);
        assert.deepEqual(selected.order,[Q,O]);
        await sendAndVerify(page,Q,'Groq · GPT-OSS 20B','Promoted backup should be dispatched only once');
        const restored=await choose(page,G);
        assert.deepEqual(restored.order,[G,Q,O]);
        assert.equal(restored.mode,'custom');
    });

    await scenario('authorized My Key follows model switches while another provider uses TARVX Key',async page=>{
        await open(page,'off',[],true);
        await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
        const card=page.locator('.api-key-card').filter({has:page.getByRole('heading',{name:'GroqCloud',exact:true})});
        await card.getByRole('button',{name:/Add personal key/}).click();
        await card.locator('input').fill('synthetic-browser-personal-key-only');
        await card.getByRole('button',{name:'Authorize & Save',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');
        await page.locator('#api-keys-close').click();
        await page.waitForFunction(()=>window.tarvxChat && !window.tarvxChat.state().blocked);
        for(const [id,label] of [[Q,'Groq · GPT-OSS 20B'],[Q2,'Groq · GPT-OSS 120B']]){
            assert.equal((await choose(page,id)).sources.groq,'personal');
            await sendAndVerify(page,id,label,'Personal provider request: '+label);
        }
        await post(page,'/__test__/mixed',{clear_calls:true,failures:{[Q2]:401}});
        await send(page,'Rejected personal key must stay rejected');
        await page.locator('.error-message').filter({hasText:/personal GroqCloud API key was rejected/}).waitFor();
        assert.deepEqual((await post(page,'/__test__/mixed',{})).data.calls.map(call=>call.model),[Q2]);
        assert.equal(await tools(page).isHidden(),true);
        assert.equal((await choose(page,O)).sources.openrouter,'app');
        await sendAndVerify(page,O,'OpenRouter · ERNIE 5.5 Flash Preview','Switch to shared key provider');
    });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
