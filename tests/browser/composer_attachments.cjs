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
    async function ready(page) {
        await chip(page).getByText('Ready to send',{exact:true}).waitFor();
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

    function drag(page, selector, files, events) {
        return page.evaluate(({selector,files,events})=>{
            const transfer=new DataTransfer(), target=document.querySelector(selector);
            for(const file of files)transfer.items.add(new File([new Uint8Array(file.size||0).fill(65)],file.name,{type:file.type||'text/plain'}));
            if(!files.length)transfer.setData('text/plain','dragged text');
            return events.map(type=>target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer})));
        },{selector,files,events});
    }

    for(const [theme,cid] of [['graphite',''],['porcelain','1'],['dark','3'],['espresso','1'],['forest','3'],['plum','']]) {
        await scenario('document drop keeps confirmation and context in '+theme,async page=>{
            await open(page,cid?'/?conversation_id='+cid:'/new-chat');
            await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
            let writes=0,sends=0;
            page.on('request',r=>{if(r.url()===base+'/workspace/upload-url')writes++;if(r.method()==='POST'&&r.url()===base+'/')sends++;});
            await prompt(page).fill('Unsent drop draft');
            const files=[{name:'Dropped notes.txt',size:20}];
            const target='.prompt-composer';
            assert.deepEqual(await drag(page,'#prompt-input',files,['dragenter','dragover']),[false,false]);
            const hint=page.getByText('Drop one document to review',{exact:true});
            await hint.waitFor();
            if(process.env.PATCH_SCREENSHOTS&&theme==='graphite')
                await page.screenshot({path:process.env.PATCH_SCREENSHOTS+'/Composer-file-drop.png'});
            await drag(page,'#prompt-input',files,['dragleave']);await hint.waitFor({state:'hidden'});
            await drag(page,'#prompt-input',files,['dragenter','drop']);await confirmation(page).waitFor();
            assert.equal(writes,0);assert.equal(sends,0);
            await confirmation(page).getByRole('button',{name:'Cancel',exact:true}).click();
            assert.equal(await prompt(page).inputValue(),'Unsent drop draft');
            assert.equal((await control(page)).files.length,0);
            await drag(page,target,files,['dragenter','drop']);await approveFile(page);
            if(!cid)await page.waitForURL(base+'/?conversation_id=2');
            else assert.equal(await page.locator('#conversation-id').inputValue(),cid);
            await ready(page);
            assert.equal(writes,1);assert.equal(sends,0);assert.equal(await prompt(page).inputValue(),'Unsent drop draft');
            await drag(page,target,[{name:'Replacement.txt',size:24}],['dragenter','drop']);
            await confirmation(page).getByText('Replace the attachment?',{exact:true}).waitFor();
            await confirmation(page).getByRole('button',{name:'Cancel',exact:true}).click();
            await ready(page);assert.match(await chip(page).innerText(),/Dropped notes/);
            assert.equal(writes,1);assert.equal((await control(page)).files.length,1);
        });
    }
    await scenario('invalid document drops and outside file drops never upload or navigate',async page=>{
        await open(page);
        let writes=0;
        page.on('request',r=>{if(r.url()===base+'/workspace/upload-url')writes++;});
        const url=page.url();
        for(const files of [[{name:'empty.txt'}],[{name:'bad.exe',size:2}],[{name:'voice.wav',size:20}],
                            [{name:'big.txt',size:5*1024*1024+1}],[{name:'one.md',size:2},{name:'two.md',size:2}]]) {
            assert.deepEqual(await drag(page,'#prompt-input',files,['drop']),[false]);
            assert(await status(page).isVisible());assert(await confirmation(page).isHidden());
        }
        assert.deepEqual(await drag(page,'body',[{name:'outside.txt',size:2}],['dragover','drop']),[false,false]);
        assert.deepEqual(await drag(page,'#prompt-input',[],['dragenter','dragover','drop']),[true,true,true]);
        assert.equal(writes,0);assert.equal(page.url(),url);
    });

    await scenario('document drop guards stale chat context and pending upload completion',async page=>{
        await open(page);
        const files=[{name:'Delayed completion.txt',size:20}], selector='#prompt-input';
        await prompt(page).fill('Preserve this draft');
        await drag(page,selector,files,['dragenter']);
        await page.locator('#conversation-id').evaluate(node=>{node.value='3';});
        await drag(page,selector,files,['drop']);
        await status(page).getByText('The chat changed. Drop the file again in the intended chat.',{exact:true}).waitFor();
        assert(await confirmation(page).isHidden());
        await page.locator('#conversation-id').evaluate(node=>{node.value='1';});
        let preparations=0, completions=0, arrived, release;
        const started=new Promise(resolve=>{arrived=resolve;}), hold=new Promise(resolve=>{release=resolve;});
        page.on('request',r=>{if(r.url()===base+'/workspace/upload-url')preparations++;});
        await page.route(base+'/workspace/upload-complete',async route=>{
            completions++;arrived();await hold;
            await route.fulfill({status:503,json:{error:'Upload completion is uncertain.'}});
        });
        try {
            await drag(page,selector,files,['dragenter','drop']);await approveFile(page);
            await started;
            await drag(page,selector,files,['dragenter','drop']);
            assert(await confirmation(page).isHidden());
            assert.equal(preparations,1);
        }finally{release();}
        await status(page).getByText(/Inspect Common Dropbox before repeating the upload/).waitFor();
        assert.equal(completions,1);
        assert.equal(await prompt(page).inputValue(),'Preserve this draft');
        assert(await chip(page).isHidden());
    });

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
            await ready(page);
            assert.equal(await prompt(page).inputValue(),'Keep this early draft');
        } finally { release(); }
    });

    await scenario('Picker focus failure keeps the selected document through routing recovery',async page=>{
        await open(page);
        await prompt(page).fill('Keep my draft and document');
        let reads=0,release;
        const held=new Promise(resolve=>{release=resolve;});
        await page.route(base+'/models/settings',async route=>{
            if(route.request().method()!=='GET')return route.continue();
            if(++reads===1)return route.fulfill({status:503,json:{error:'Temporary failure'}});
            await held;
            return route.continue();
        });
        const chooser=await chooseLocal(page,'Upload file');
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
        await page.locator('#composer-model-gate-reason').getByText('Checking saved model settings. Your draft is kept.',{exact:true}).waitFor();
        try{
            await chooser.setFiles(doc());
            await approveFile(page);
            await chip(page).getByText('Checking recipient settings',{exact:true}).waitFor();
            assert.equal(await page.locator('#send-button').isDisabled(),true);
        }finally{release();}
        await ready(page);
        assert.equal(await prompt(page).inputValue(),'Keep my draft and document');
        assert.equal(await page.locator('#send-button').isEnabled(),true);
        await page.locator('#send-button').click();
        await page.waitForFunction(()=>!window.tarvxChat.state().busy);
        assert.match((await control(page)).history,/Synthetic source text 42/);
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
            await ready(page);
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
        await ready(page);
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
            for (const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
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
                await page.evaluate(()=>document.documentElement.dataset.theme='graphite');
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
            await ready(page);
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

    await scenario('composer replacement replaces prior authorization and leaves files in Dropbox', async page => {
        await open(page);
        await prompt(page).fill('Keep this draft');
        await page.locator('#composer-local-file').setInputFiles(doc());
        await approveFile(page);await ready(page);
        await page.locator('#composer-local-file').setInputFiles(doc('replacement.txt','Replacement file'));
        await approveFile(page,'Upload and replace');
        await ready(page);
        assert.match(await chip(page).innerText(),/replacement.txt/);
        assert.equal(await page.locator('#send-button').isEnabled(),true);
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
        await ready(page);
        assert.equal(await prompt(page).inputValue(),'Preserve the unsent New Chat draft');
        assert.equal(requests.length,2);
        assert.equal(requests[0],requests[1]);
        assert.equal((await control(page)).files.length,1);
        await ready(page);
        await page.route(base+'/conversation/2/title',route=>route.fulfill({status:503,json:{error:'Title unavailable.'}}));
        const reply=page.waitForResponse(response=>response.url()===base+'/'&&response.request().method()==='POST');
        await page.locator('#send-button').click();
        await page.waitForFunction(()=>!window.tarvxChat.state().busy);
        assert.match((await control(page)).history,/Synthetic source text 42/);
        const data=await (await reply).json();
        assert.equal(data.is_new_conversation,false);
        assert.equal(data.workspace_title_saved,true);
        assert.ok(data.title_ticket);
        const row=page.locator('.conversation-item[data-conversation-id="2"] .conversation-row > a');
        await row.filter({hasText:'Preserve the unsent New Chat draft'}).waitFor();
        await page.reload();
        assert.equal(await row.textContent(),'Preserve the unsent New Chat draft');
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
    await scenario('composer switches models around upload and requires acceptance for changed recipients and keys',async page=>{
        await open(page);
        const original='gemini-3.6-flash', alternate='gemini-3.8-flash';
        const select=page.locator('#model-selector');
        const order=page.locator('.workspace-attachment-recipients');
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
        await order.filter({hasText:'Gemini 3.8 Flash'}).waitFor();
        await choose(original);
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Accept updated plan'}).click();
        await order.filter({hasText:'Gemini 3.6 Flash'}).waitFor();
        await ready(page);

        await choose(alternate);
        await chip(page).getByText('Attachment plan changed',{exact:true}).waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Accept updated plan'}).click();
        await order.filter({hasText:'Gemini 3.8 Flash'}).waitFor();
        await ready(page);

        await page.evaluate(()=>document.querySelector('[data-api-keys-open]').click());
        const card=page.locator('.api-key-card').filter({has:page.getByRole('heading',{name:'Google Gemini',exact:true})});
        await card.getByRole('button',{name:/Add personal key/}).click();
        await card.locator('input').fill('synthetic-browser-personal-key-only');
        await card.getByRole('button',{name:'Authorize & Save',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#api-keys-status').textContent==='Saved successfully.');
        await page.locator('#api-keys-close').click();
        await page.waitForFunction(()=>chatPageConfig.globalRouting.sources.gemini==='personal' ||
            chatPageConfig.providerSources.gemini==='personal');
        await chip(page).getByText('Attachment plan changed',{exact:true}).waitFor();
        assert.equal(await page.locator('#send-button').isDisabled(),true);
        await chip(page).getByRole('button',{name:'Accept updated plan'}).click();
        await order.filter({hasText:'Gemini 3.8 Flash'}).waitFor();
        await ready(page);
        assert.equal((await control(page)).files.length,1);
        await page.locator('#send-button').click();
        await page.locator('.ai-model-label').getByText('Gemini 3.8 Flash',{exact:true}).last().waitFor();
        assert.match((await control(page)).history,/Synthetic source text 42/);
        assert.equal(await chip(page).isHidden(),true);
        assert.equal(await page.locator('#tools-sidebar').isHidden(),true);
    });
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
