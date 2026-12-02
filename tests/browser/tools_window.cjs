/* The real settings modal, account route and synthetic provider dispatch. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./groq_provider.cjs');

const G = 'gemini-3.6-flash';
const sections = {
    models: 'Models & Fallback',
    quick: 'Quick Prompts',
    repeat: 'Auto Repeat',
    export: 'Export Conversation',
    shortcuts: 'Keyboard Shortcuts'
};

harness({openrouter:true,mixed:true,run:async({scenario,login,send,base})=>{
    const saved = page => page.evaluate(async () => (await fetch('/models/settings')).json());
    const modal = page => page.locator('#tools-window');
    const active = page => page.getByRole('tabpanel');
    const recovery = page => page.getByRole('dialog',{name:'Model settings could not be saved'});
    const closeButton = page => page.getByRole('button',{name:'Close Tools'});
    const mode = (page,label) => page.getByRole('radio',{name:label,exact:true}).check();
    async function save(page) {
        await closeButton(page).click();
        await modal(page).waitFor({state:'hidden'});
    }
    const openModels = page => page.keyboard.press('Alt+r');
    const writes = page => {
        const requests = [];
        page.on('request', request => {
            if (new URL(request.url()).pathname === '/models/settings' && request.method() === 'POST')
                requests.push(request.postDataJSON());
        });
        return requests;
    };

    await scenario('Automatic cap stays identical from staged preview through save, reload and actual send',async page=>{
        await login(page,true);
        await page.goto(base+'/?conversation_id=1&tools=models');
        await active(page).waitFor();
        await page.getByRole('radio',{name:'Automatic',exact:true}).check();
        await page.getByRole('radio',{name:'6 total',exact:true}).check();
        assert.equal(await page.locator('#fallback-order-preview li').count(),6);
        assert.equal((await saved(page)).mode,'off');
        await save(page);
        const wide = await saved(page);
        await openModels(page);
        assert.equal(wide.order.length,6);
        assert.equal(wide.order[0],G);
        await page.getByRole('radio',{name:'3 total',exact:true}).check();
        assert.equal(await page.locator('#fallback-order-preview li').count(),3);
        assert.deepEqual(await page.locator('#fallback-order-preview small').allTextContents(),[
            'Primary · TARVX Key','Backup 1 · TARVX Key','Backup 2 · TARVX Key'
        ]);
        assert.deepEqual(await page.evaluate(()=>effectiveOrder()),wide.automatic_orders['3']);
        assert.equal((await saved(page)).revision,wide.revision);
        await save(page);
        const narrow = await saved(page);
        assert.equal(narrow.revision,wide.revision+1);
        assert.deepEqual(narrow.order,wide.order.slice(0,3));
        await page.reload();
        assert.equal(await page.getByRole('radio',{name:'3 total',exact:true}).isChecked(),true);
        assert.equal(await page.locator('#fallback-order-preview li').count(),3);
        await page.locator('#tools-close').click();
        assert.equal(await page.locator('#route-summary').innerText(),'3 model recipients');
        assert.equal(await page.locator('#provider-note').isVisible(),false);
        assert.match(await page.locator('#route-details > summary').innerText(),/^3 model recipients\s+Details\s*⌄$/);
        await page.locator('#route-details > summary').click();
        const details = await page.locator('#provider-note').innerText();
        assert.match(details,/Cross-provider.*OpenRouter.*NVIDIA logging/);
        assert.equal(await page.locator('#composer-route-order li').filter({hasText:'TARVX Key'}).count(),3);
        const request = page.waitForRequest(r => r.url() === base+'/' && r.method() === 'POST');
        await send(page,'Synthetic bounded chat request');
        const fields = (await request).postData();
        assert.equal((fields.match(/name="confirmed_models"/g)||[]).length,3);
        assert.equal(await modal(page).isHidden(),true);
        assert.match(await page.locator('.ai-model-label').last().innerText(),/Gemini 3\.6 Flash/);
    });

    await scenario('each deep link selects one tab and keyboard navigation preserves the draft',async page=>{
        await login(page,true);
        for(const [slug,name] of Object.entries(sections)) {
            await page.goto(base+'/?conversation_id=1&tools='+slug);
            await modal(page).waitFor();
            assert.equal(await page.getByRole('tab',{name,exact:true}).getAttribute('aria-selected'),'true');
            assert.equal(await active(page).count(),1);
            assert.equal(await page.getByRole('tabpanel',{name,exact:true}).isVisible(),true);
            await page.keyboard.press('Escape');
            assert.equal(await modal(page).isHidden(),true);
        }
        await page.locator('#prompt-input').fill('Synthetic unsent draft');
        await page.keyboard.press('Alt+r');
        await page.getByRole('tab',{name:sections.models}).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.getByRole('tabpanel',{name:sections.quick}).isVisible(),true);
        await page.keyboard.press('End');
        assert.equal(await page.getByRole('tabpanel',{name:sections.shortcuts}).isVisible(),true);
        await page.keyboard.press('Home');
        assert.equal(await page.getByRole('tabpanel',{name:sections.models}).isVisible(),true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#prompt-input').inputValue(),'Synthetic unsent draft');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'prompt-input');
    });

    await scenario('Backdrop, Escape and close button restore focus and ignore an inside drag',async page=>{
        await login(page,true);
        const launcher=page.locator('#tools-toggle');
        await launcher.click();
        const box=await modal(page).boundingBox();
        await page.mouse.move(box.x+6,box.y+18);
        await page.mouse.down();
        await page.mouse.move(2,2,{steps:8});
        await page.mouse.up();
        assert.equal(await modal(page).isVisible(),true);
        for(const dismiss of [() => page.mouse.click(2,2), () => page.keyboard.press('Escape'), () => page.locator('#tools-close').click()]) {
            await dismiss();
            await modal(page).waitFor({state:'hidden'});
            assert.equal(await launcher.evaluate(node=>node===document.activeElement),true);
            await launcher.click();
        }
    });

    for(const method of ['X','Escape','backdrop'])await scenario(method+' saves once on close and leaves clean closes read-only',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        const before = await saved(page), posts = writes(page);
        await mode(page,'Custom');
        assert.equal(await page.locator('#fallback-save').innerText(),'Auto-saves on close');
        assert.equal(await page.locator('button#fallback-save').count(),0);
        await page.getByRole('tab',{name:sections.export}).click();
        assert.deepEqual(await saved(page),before);
        assert.equal(posts.length,0);
        const dismiss = method==='X' ? () => closeButton(page).click() :
            method==='Escape' ? () => page.keyboard.press('Escape') : () => page.mouse.click(2,2);
        await dismiss();
        await modal(page).waitFor({state:'hidden'});
        const updated = await saved(page);
        assert.equal(updated.mode,'custom');
        assert.equal(updated.revision,before.revision+1);
        assert.equal(posts.length,1);
        const notice=page.locator('#fallback-saved-notice');
        assert.equal(await notice.innerText(),'Model settings saved.');
        const geometry=await notice.evaluate(node=>{
            const box=node.getBoundingClientRect();
            return {top:box.top,right:innerWidth-box.right};
        });
        assert.deepEqual(geometry,{top:16,right:20});
        if(method==='X') await page.waitForFunction(()=>!document.getElementById('fallback-saved-notice').textContent);
        await page.reload();
        await page.locator('#tools-toggle').click();
        await dismiss();
        await modal(page).waitFor({state:'hidden'});
        assert.equal(posts.length,1);
        assert.equal((await saved(page)).revision,updated.revision);
        assert.equal(await notice.textContent(),'');
    });

    for(const method of ['X','Escape','backdrop'])await scenario(method+' saves cross-provider changes directly from the displayed plan',async page=>{
        await login(page,true);
        await openModels(page);
        const posts = writes(page);
        await mode(page,'Automatic');
        const dismiss = method==='X' ? () => closeButton(page).click() :
            method==='Escape' ? () => page.keyboard.press('Escape') : () => page.mouse.click(2,2);
        assert.match(await page.locator('#fallback-status').textContent(),/Listed providers may receive prompts and chat context/);
        assert.equal(await page.locator('#fallback-save-label').textContent(),'Auto-saves on close');
        assert.equal(await page.locator('#fallback-provider-details').evaluate(node=>node.open),false);
        assert.equal(await page.locator('#fallback-provider-summary').isVisible(),false);
        assert.equal(await modal(page).getByRole('button',{name:/approve recipients/i}).count(),0);
        assert.doesNotMatch(await active(page).innerText(),/Unsaved recipient preview|NVIDIA logging/);
        await page.getByRole('radio',{name:'6 total',exact:true}).check();
        const displayed = await page.evaluate(()=>effectiveOrder());
        assert.equal(posts.length,0);
        await dismiss();
        await modal(page).waitFor({state:'hidden'});
        assert.equal(posts.length,1);
        assert.deepEqual(posts[0].confirmed_models,displayed);
        assert.equal(displayed.length,6);
        assert.equal(await page.locator('#tarvx-confirm[open], #tools-close-review[open]').count(),0);
    });

    await scenario('Invalid draft stays editable and Discard closes with no write',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        const posts = writes(page);
        await mode(page,'Custom');
        await page.locator('#fallback-add-backup').click();
        await page.keyboard.press('Escape');
        await recovery(page).getByText(/choose each displayed backup/i).waitFor();
        await recovery(page).getByRole('button',{name:'Cancel'}).click();
        await page.waitForFunction(()=>document.activeElement.id==='fallback-first');
        assert.equal(await page.locator('#fallback-first').inputValue(),'');
        assert.equal(await modal(page).isVisible(),true);
        await closeButton(page).click();
        await recovery(page).getByRole('button',{name:'Discard changes'}).click();
        await modal(page).waitFor({state:'hidden'});
        assert.equal(posts.length,0);
        assert.equal((await saved(page)).mode,'off');
    });

    await scenario('A held write prevents a duplicate close request',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        await mode(page,'Automatic');
        const posts = writes(page);
        let entered, release;
        const started = new Promise(resolve=>{entered=resolve;});
        const hold = new Promise(resolve=>{release=resolve;});
        await page.route('**/models/settings',async route=>{
            if(route.request().method()!=='POST')return route.continue();
            entered();
            await hold;
            return route.continue();
        });
        await closeButton(page).click();
        await started;
        try {
            assert.equal(await page.locator('#fallback-save').getAttribute('data-state'),'saving');
            assert.equal(await page.locator('#fallback-saved-notice').textContent(),'');
            assert.equal(await page.locator('#tarvx-confirm[open], #tools-close-review[open]').count(),0);
            await page.keyboard.press('Escape');
            await page.mouse.click(2,2);
            await closeButton(page).click();
            assert.equal(await modal(page).isVisible(),true);
            assert.equal(posts.length,1);
        } finally { release(); }
        await modal(page).waitFor({state:'hidden'});
        assert.equal(posts.length,1);
        assert.equal((await saved(page)).mode,'auto');
    });

    for(const committed of [false,true])await scenario('Uncertain save with '+(committed?'a committed':'an unchanged')+' revision is reconciled before Retry',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        await mode(page,'Custom');
        const before = await saved(page), posts = writes(page);
        let reconciled = false;
        const interrupt = async route=>{
            if(route.request().method()==='GET') {
                if(posts.length) reconciled = true;
                return route.continue();
            }
            if(posts.length>1) {
                assert.equal(reconciled,true);
                return route.continue();
            }
            if(committed) assert.equal((await route.fetch()).ok(),true);
            return route.abort();
        };
        await page.route('**/models/settings',interrupt);
        await closeButton(page).click();
        await recovery(page).waitFor();
        assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');
        assert.equal(await modal(page).isVisible(),true);
        assert.equal(posts.length,1);
        await recovery(page).getByRole('button',{name:'Retry'}).click();
        await modal(page).waitFor({state:'hidden'});
        assert.equal(reconciled,true);
        assert.equal(posts.length,committed?1:2);
        assert.equal((await saved(page)).revision,before.revision+1);
        assert.equal((await saved(page)).mode,'custom');
    });

    await scenario('An older focus refresh cannot invalidate a confirmed autosave',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        await mode(page,'Custom');
        let entered, release, completed;
        const held = new Promise(resolve=>{entered=resolve;});
        const gate = new Promise(resolve=>{release=resolve;});
        const delivered = new Promise(resolve=>{completed=resolve;});
        let captured = false;
        await page.route('**/models/settings',async route=>{
            if(route.request().method()!=='GET' || captured) return route.continue();
            captured = true;
            const response = await route.fetch();
            entered();
            await gate;
            await route.fulfill({response});
            completed();
        });
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
        await held;
        try {
            await closeButton(page).click();
            await modal(page).waitFor({state:'hidden'});
        } finally { release(); }
        await delivered;
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(await page.evaluate(()=>routingStale),false);
        assert.equal((await saved(page)).mode,'custom');
    });

    await scenario('A conflicting tab keeps staged settings and cannot be overwritten by Retry',async(page,context)=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        await mode(page,'Custom');
        const posts = writes(page);
        const other = await context.newPage();
        await other.goto(base+'/?conversation_id=1');
        await other.locator('#model-selector').selectOption('gemini-3.8-flash');
        await other.waitForFunction(()=>!modelSaving && chatPageConfig.globalRouting.primary==='gemini-3.8-flash');
        await page.waitForFunction(()=>routingStale);
        await page.keyboard.press('Escape');
        await recovery(page).getByText(/changed in another tab/).waitFor();
        await recovery(page).getByRole('button',{name:'Retry'}).click();
        await recovery(page).getByText(/changed in another tab/).waitFor();
        assert.equal(posts.length,0);
        assert.equal(await page.locator('#fallback-mode').inputValue(),'custom');
        assert.equal((await saved(page)).primary,'gemini-3.8-flash');
        await recovery(page).getByRole('button',{name:'Discard changes'}).click();
        await modal(page).waitFor({state:'hidden'});
        assert.equal(await page.locator('#model-selector').inputValue(),'gemini-3.8-flash');
        await other.close();
    });

    await scenario('Auto Repeat and Quick Prompts indicators track actual edits, pending saves and explicit discard',async page=>{
        await login(page,true);
        await page.goto(base+'/?conversation_id=1&tools=repeat');
        const auto=page.getByRole('tab',{name:sections.repeat,exact:true});
        const quick=page.locator('#tools-tab-tools-quick-section');
        const marker=tab=>tab.locator('.tools-dirty-mark');
        const field=page.locator('#auto-repeat-prompt');
        const button=page.locator('#auto-repeat-save');
        await page.waitForFunction(()=>document.querySelector('#auto-repeat-save').dataset.state==='saved');
        const original=await field.inputValue();
        await field.fill('An unsaved repeat');
        await marker(auto).waitFor();
        await field.fill(original);
        await marker(auto).waitFor({state:'hidden'});
        await field.fill('A repeat to save');
        await marker(auto).waitFor();

        let entered, release;
        const started=new Promise(resolve=>{entered=resolve;});
        const hold=new Promise(resolve=>{release=resolve;});
        const holdSave=async route=>{
            if(route.request().method()!=='POST')return route.continue();
            entered();
            await hold;
            return route.continue();
        };
        await page.route('**/account/prompt-tools',holdSave);
        await button.click();
        await started;
        try {
            await page.mouse.click(2,2);
            await page.getByText('Wait for settings to finish saving before closing Tools.').waitFor();
            assert.equal(await button.getAttribute('aria-busy'),'true');
            assert.equal(await marker(auto).isVisible(),true);
        } finally { release(); }
        await page.getByText('Saved globally.',{exact:true}).waitFor();
        await marker(auto).waitFor({state:'hidden'});
        assert.equal(await button.innerText(),'Settings saved');
        await page.unroute('**/account/prompt-tools',holdSave);

        await field.fill('Keep this pending choice');
        const uncertain=route=>route.request().method()==='POST' ?
            route.fulfill({status:502,json:{error:'Synthetic unconfirmed save.'}}) : route.continue();
        await page.route('**/account/prompt-tools',uncertain);
        await button.click();
        await page.getByText('Global save could not be confirmed. Reload Tools settings before trying again.').waitFor();
        assert.equal(await marker(auto).isVisible(),true);
        await page.waitForFunction(()=>document.querySelector('#auto-repeat-save').dataset.state==='unavailable');
        await page.unroute('**/account/prompt-tools',uncertain);
        await page.locator('#tools-reload').click();
        await page.waitForFunction(()=>document.querySelector('#auto-repeat-save').dataset.state==='dirty');
        assert.equal(await field.inputValue(),'Keep this pending choice');
        await quick.click();
        assert.equal(await marker(auto).isVisible(),true);
        await page.locator('#quick-prompt-add').click();
        await page.locator('#tools-label').fill('Unsaved quick prompt');
        await marker(quick).waitFor();
        await page.keyboard.press('Escape');
        await marker(quick).waitFor({state:'hidden'});
        assert.equal(await marker(auto).isVisible(),true);
        await page.mouse.click(2,2);
        const review=page.getByRole('dialog',{name:'Unsaved Auto Repeat settings'});
        await review.getByRole('button',{name:'Keep editing'}).click();
        await page.waitForFunction(()=>document.activeElement.id==='tools-close');
        assert.equal(await field.inputValue(),'Keep this pending choice');
        await page.mouse.click(2,2);
        await review.getByRole('button',{name:'Discard changes'}).click();
        await modal(page).waitFor({state:'hidden'});
        await page.locator('#tools-toggle').click();
        assert.equal(await marker(auto).isVisible(),false);
        assert.equal(await field.inputValue(),'A repeat to save');
    });

    for(const width of [1440,768,390,320])await scenario('Tools sections fit and scroll independently at '+width,async page=>{
        await login(page,true);
        await page.evaluate(()=>document.documentElement.dataset.theme='graphite');
        const before = await page.locator('.chat-main').boundingBox();
        await page.locator('#tools-toggle').click();
        const initial=await modal(page).boundingBox();
        for(const name of Object.values(sections)) {
            await page.getByRole('tab',{name,exact:true}).click();
            assert.equal(await active(page).count(),1);
            assert(await active(page).evaluate(node=>node.scrollWidth<=node.clientWidth));
            assert.deepEqual(await page.locator('.chat-main').boundingBox(),before);
            assert.deepEqual(await modal(page).boundingBox(),initial);
            const tab=page.getByRole('tab',{name,exact:true});
            assert.equal(await tab.locator('svg').getAttribute('aria-hidden'),'true');
            assert.equal(await tab.locator('svg').getAttribute('focusable'),'false');
        }
        await page.getByRole('tab',{name:sections.models,exact:true}).click();
        const footer=page.locator('.fallback-footer');
        const scroll=page.locator('#fallback-scroll');
        const advanced=page.locator('#fallback-provider-details');
        assert.equal(await advanced.locator(':scope > summary').textContent(),'Advanced settings');
        assert.equal(await advanced.evaluate(node=>node.open),false);
        const footerBefore=await footer.boundingBox();
        assert(Math.abs(footerBefore.y+footerBefore.height-initial.y-initial.height)<=2);
        const stateBox=await page.locator('#fallback-save').boundingBox();
        assert(footerBefore.x+footerBefore.width-(stateBox.x+stateBox.width)<=18);
        await mode(page,'Automatic');
        await page.getByRole('radio',{name:'6 total',exact:true}).check();
        await advanced.locator(':scope > summary').click();
        const footerWhenDirty=await footer.boundingBox();
        await advanced.getByRole('button',{name:'Reload saved settings'}).scrollIntoViewIfNeeded();
        assert.equal(await scroll.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
        assert.equal(await scroll.evaluate(node=>node.scrollTop>0),true);
        const footerAfter=await footer.boundingBox(), scrollBox=await scroll.boundingBox();
        assert.deepEqual(footerAfter,footerWhenDirty);
        assert(scrollBox.y+scrollBox.height<=footerAfter.y);
        assert.equal(await footer.locator('.fallback-icon-pending').isVisible(),true);
        if(process.env.TOOLS_SCREENSHOT_DIR) {
            const shot=async (tab,label)=>{
                await page.getByRole('tab',{name:tab,exact:true}).click();
                await modal(page).screenshot({path:process.env.TOOLS_SCREENSHOT_DIR+'/TARVX-Tools-Polish-'+label+'-'+width+'.png'});
            };
            await page.getByRole('tab',{name:sections.models}).click();
            await page.getByRole('radio',{name:'Automatic',exact:true}).check();
            await save(page);
            await openModels(page);
            await shot(sections.models,'Models');
            if(width===1440)await shot(sections.quick,'Quick-Prompts');
            if(width===390)await shot(sections.repeat,'Auto-Repeat');
        }
        await page.locator('#tools-close').click();
        await modal(page).waitFor({state:'hidden'});
    },{viewport:{width,height:840},hasTouch:width<=390,reducedMotion:'reduce'});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
