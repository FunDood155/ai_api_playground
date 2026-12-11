/* Controller-level regression for deferred/slow/failed receipt loads; no browser or network. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
class Node {
    constructor(tag,text=''){this.tag=tag;this.textContent=text;this.children=[];this.attrs=new Map();this.dataset={};this.isConnected=true;}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(k,v){this.attrs.set(k,v);}
    hasAttribute(k){return this.attrs.has(k);}
    removeAttribute(k){this.attrs.delete(k);}
    addEventListener(){}
    after(){}
    closest(){return null;}
    querySelector(s){return this.children.find(n=>s.startsWith('.assistant-result')&&n.className==='assistant-result'||s==='.ai-response'&&n.className==='ai-response')||null;}
    allText(){return this.textContent+this.children.map(n=>n.allText()).join(' ');}
}
const markdown=new WeakMap();
function message(id,kind){
    const m=new Node('div'),response=new Node('div',kind+' saved response'),box=new Node('div');
    response.className='ai-response';response.setAttribute('data-assistant-pending','');
    box.className='assistant-result';box.dataset.assistantDetail=JSON.stringify({kind,prompt_id:id,requested:1,pending:1});
    markdown.set(response,'**'+response.textContent+'**');m.append(box,response);
    return {m,response,box};
}
const older=message('1','memory_action'),latest=message('2','task_action');
const requests=new Map(),timers=new Map();let observed,intersection;
const context={
    document:{createElement:tag=>new Node(tag),createTextNode:text=>new Node('#text',text),body:new Node('body'),querySelector:()=>null,querySelectorAll:()=>[older.m,latest.m]},
    window:{},conversationIdInput:{value:'1'},csrfToken:'fixture',originalAiMarkdown:markdown,
    renderAiMarkdown:(node,source)=>{markdown.set(node,source);node.textContent=source;node.replaceChildren();},
    IntersectionObserver:class {constructor(cb){intersection=cb;} observe(node){observed=node;} unobserve(){}},
    AbortController,URLSearchParams,location:{search:''},
    setTimeout:(fn,ms)=>{assert.equal(ms,15000);const id=Symbol();timers.set(id,fn);return id;},
    clearTimeout:id=>timers.delete(id),
    fetch:(url,opts)=>new Promise((resolve,reject)=>{requests.set(url,{resolve,reject});opts.signal.addEventListener('abort',()=>reject(Error('timeout')));})
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../static/assistant_results.js'),'utf8'),context);
const originalOlder=markdown.get(older.response),originalLatest=markdown.get(latest.response);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
    assert.equal(observed,older.m);
    assert.equal(requests.size,1,'older status check remains deferred');
    for(const x of [older,latest]){
        assert.equal(x.response.hasAttribute('data-assistant-pending'),false,'saved response is immediately visible');
        assert(x.response.textContent.endsWith('saved response'));
        assert(!x.box.allText().includes('Review actions'));
    }
    assert(older.box.allText().includes('current action status not verified'));
    assert(latest.box.allText().includes('checking current action status'));
    intersection([{isIntersecting:true,target:older.m}]);
    assert.equal(requests.size,2);
    assert.equal(older.response.hasAttribute('data-assistant-pending'),false);
    assert(older.box.allText().includes('checking current action status'));
    // Simulate the older request timing out while the latest succeeds.
    const latestRequest=requests.get('/assistant/chat-result/1/2');
    latestRequest.resolve({ok:true,json:async()=>({tasks:[],reviews:[{kind:'task_create',state:'pending',ordinal:0,task_data:{title:'Example'}}]})});
    await tick();
    assert(latest.box.allText().includes('Review actions'));
    assert(latest.response.children.some(n=>n.className==='assistant-action-summary'));
    assert.equal(markdown.get(latest.response),originalLatest);
    assert.equal(timers.size,1);[...timers.values()][0]();
    await tick();
    assert.equal(older.response.hasAttribute('data-assistant-pending'),false);
    assert.equal(markdown.get(older.response),originalOlder);
    assert(older.response.textContent.endsWith('saved response'));
    assert(older.box.allText().includes('Current status unavailable'));
    assert(!older.box.allText().includes('Review actions'));
    console.log('PASS historical receipt: deferred, slow, successful and timed-out status; saved content and verification gate preserved');
})().catch(error=>{console.error(error);process.exitCode=1;});
