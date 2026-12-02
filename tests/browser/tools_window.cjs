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
    async function save(page) {
        await page.locator('#fallback-save').click();
        await page.getByRole('button',{name:'Save these recipients'}).click();
        await page.waitForFunction(() => !fallbackSaving && !fallbackDirty);
    }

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
        assert.doesNotMatch(await page.locator('#route-details > summary').innerText(),/OpenRouter|Cross-provider/);
        await page.locator('#route-details > summary').click();
        const details = await page.locator('#provider-note').innerText();
        assert.match(details,/Cross-provider.*OpenRouter.*NVIDIA logging/);
        assert.equal((details.match(/\(TARVX Key\)/g)||[]).length,3);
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

    await scenario('Dirty models survive Cancel and a failed save, then clear only on confirmed save or Discard',async page=>{
        await login(page,true);
        await page.locator('#tools-toggle').click();
        const models=page.getByRole('tab',{name:sections.models,exact:true});
        const saveButton=page.locator('#fallback-save');
        const status=page.locator('#fallback-status');
        const review=page.getByRole('dialog',{name:'Unsaved model settings'});
        const isDirty=()=>models.locator('.tools-dirty-mark').isVisible();

        await page.getByRole('radio',{name:'Automatic',exact:true}).check();
        await models.locator('.tools-dirty-mark').waitFor();
        assert.equal(await models.getAttribute('aria-describedby'),'tools-unsaved-description');
        assert.equal(await saveButton.innerText(),'Save settings');
        await page.getByRole('tab',{name:sections.quick}).click();
        assert.equal(await isDirty(),true);
        await page.mouse.click(2,2);
        await review.getByRole('button',{name:'Keep editing'}).click();
        assert.equal(await isDirty(),true);
        assert.equal((await saved(page)).mode,'off');

        const reject=route=>route.request().method()==='POST' ?
            route.fulfill({status:503,json:{error:'Synthetic routing save unavailable.'}}) : route.continue();
        await page.route('**/models/settings',reject);
        await page.mouse.click(2,2);
        await review.getByRole('button',{name:'Save changes'}).click();
        const consent=page.getByRole('dialog',{name:'Review model recipients'});
        await consent.waitFor();
        await page.mouse.click(2,2);
        assert.equal(await modal(page).isVisible(),true);
        if(!await consent.isVisible()) {
            await page.waitForFunction(()=>!fallbackSaving);
            await saveButton.click();
        }
        await consent.getByRole('button',{name:'Save these recipients'}).click();
        await status.filter({hasText:'Synthetic routing save unavailable.'}).waitFor();
        assert.equal(await isDirty(),true);
        assert.equal(await saveButton.getAttribute('data-state'),'error');
        await page.unroute('**/models/settings',reject);
        await page.mouse.click(2,2);
        await review.getByRole('button',{name:'Discard changes'}).click();
        await modal(page).waitFor({state:'hidden'});
        assert.equal((await saved(page)).mode,'off');

        await page.locator('#tools-toggle').click();
        assert.equal(await isDirty(),false);
        await page.getByRole('radio',{name:'Automatic',exact:true}).check();
        await page.mouse.click(2,2);
        await review.getByRole('button',{name:'Save changes'}).click();
        await consent.getByRole('button',{name:'Save these recipients'}).click();
        await modal(page).waitFor({state:'hidden'});
        assert.equal((await saved(page)).mode,'auto');
        await page.evaluate(()=>sessionStorage.removeItem('tarvx-custom-fallback:'+chatPageConfig.userId));
        await page.goto(base+'/?conversation_id=1&tools=models');
        await modal(page).waitFor();
        assert.equal(await isDirty(),false);
        assert.equal(await saveButton.getAttribute('data-state'),'review');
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
        await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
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
        if(process.env.TOOLS_SCREENSHOT_DIR) {
            const shot=async (tab,label)=>{
                await page.getByRole('tab',{name:tab,exact:true}).click();
                await modal(page).screenshot({path:process.env.TOOLS_SCREENSHOT_DIR+'/TARVX-Tools-Polish-'+label+'-'+width+'.png'});
            };
            await page.getByRole('tab',{name:sections.models}).click();
            await page.getByRole('radio',{name:'Automatic',exact:true}).check();
            await save(page);
            await shot(sections.models,'Models');
            if(width===1440)await shot(sections.quick,'Quick-Prompts');
            if(width===390)await shot(sections.repeat,'Auto-Repeat');
        }
        await page.locator('#tools-close').click();
        assert.equal(await modal(page).isHidden(),true);
    },{viewport:{width,height:840},hasTouch:width<=390,reducedMotion:'reduce'});
}}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
