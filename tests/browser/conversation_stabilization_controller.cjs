/* Test current production scroll and model-label controllers with synthetic geometry.
 * Does not claim browser paint or filmstrip coverage. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const chatCode=fs.readFileSync(path.join(root,'static/chat_page.js'),'utf8');
const regenCode=fs.readFileSync(path.join(root,'static/response_regeneration.js'),'utf8');
const template=fs.readFileSync(path.join(root,'templates/index.html'),'utf8');
assert(template.includes('document.addEventListener("DOMContentLoaded", () =>'));
assert(template.includes('initializeHistoryPosition();'));
assert(!chatCode.slice(chatCode.indexOf('window.history.scrollRestoration')).includes('addEventListener("load"'));
const code=chatCode.slice(chatCode.indexOf('    let preservingHistory = false;'),chatCode.indexOf('    // Keep the attachment and textarea'));
let shifted=0, initialized=false, jumped=0, aligned=0, scroll=300;
const chat={scrollHeight:1200,clientHeight:400,get scrollTop(){return scroll;},set scrollTop(n){scroll=Math.max(0,Math.min(n,this.scrollHeight-this.clientHeight));},getBoundingClientRect:()=>({top:0}),querySelectorAll:()=>[anchor],querySelector:()=>null};
const anchor={isConnected:true,getBoundingClientRect:()=>({top:300+shifted-scroll,bottom:500+shifted-scroll})};
const window={history:{},location:{search:''}};
const ctx={chat,window,location:window.location,URLSearchParams,promptInput:{value:''},document:{querySelector:()=>null,documentElement:{classList:{contains:()=>initialized}}},jumpToSearchedMessage:()=>jumped++,scheduleComposerAlignment:()=>aligned++};
vm.createContext(ctx);vm.runInContext(code,ctx);vm.runInContext(chatCode.slice(chatCode.indexOf('window.history.scrollRestoration')),ctx);
window.tarvxPreserveHistoryPosition(()=>{shifted+=70;chat.scrollHeight+=70;});assert.equal(scroll,370);
scroll=chat.scrollHeight-chat.clientHeight;window.tarvxPreserveHistoryPosition(()=>{chat.scrollHeight+=75;});assert.equal(scroll,chat.scrollHeight-chat.clientHeight);
scroll=0;initialized=true;window.tarvxPreserveHistoryPosition(()=>{chat.scrollHeight+=10;});assert.equal(scroll,0);
vm.runInContext('initializeHistoryPosition()',ctx);assert.equal(scroll,chat.scrollHeight-chat.clientHeight);
window.location.search='?jump_message_id=5';scroll=30;vm.runInContext('initializeHistoryPosition()',ctx);assert.equal(jumped,1);assert.equal(scroll,30);
window.location.search='';chat.querySelector=()=>({});vm.runInContext('initializeHistoryPosition()',ctx);assert.equal(aligned,1);
console.log('PASS initial history placement, search targeting, bottom pinning, mid-history anchor, and short/empty history');
class Node {
 constructor(cls=''){this.className=cls;this.children=[];this.textContent='';this.title='';}
 querySelector(sel){return this.children.find(n=>'.'+n.className===sel)||null;}
 append(n){n.parent=this;this.children.push(n);}
 before(n){message.append(n);}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
}
const message=new Node(),response=new Node('ai-response'),line=new Node('ai-model-line'),label=new Node('ai-model-label'),fallback=new Node('fallback-label');
message.append(line);line.append(label);line.append(fallback);message.append(response);
label.textContent='Model A';label.title='API model version: v1';fallback.textContent='Backup response';
const originalAiMarkdown=new WeakMap([[response,'source']]);let parsed=0;
const rectx={message,originalAiMarkdown,updateCopyRevision:()=>{},currentExchange:()=>null,renderAiMarkdown:()=>parsed++,chatPageConfig:{modelCatalog:{a:{label:'Model A'},b:{label:'Model B'}}},document:{createElement:()=>new Node()},version:{content:'source',ai_model_id:'a',ai_model_version:'v1',ai_preferred_model_id:'b'}};
message.id='message-1';vm.createContext(rectx);
vm.runInContext(regenCode.slice(regenCode.indexOf('    function display(message, version)'),regenCode.indexOf('    function render()',regenCode.indexOf('    function display(message, version)'))),rectx);
vm.runInContext('display(message,version)',rectx);assert.equal(message.querySelector('.ai-model-line'),line);assert.equal(line.querySelector('.ai-model-label'),label);assert.equal(line.querySelector('.fallback-label'),fallback);assert.equal(parsed,0);
rectx.version={...rectx.version,ai_model_id:'b',ai_model_version:'v2',ai_preferred_model_id:'b'};vm.runInContext('display(message,version)',rectx);
assert.equal(message.querySelector('.ai-model-line'),line);assert.equal(label.textContent,'Model B');assert.equal(label.title,'API model version: v2');assert.equal(line.querySelector('.fallback-label'),null);assert.equal(parsed,0);
console.log('PASS regeneration metadata identity, changed model/version/fallback and unchanged Markdown');
