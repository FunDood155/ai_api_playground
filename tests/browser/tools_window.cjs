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
    const modal = page => page.getByRole('dialog',{name:'Tools',exact:true});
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

    for(const width of [1440,768,390,320])await scenario('Tools sections fit and scroll independently at '+width,async page=>{
        await login(page,true);
        await page.evaluate(()=>document.documentElement.dataset.theme='tarvx');
        const before = await page.locator('.chat-main').boundingBox();
        await page.locator('#tools-toggle').click();
        for(const name of Object.values(sections)) {
            await page.getByRole('tab',{name,exact:true}).click();
            assert.equal(await active(page).count(),1);
            assert(await active(page).evaluate(node=>node.scrollWidth<=node.clientWidth));
            assert.deepEqual(await page.locator('.chat-main').boundingBox(),before);
        }
        if(process.env.TOOLS_SCREENSHOT_DIR) {
            const shot=async (tab,label)=>{
                await page.getByRole('tab',{name:tab,exact:true}).click();
                await modal(page).screenshot({path:process.env.TOOLS_SCREENSHOT_DIR+'/TARVX-Tools-'+label+'-'+width+'.png'});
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
