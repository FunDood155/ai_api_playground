'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const harness = require('./groq_provider.cjs');

harness({workspaces:true, voice:true, apiKeys:true, run:async({scenario, login, base}) => {
    const control = (page, mode='inspect') => page.evaluate(async mode => (await fetch('/__test__/workspace', {
        method:'POST', headers:{'X-CSRF-Token':chatPageConfig.csrfToken,'Content-Type':'application/json'},
        body:JSON.stringify({mode})
    })).json(), mode);
    async function open(page, path='/?conversation_id=1') {
        await login(page);
        await control(page, 'reset');
        if(path.endsWith('=3')) await control(page, 'sidebar_seed');
        await page.goto(base+path);
        await page.waitForFunction(() => window.tarvxWorkspace?.available() && !window.tarvxChat.state().blocked);
    }
    const prompt = page => page.locator('#prompt-input');
    const plus = page => page.getByRole('button',{name:'Add attachment',exact:true});
    const confirmation = page => page.locator('#tarvx-confirm[open]');
    const chip = page => page.locator('#workspace-attachment');
    const status = page => page.locator('#composer-attachment-status');
    const doc = (name='notes.markdown', text='Synthetic source text 42') =>
        ({name,mimeType:'text/markdown',buffer:Buffer.from(text)});
    const audioFile = () => ({name:'sample.wav',mimeType:'audio/wav',buffer:execFileSync(
        process.env.TEST_PYTHON||'python3',['-c','from test_voice_input import audio_wav; import sys;sys.stdout.buffer.write(audio_wav())'],
        {env:{...process.env,PYTHONPATH:'tests'}})});
    async function approveFile(page,label='Upload file') {
        const box=confirmation(page);
        assert.match(await box.innerText(),/private Common Dropbox/);
        await box.getByRole('button',{name:label,exact:true}).click();
    }
    async function consent(page) {
        await page.locator('#workspace-file-consent').check();
        await page.locator('#workspace-consent-save').click();
        await chip(page).getByText('Ready for one send',{exact:true}).waitFor();
    }
    async function chooseLocal(page, name, gesture='click') {
        if (gesture==='tap') await plus(page).tap();
        else if (gesture==='keyboard') {
            await plus(page).focus();
            await page.keyboard.press('ArrowDown');
        } else await plus(page).click();
        const chooser=page.waitForEvent('filechooser',{timeout:4500});
        const item=page.getByRole('menuitem',{name,exact:true});
        if (gesture==='keyboard') await item.press('Enter');
        else if (gesture==='tap') await item.tap();
        else await item.click();
        return chooser;
    }

    await scenario('native document chooser works while workspace readiness is pending', async page => {
        await login(page);
        await control(page, 'reset');
        let release;
        const holdStatus = new Promise(resolve => { release=resolve; });
        await page.route(base+'/workspace/status',async route=>{
            await holdStatus;
            await route.continue();
        });
        try {
            await page.goto(base+'/new-chat');
            await prompt(page).fill('Keep this early draft');
            await (await chooseLocal(page,'Upload file')).setFiles(doc('early.txt'));
            await status(page).filter({hasText:/Checking Common Dropbox/}).waitFor();
            assert.equal((await control(page)).files.length,0);
            release();
            await approveFile(page);
            await page.waitForURL(base+'/?conversation_id=2');
            await consent(page);
            assert.equal(await prompt(page).inputValue(),'Keep this early draft');
        } finally { release(); }
    });

    for (const outcome of ['inactive','failed']) {
        await scenario('picker opens when workspace status is '+outcome+' and retries readiness on reselection',async page=>{
            await login(page);
            await control(page,'reset');
            let blocked=true, uploads=0;
            await page.route(base+'/workspace/status',route=>blocked ?
                route.fulfill({status:outcome==='failed'?503:200,json:{available:false}}) :
                route.continue());
            page.on('request',request=>{if(request.url()===base+'/workspace/upload-url')uploads++;});
            await page.goto(base+'/?conversation_id=1');
            await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
            await prompt(page).fill('Current draft');
            await (await chooseLocal(page,'Upload file','keyboard')).setFiles(doc());
            await status(page).filter({hasText:outcome==='failed'?/Could not check Common Dropbox/:/uploads are unavailable/}).waitFor();
            assert.equal(uploads,0);
            assert.equal(await confirmation(page).count(),0);
            assert.equal(await page.locator('#send-button').isEnabled(),true);
            blocked=false;
            await (await chooseLocal(page,'Upload file')).setFiles(doc());
            await approveFile(page);
            await consent(page);
            assert.equal(uploads,1);
            assert.equal(await prompt(page).inputValue(),'Current draft');
        });
    }

    await scenario('touch chooser cancellation and same-file reselection preserve the draft',async page=>{
        await open(page);
        await prompt(page).fill('Unchanged narrow-screen draft');
        await (await chooseLocal(page,'Upload file','tap')).setFiles([]);
        assert.equal(await plus(page).getAttribute('aria-expanded'),'false');
        assert.equal(await confirmation(page).count(),0);
        const file=doc('same.txt');
        await (await chooseLocal(page,'Upload file','tap')).setFiles(file);
        await confirmation(page).getByRole('button',{name:'Cancel'}).tap();
        await confirmation(page).waitFor({state:'hidden'});
        assert.equal((await control(page)).files.length,0);
        await (await chooseLocal(page,'Upload file','tap')).setFiles(file);
        await approveFile(page);
        await consent(page);
        assert.equal((await control(page)).files.length,1);
        assert.equal(await prompt(page).inputValue(),'Unchanged narrow-screen draft');
    },{hasTouch:true,isMobile:true,viewport:{width:320,height:740}});

    await scenario('signed Storage denial requires a decision before text-only send',async page=>{
        await open(page);
        await prompt(page).fill('Do not silently send this');
        let puts=0, finalizations=0, aborts=0, sends=0;
        await page.route('**/object/upload/sign/tarvx-workspaces/**',route=>{
            puts++;
            return route.fulfill({status:403,body:''});
        });
        page.on('request',request=>{
            if(request.method()!=='POST')return;
            if(request.url()===base+'/workspace/upload-complete')finalizations++;
            if(request.url()===base+'/workspace/upload-abort')aborts++;
            if(request.url()===base+'/')sends++;
        });
        await (await chooseLocal(page,'Upload file')).setFiles(doc());
        await approveFile(page);
        await status(page).filter({hasText:/Private Storage rejected/}).waitFor();
        await prompt(page).press('Enter');
        assert.deepEqual([puts,finalizations,aborts,sends],[1,0,1,0]);
        assert.equal(await chip(page).isHidden(),true);
        assert.equal(await prompt(page).inputValue(),'Do not silently send this');
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await page.getByRole('button',{name:'Continue without new file',exact:true}).click();
        await page.locator('#send-button').click();
        await page.waitForFunction(()=>!window.tarvxChat.state().busy);
        assert.equal(sends,1);
        assert.equal((await control(page)).files.length,0);
    });

    for (const viewport of [{width:1440,height:840},{width:390,height:780},{width:320,height:740}]) {
        await scenario('composer plus keyboard, theme and bounds at '+viewport.width, async page => {
            await open(page);
            const controls=['#composer-attachment-toggle','#model-selector','#improve-prompt','#prompt-suggestions-toggle','#send-button'];
            for (const theme of ['tarvx','dark','light','espresso','aqua','forest','plum']) {
                await page.evaluate(theme => document.documentElement.dataset.theme=theme,theme);
                const boxes=await Promise.all(controls.map(selector=>page.locator(selector).boundingBox()));
                const [attach,model,improve,suggestions,send]=boxes;
                const sameRow=(a,b)=>Math.abs(a.y-b.y)<1;
                assert(attach.x+attach.width<=model.x && sameRow(attach,model),theme+' attachment/model alignment '+JSON.stringify(boxes));
                assert(improve.x+improve.width<=suggestions.x && sameRow(improve,suggestions),theme+' assistance alignment');
                assert(suggestions.x+suggestions.width<=send.x && sameRow(suggestions,send),theme+' Send alignment');
                assert.equal(sameRow(model,improve),viewport.width>600,theme+' toolbar wrapping');
                const target=viewport.width<=600?44:36;
                assert(boxes.every(box=>Math.abs(box.height-target)<1 && box.x>=0 && box.x+box.width<=viewport.width),theme+' height and bounds');
                assert.equal(attach.width,target);
                const radii=await page.evaluate(selectors=>selectors.map(selector=>getComputedStyle(document.querySelector(selector)).borderRadius),controls);
                assert.equal(new Set(radii).size,1,theme+' border radius');
            }
            if(process.env.COMPOSER_SCREENSHOT_DIR) {
                await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
                await page.locator('.prompt-composer').screenshot({path:process.env.COMPOSER_SCREENSHOT_DIR+'/composer-'+viewport.width+'.png'});
            }
            await plus(page).focus();
            await page.keyboard.press('ArrowDown');
            assert.equal(await page.evaluate(()=>document.activeElement.id),'composer-choose-file');
            await page.keyboard.press('ArrowDown');
            assert.equal(await page.evaluate(()=>document.activeElement.id),'composer-choose-audio');
            const picker = await page.locator('#composer-attachment-menu').boundingBox();
            assert(picker.x>=0 && picker.x+picker.width<=viewport.width);
            await page.keyboard.press('Escape');
            assert.equal(await plus(page).getAttribute('aria-expanded'),'false');
            assert.equal(await page.evaluate(()=>document.activeElement.id),'composer-attachment-toggle');
            await plus(page).click();
            await page.locator('#model-info-toggle').click();
            assert.equal(await plus(page).getAttribute('aria-expanded'),'false');
            assert.equal((await control(page)).files.length,0);
        }, {viewport,hasTouch:viewport.width<=600});
    }

    for (const cid of [1,3]) {
        await scenario('composer document saves in Common Dropbox and grants one send in chat '+cid, async page => {
            await open(page,'/?conversation_id='+cid);
            await prompt(page).fill('Use the approved file');
            await plus(page).click();
            const chooser=page.waitForEvent('filechooser');
            await page.getByRole('menuitem',{name:'Upload file'}).click();
            await (await chooser).setFiles(doc());
            await approveFile(page);
            await consent(page);
            assert.equal((await control(page)).files[0].project_id,null);
            await page.locator('#send-button').click();
            await page.waitForFunction(()=>!window.tarvxChat.state().busy);
            assert.match((await control(page)).history,/Synthetic source text 42/);
            assert.equal(await chip(page).isHidden(),true);
        });
    }

    await scenario('composer document cancel and nonextractable uploads keep the draft', async page => {
        await open(page);
        await prompt(page).fill('Keep this exact draft');
        await page.locator('#composer-local-file').setInputFiles(doc('cancel.txt'));
        await confirmation(page).getByRole('button',{name:'Cancel'}).click();
        assert.equal((await control(page)).files.length,0);
        await page.locator('#composer-local-file').setInputFiles(doc('big.txt','x'.repeat(12001)));
        await approveFile(page);
        await status(page).filter({hasText:/No new attachment.*12,000-character/}).waitFor();
        assert.equal(await chip(page).isHidden(),true);
        assert.equal((await control(page)).files.length,1);
        assert.equal(await prompt(page).inputValue(),'Keep this exact draft');
        await page.locator('#composer-local-file').setInputFiles(doc('different.pdf','Not a PDF'));
        await approveFile(page);
        await status(page).filter({hasText:/could not be safely extracted|Invalid|invalid/i}).waitFor();
        assert.equal((await control(page)).files.length,1);
    });

    await scenario('composer replacement revokes prior consent and leaves files in Dropbox', async page => {
        await open(page);
        await prompt(page).fill('Keep this draft');
        await page.locator('#composer-local-file').setInputFiles(doc());
        await approveFile(page);await consent(page);
        await page.locator('#composer-local-file').setInputFiles(doc('replacement.txt','Replacement file'));
        await approveFile(page,'Upload and replace');
        await page.locator('#workspace-consent-dialog[open]').waitFor();
        await page.locator('#workspace-consent-cancel').click();
        assert.match(await chip(page).innerText(),/replacement.txt/);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        assert.equal((await control(page)).files.length,2);
        await chip(page).getByRole('button',{name:'Remove',exact:true}).click();
        assert.equal((await control(page)).files.length,2);
        assert.equal(await prompt(page).inputValue(),'Keep this draft');
    });

    await scenario('lost document completion stops staging and repeating the upload', async page => {
        await open(page);
        await prompt(page).fill('Leave the draft here');
        let completions=0;
        await page.route(base+'/workspace/upload-complete',async route=>{
            completions++;
            await route.fetch();
            await route.abort();
        });
        await page.locator('#composer-local-file').setInputFiles(doc());
        await approveFile(page);
        await status(page).filter({hasText:/Inspect Common Dropbox/}).waitFor();
        assert.equal(await chip(page).isHidden(),true);
        assert.equal((await control(page)).files.length,1);
        await page.locator('#composer-local-file').setInputFiles(doc());
        await approveFile(page);
        await status(page).filter({hasText:/Refresh workspace state/}).waitFor();
        assert.equal(completions,1);
        assert.equal(await prompt(page).inputValue(),'Leave the draft here');
    });

    await scenario('New Chat recovers lost attachment-chat response with the same receipt and draft', async page => {
        await open(page,'/new-chat');
        await prompt(page).fill('Preserve the unsent New Chat draft');
        let first=true, requests=[];
        await page.route(base+'/workspace/start-chat',async route=>{
            requests.push(route.request().postDataJSON().attachment_request_id);
            if(first){first=false;await route.fetch();return route.abort();}
            await route.continue();
        });
        await page.locator('#composer-local-file').setInputFiles(doc());
        assert.match(await confirmation(page).innerText(),/create an empty chat/);
        await approveFile(page);
        const recover=page.getByRole('button',{name:'Open saved attachment chat'});
        await recover.waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await recover.click();
        await page.waitForURL(base+'/?conversation_id=2');
        await page.locator('#workspace-consent-dialog[open]').waitFor();
        assert.equal(await prompt(page).inputValue(),'Preserve the unsent New Chat draft');
        assert.equal(requests.length,2);
        assert.equal(requests[0],requests[1]);
        assert.equal((await control(page)).files.length,1);
        await consent(page);
        await page.locator('#send-button').click();
        await page.waitForFunction(()=>!window.tarvxChat.state().busy);
        assert.match((await control(page)).history,/Synthetic source text 42/);
    });

    await scenario('local audio requires consent and inserts only editable reviewed text',async page=>{
        await open(page,'/new-chat');
        await prompt(page).fill('Existing draft');
        let audioRequests=0,chatRequests=0;
        page.on('request',request=>{
            if(request.method()!=='POST')return;
            if(request.url()===base+'/audio/transcribe')audioRequests++;
            if(request.url()===base+'/')chatRequests++;
        });
        const sample=audioFile();
        await (await chooseLocal(page,'Upload audio','keyboard')).setFiles(sample);
        await confirmation(page).getByRole('button',{name:'Cancel'}).click();
        assert.equal(audioRequests,0);
        await (await chooseLocal(page,'Upload audio')).setFiles(sample);
        assert.match(await confirmation(page).innerText(),/sent to Groq/);
        await confirmation(page).getByRole('button',{name:'Transcribe audio'}).click();
        await page.locator('#voice-preview').waitFor();
        assert.equal(await prompt(page).inputValue(),'Existing draft');
        await page.locator('#voice-transcript').fill('Reviewed, edited transcript');
        await page.locator('#voice-insert').click();
        assert.equal(await prompt(page).inputValue(),'Existing draft\nReviewed, edited transcript');
        assert.equal(audioRequests,1);
        assert.equal(chatRequests,0);
        assert.equal((await control(page)).files.length,0);
    });

    await scenario('local audio rejects unsupported or malformed files and keeps draft on quota failure',async page=>{
        await open(page);
        await prompt(page).fill('Audio must not change this draft');
        const input=page.locator('#composer-local-audio');
        const voiceError=page.locator('#voice-error');
        let uploads=0;
        page.on('request',request=>{if(request.url()===base+'/audio/upload-url')uploads++;});
        await input.setInputFiles({name:'clip.mp3',mimeType:'audio/mpeg',buffer:Buffer.from('unsupported')});
        await status(page).filter({hasText:/nonempty WAV/}).waitFor();
        assert.equal(uploads,0);
        await input.setInputFiles({name:'clip.wav',mimeType:'audio/wav',buffer:Buffer.from('malformed')});
        await confirmation(page).getByRole('button',{name:'Transcribe audio'}).click();
        await voiceError.filter({hasText:/Unsupported, invalid or truncated/}).waitFor();
        const voiceMode=await page.evaluate(async()=>fetch('/__test__/voice',{method:'POST',
            headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body:new URLSearchParams({mode:'quota'})}).then(r=>r.ok));
        assert.equal(voiceMode,true);
        await input.setInputFiles(audioFile());
        await confirmation(page).getByRole('button',{name:'Transcribe audio'}).click();
        await voiceError.filter({hasText:/quota limit/}).waitFor();
        assert.equal(uploads,2);
        assert.equal(await page.locator('#voice-preview').isHidden(),true);
        assert.equal(await prompt(page).inputValue(),'Audio must not change this draft');
    });
    await scenario('composer switches models around upload and requires fresh consent for recipients and keys',async page=>{
        await open(page);
        const original='gemini-3.6-flash', alternate='gemini-3.8-flash';
        const select=page.locator('#model-selector');
        const order=page.locator('#workspace-recipient-order');
        async function choose(id) {
            await select.selectOption(id);
            await page.waitForFunction(id=>!modelSaving && chatPageConfig.globalRouting.primary===id,id);
            assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
            assert.equal(await confirmation(page).count(),0);
        }
        await choose(alternate);
        await prompt(page).fill('Use this file only with the approved model and key');
        await (await chooseLocal(page,'Upload file')).setFiles(doc());
        await approveFile(page);
        await order.getByText('Gemini 3.8 Flash',{exact:true}).waitFor();
        await page.locator('#workspace-consent-cancel').click();
        await choose(original);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Review access'}).click();
        await order.getByText('Gemini 3.6 Flash',{exact:true}).waitFor();
        await consent(page);

        await choose(alternate);
        await chip(page).getByText('Consent needed',{exact:true}).waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Review access'}).click();
        await order.getByText('Gemini 3.8 Flash',{exact:true}).waitFor();
        await consent(page);

        await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
        const card=page.locator('.api-key-card').filter({has:page.getByRole('heading',{name:'Google Gemini',exact:true})});
        await card.getByRole('button',{name:/Add personal key/}).click();
        await card.locator('input').fill('synthetic-browser-personal-key-only');
        await card.getByRole('button',{name:'Authorize & Save',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');
        await page.locator('#api-keys-close').click();
        await page.waitForFunction(()=>chatPageConfig.globalRouting.sources.gemini==='personal' ||
            chatPageConfig.providerSources.gemini==='personal');
        await chip(page).getByText('Consent needed',{exact:true}).waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Review access'}).click();
        await order.getByText('Gemini 3.8 Flash',{exact:true}).waitFor();
        await consent(page);
        assert.equal((await control(page)).files.length,1);
        await page.locator('#send-button').click();
        await page.locator('.ai-model-label').getByText('Gemini 3.8 Flash',{exact:true}).last().waitFor();
        assert.match((await control(page)).history,/Synthetic source text 42/);
        assert.equal(await chip(page).isHidden(),true);
        assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
    });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
