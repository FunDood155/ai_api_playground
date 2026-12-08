/* Groq auxiliary UI guards on actual versioned exchanges; synthetic providers only. */
'use strict';
const assert=require('node:assert/strict');
const main=require('./regeneration.cjs');
main(async({scenario,open})=>{
  for(const model of ['groq:openai/gpt-oss-20b','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b','openrouter:baidu/ernie-5.5-flash-preview:free','openrouter:nvidia/nemotron-3.5-lightning:free','openrouter:particle-ai/particle-1:free'])await scenario(model+' Groq disables regenerate/edit-and-resend and restores Gemini controls while retaining version viewing',async(page,context)=>{
    await open(page,context);
    const regenerate=page.locator('#message-2').getByRole('button',{name:'Regenerate Response',exact:true});
    const edit=page.locator('#message-1').getByRole('button',{name:'Edit sent prompt'});
    await regenerate.waitFor();
    await page.waitForFunction(()=>!window.tarvxChat.state().blocked);
    await page.locator('#message-2').hover();
    await regenerate.click();
    await page.locator('#message-2').getByText('2 / 2',{exact:true}).waitFor();
    await page.locator('#model-selector').selectOption(model);
    await page.waitForFunction(()=>!modelSaving);
    await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='true');
    assert.equal(await edit.isDisabled(),true);
    await page.locator('#message-2').hover();
    await page.locator('#message-2').getByRole('button',{name:'Previous response version'}).click();
    await page.locator('#message-2').getByText('1 / 2',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-2 .ai-response').innerText(),'Synthetic saved reply');
    assert.equal(await page.locator('#composer-route-order li').count(),1);
    await page.locator('#prompt-input').fill('Editable draft');assert.equal(await page.locator('#improve-prompt').isEnabled(),true);
    let requests=0;page.on('request',r=>{if(r.method()==='POST'&&/regeneration$/.test(r.url()))requests++;});
    await regenerate.evaluate(n=>n.click());await edit.evaluate(n=>n.click());
    assert.equal(requests,0);assert.equal(await page.locator('.exchange-editor').count(),0);
    assert.equal(await page.locator('#message-1').getByRole('button',{name:'Delete sent prompt'}).isEnabled(),true);
    await page.locator('#model-selector').selectOption('gemini-3.6-flash');await page.waitForFunction(()=>!modelSaving);
    await page.waitForFunction(()=>document.querySelector('.regenerate-response-button')?.getAttribute('aria-disabled')==='false');
    assert.equal(await edit.isEnabled(),true);
  });
},{groq:true,openrouter:true,legacyRegeneration:true}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
