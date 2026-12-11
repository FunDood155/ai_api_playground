/* Isolated browser test: real production renderer/CSS and controlled receipt latency.
 * Set BROWSER_ASSET_DIR to the pinned Marked/DOMPurify assets.
 */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..');
const template=fs.readFileSync(path.join(root,'templates/index.html'),'utf8');
const initial=template.match(/<script nonce="\{\{ csp_nonce\(\) \}\}">\s*(if \(typeof renderSavedAiMarkdown[\s\S]*?)<\/script>/)[1];
const after=template.match(/<script nonce="\{\{ csp_nonce\(\) \}\}">\s*(\/\/ If assistant hydration[\s\S]*?)<\/script>/)[1];
assert.match(template,/<template class="markdown-source">\{\{ message.content \}\}<\/template>/);
const asset=process.env.BROWSER_ASSET_DIR;
assert(asset,'BROWSER_ASSET_DIR must contain the pinned Marked and DOMPurify assets');
const markedPath=path.join(asset,'marked/lib/marked.umd.js');
const purifier=fs.readFileSync(path.join(asset,'dompurify/dist/purify.min.js'));
const source='# Heading\n\n**Strong** with `inline`\n\n```js\nconst n = 1;\n```\n\n|A|B|\n|-|-|\n|1|2|';
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const row={id:'some-id',revision:1,title:'Saved example',status:'todo',priority:'high',due_date:null};
const receipt={id:'receipt-id',ordinal:0,kind:'task_create',state:'pending',task_data:{title:'Review example'}};
const msg=(id,markdown,detail)=>`<div class="message ai-message" id="${id}"><strong>AI</strong>${detail?`<div class="assistant-result" data-assistant-detail="${escape(JSON.stringify(detail))}"></div>`:''}<div class="ai-response"${detail?' data-assistant-pending':''}><template class="markdown-source">${escape(markdown)}</template></div></div>`;
let pending=[];
const server=http.createServer((req,res)=>{
  const send=(body,type='text/html')=>{res.setHeader('Content-Type',type);res.end(body);};
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/marked.js')return send(fs.readFileSync(markedPath),'text/javascript');
  if(u.pathname==='/purify.js')return send(purifier,'text/javascript');
  if(u.pathname.startsWith('/static/'))return send(fs.readFileSync(path.join(root,u.pathname)),u.pathname.endsWith('.css')?'text/css':'text/javascript');
  if(u.pathname.startsWith('/assistant/chat-result/')){
    pending.push(()=>{if(!res.destroyed)send(JSON.stringify(u.pathname.endsWith('/2')?{tasks:[row],reviews:[]}:{tasks:[],reviews:[receipt]}),'application/json');});return;
  }
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'nonce-test'; style-src 'self'");
  send(`<!doctype html><head><link rel=stylesheet href="/static/style.css"><script src="/marked.js"></script><script src="/purify.js"></script><script src="/static/markdown_render.js"></script></head><body><div class=chat>${msg('markdown',source)}${msg('task','| old | table |',{kind:'task_read',prompt_id:'2',task_rows:[row]})}${msg('receipt','**Historical receipt**',{kind:'task_action',prompt_id:'3',requested:1,pending:1})}</div><script nonce=test>${initial}</script><script nonce=test>const conversationIdInput={value:'1'};const csrfToken='fixture';</script><script src="/static/assistant_results.js"></script><script nonce=test>${after}</script></body>`);
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox']});
  try {
    const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // Hold the assistant script at the network boundary; the earlier Markdown
    // must already be formatted and no historical assistant Markdown may paint.
    let release;
    await page.route('**/static/assistant_results.js',route=>new Promise(r=>{release=()=>r(route.continue());}));
    await page.goto(base,{waitUntil:'commit'});
    await page.locator('#markdown h1').waitFor();await page.locator('#markdown .code-block').waitFor();
    assert.equal(await page.locator('#markdown .ai-response').evaluate(n=>originalAiMarkdown.get(n)),source);
    assert.equal(await page.locator('#markdown table').count(),1);
    assert.equal(await page.locator('#task .ai-response').isVisible(),false);
    assert.equal(await page.locator('#receipt .ai-response').isVisible(),false);
    assert.equal(await page.locator('#markdown .markdown-source').count(),0);
    await page.evaluate(()=>{const node=document.createElement('div');renderAiMarkdown(node,'<iframe src=https://example.test></iframe><img src=x onerror=alert(1)>');if(node.querySelector('iframe,[onerror]'))throw Error('Unsafe HTML survived');});
    release();await page.locator('#task .assistant-task-table').waitFor();
    assert.equal(await page.locator('#task .assistant-task-table button').isDisabled(),true);
    await page.locator('#task select').evaluate(n=>window.savedFilter=n);
    await page.locator('#receipt .ai-response strong').waitFor();
    assert.equal(await page.locator('#receipt .ai-response strong').innerText(),'Historical receipt');
    await page.locator('#receipt .assistant-result').getByText('Saved response · checking current action status…',{exact:true}).waitFor();
    assert.equal(await page.locator('#receipt .assistant-result').getByRole('button',{name:'Review actions'}).count(),0);
    await page.waitForFunction(()=>document.querySelector('#receipt .assistant-result[data-hydrated]'));
    for(let i=0;i<100&&pending.length<2;i++)await new Promise(r=>setTimeout(r,20));
    assert.equal(pending.length,2);pending.splice(0).forEach(fn=>fn());
    await page.locator('#receipt .assistant-action-summary').waitFor();
    await page.locator('#task .assistant-task-table button:enabled').waitFor();
    assert.equal(await page.locator('#task select').evaluate(n=>n===window.savedFilter),true);
    assert.equal(await page.locator('#receipt .ai-response').evaluate(n=>originalAiMarkdown.get(n)),'**Historical receipt**');
    assert.deepEqual(errors,[]);
    console.log('PASS delayed assistant script, verified receipt, stable task table, Markdown/code/table and exact source');
    await page.unroute('**/static/assistant_results.js');
    // Refresh and switch navigation, then fail the receipt verification safely.
    await page.route('**/assistant/chat-result/**',r=>r.abort());
    await page.reload();await page.locator('#receipt .ai-response').waitFor();
    assert.equal(await page.locator('#receipt .ai-response strong').innerText(),'Historical receipt');
    await page.locator('#receipt .assistant-result').getByText('Current status unavailable. Check status before taking action.',{exact:true}).waitFor();
    assert.equal(await page.locator('#receipt .assistant-result').getByRole('button',{name:'Review actions'}).count(),0);
    await page.goto(base+'/?conversation_id=2');
    await page.locator('#markdown h1').waitFor();
    assert.equal(await page.locator('#markdown .ai-response').evaluate(n=>originalAiMarkdown.get(n)),source);
    await page.evaluate(()=>{window.DOMPurify=undefined;renderAiMarkdown(document.querySelector('#markdown .ai-response'),'<img src=x onerror=alert(1)>\n**literal**');});
    assert.equal(await page.locator('#markdown img').count(),0);
    assert.equal(await page.locator('#markdown .markdown-fallback').innerText(),'<img src=x onerror=alert(1)>\n**literal**');
    console.log('PASS refresh, conversation navigation, receipt failure and safe literal fallback');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
