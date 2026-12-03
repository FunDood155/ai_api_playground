/* Compact composer attachment with the real route and synthetic storage. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const harness = require('./groq_provider.cjs');

const modelIds = [
    'gemini-3.6-flash', 'groq:openai/gpt-oss-20b',
    'openrouter:nvidia/nemotron-3.5-lightning:free', 'groq:openai/gpt-oss-120b',
    'groq:qwen/qwen3.8-27b', 'openrouter:baidu/ernie-5.5-flash-preview:free',
];
const filename = 'Workspace instructions and implementation references '.repeat(2).trim() + '.JAVA';
const picker = page => page.locator('#composer-local-file');
const card = page => page.locator('#workspace-attachment');
const order = page => page.locator('#composer-route-order li');
const note = page => page.locator('#attachment-sharing-details');
const summary = page => page.locator('#route-details > summary');
const ready = page => card(page).getByText('Ready to send', {exact:true}).waitFor();
const file = (name=filename) => ({name, mimeType:'text/plain', buffer:Buffer.from('A'.repeat(2048))});

harness({workspaces:true, openrouter:true, mixed:true, apiKeys:true, run:async({scenario, login, base})=>{
    const post = (page,url,data) => page.evaluate(async ([url,data])=>{
        const response = await fetch(url,{method:'POST',headers:{
            'X-CSRF-Token':chatPageConfig.csrfToken,'Content-Type':'application/json',
        },body:JSON.stringify(data)});
        return {status:response.status,data:await response.json()};
    },[url,data]);

    async function open(page, cid, count) {
        await login(page,true);
        assert.equal((await post(page,'/__test__/workspace',{mode:'reset'})).status,200);
        if(cid==='3')assert.equal((await post(page,'/__test__/workspace',{mode:'sidebar_seed'})).status,200);
        const route = await page.evaluate(async()=>fetch('/models/settings').then(r=>r.json()));
        const expected = modelIds.slice(0,count);
        const saved = await post(page,'/models/settings',{
            ...Object.fromEntries(['revision','key_revision'].map(key=>[key,route[key]])),
            primary:expected[0],mode:count===1?'off':'custom',backups:expected.slice(1),max_attempts:count===6?6:3,
            confirmed_models:expected,
        });
        assert.equal(saved.status,200,JSON.stringify(saved.data));
        await page.goto(base+(cid?'/?conversation_id='+cid:'/new-chat'));
        await page.waitForFunction(()=>tarvxWorkspace.available()&&!tarvxChat.state().blocked);
        return expected;
    }

    for (const [theme,width,cid,count] of [
        ['graphite',1366,'',1],['porcelain',390,'1',3],['dark',320,'3',6],
        ['espresso',1366,'1',6],['forest',390,'3',3],['plum',320,'1',1],
    ]) {
        await scenario('compact attachment card, exact Details and long filename in '+theme,async page=>{
            const expected = await open(page,cid,count);
            let grants=0;
            page.on('request',request=>{if(request.url()===base+'/workspace/grant')grants++;});
            await picker(page).setInputFiles(file());
            if(!cid)await page.waitForURL(base+'/?conversation_id=2');
            await ready(page);
            await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
            assert.equal(await card(page).locator('.workspace-attachment-meta').textContent(),'JAVA · 2.0 KiB');
            assert(await card(page).getByText(filename,{exact:true}).first().isVisible());
            assert.equal(await card(page).locator('li,p').count(),0);
            assert(await summary(page).getByText('File text may be shared on Send').isVisible());
            assert(await note(page).isHidden());
            assert.equal(grants,0);
            const cardBox=await card(page).boundingBox();
            const remove=card(page).getByRole('button',{name:'Remove',exact:true});
            assert(cardBox.width<=288&&cardBox.height<65&&cardBox.x+cardBox.width<=width);
            assert((await remove.boundingBox()).height>=(width<700?44:32));

            const tooltip=card(page).locator('.workspace-attachment-filename-tip');
            const name=card(page).locator('.workspace-attachment-name');
            await page.waitForFunction(()=>document.querySelector('.workspace-attachment-name').tabIndex===0);
            await name.focus();
            await tooltip.waitFor();
            assert.equal(await tooltip.textContent(),filename);
            const tipBox=await tooltip.boundingBox();
            assert(tipBox.x>=0&&tipBox.x+tipBox.width<=width);
            await page.locator('#prompt-input').focus();
            await tooltip.waitFor({state:'hidden'});
            if(process.env.COMPACT_ATTACHMENT_SCREENSHOTS&&['graphite','dark'].includes(theme))
                await page.screenshot({path:path.join(process.env.COMPACT_ATTACHMENT_SCREENSHOTS,'TARVX-attachment-'+theme+'.png')});

            await summary(page).click();
            assert.match(await note(page).innerText(),/next manual Send.*listed recipients, in order/);
            assert.deepEqual(await order(page).allTextContents(),await page.evaluate(ids=>
                ids.map(id=>modelName(id)+' ('+providerName(id)+' · '+sourceName(id)+')'),expected));
            if(count>=3)assert.match(await page.locator('#provider-note').innerText(),/OpenRouter.*NVIDIA logging/);
            if(process.env.COMPACT_ATTACHMENT_SCREENSHOTS&&theme==='dark')
                await page.screenshot({path:path.join(process.env.COMPACT_ATTACHMENT_SCREENSHOTS,'TARVX-attachment-details-dark.png')});
            await summary(page).click();
            assert(await note(page).isHidden());

            if(theme==='graphite'){
                await page.locator('#prompt-input').fill('Read my private document once.');
                await page.locator('#send-button').click();
                await card(page).waitFor({state:'hidden'});
                assert.equal(grants,1);
            }else{
                await remove.click();
                assert.equal(grants,0);
            }
            assert(await note(page).isHidden());
            assert.equal(await note(page).textContent(),'');
            assert(await summary(page).getByText('File text may be shared on Send').isHidden());
        },{viewport:{width,height:844},hasTouch:width<700,isMobile:width<700});
    }

    await scenario('unverified attachment shows the last known route and never marks itself ready',async page=>{
        const expected = await open(page,'3',3);
        await picker(page).setInputFiles(file('plan.txt'));
        await ready(page);
        await page.locator('#prompt-input').fill('Draft held for route review');
        await page.route(base+'/models/settings',async route=>{
            if(route.request().method()!=='GET')return route.continue();
            const response=await route.fetch(), data=await response.json();
            await route.fulfill({response,json:{...data,revision:data.revision+1}});
        });
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
        await card(page).getByText('Checking recipient settings',{exact:true}).waitFor();
        await page.locator('#composer-model-gate-reason').getByText(/Saved model settings changed/).waitFor();
        assert(await page.locator('#send-button').isDisabled());
        assert(await page.getByRole('button',{name:'Accept updated plan',exact:true}).isHidden());
        await summary(page).click();
        assert.match(await note(page).innerText(),/Last known saved recipients.*paused.*OpenRouter/);
        assert.equal(await order(page).count(),expected.length);
        assert((await order(page).allTextContents()).every(label=>label.includes('TARVX Key')));
    });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
