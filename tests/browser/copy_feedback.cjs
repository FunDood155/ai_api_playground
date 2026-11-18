/* UI_12 controller-level checks. Runs production Copy handlers in a small DOM double.
 * No browser/layout or real system clipboard verification is claimed. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../static/chat_page.js'),'utf8');
const handler=source.slice(source.indexOf('    // One last successful in-app Copy,'),source.indexOf('    let isRequestInProgress = false;'));
assert(handler.includes('clipboard.writeText'));
let click,mutation,pending,fail=false,writes=[],timers=[];
const originalAiMarkdown=new WeakMap();
function control(kind,text){
  const response={},message={dataset:{},classList:{contains:n=>n==='ai-message'&&kind!=='user'},
    contains:n=>n.message===message,querySelector:selector=>selector==='.ai-response'?response:{textContent:message.source}};
  message.source=text;originalAiMarkdown.set(response,text);
  const button={message,dataset:{},isConnected:true,disabled:false,attributes:{},
    icon:{innerHTML:''},feedback:{textContent:''},
    matches:selector=>selector==='.copy-code-button'&&kind==='code',
    closest(selector){
      if(selector==='.copy-message-button, .copy-code-button')return this;
      if(selector==='.message')return message;
      if(selector==='.ai-message')return kind!=='user'?message:null;
      if(selector==='.code-block')return {querySelector:()=>({textContent:message.source})};
      return null;
    },
    querySelector:selector=>kind==='code'?null:selector==='.copy-message-icon'?button.icon:button.feedback,
    setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},
    getAttribute(name){return this.attributes[name]??null;}};
  return {button,message,response};
}
const context={originalAiMarkdown,chat:{addEventListener:(type,fn)=>{assert.equal(type,'click');click=fn;}},
  MutationObserver:class{constructor(fn){mutation=fn;}observe(){}},
  MESSAGE_COPY_ICON:'copy',MESSAGE_CHECK_ICON:'check',MESSAGE_COPY_ERROR_ICON:'error',
  navigator:{clipboard:{writeText:async text=>{writes.push(text);if(pending)await pending;if(fail)throw Error('Synthetic clipboard denial');}}},
  setTimeout:fn=>{timers.push(fn);return fn;},clearTimeout:fn=>{timers=timers.filter(t=>t!==fn);}};
vm.createContext(context);vm.runInContext(handler,context);
const user=control('user','Exact user\ntext'),ai=control('ai','Original **Markdown**\n'),code=control('code','const exact = 1;\n');
const copy=c=>click({target:c.button});
(async()=>{
  await copy(user);assert.equal(user.button.dataset.copyState,'success');assert.equal(timers.length,0,'no success reset timer');
  await copy(user);assert.equal(user.button.dataset.copyState,'success','same control can be copied again');
  await copy(ai);assert.equal(user.button.dataset.copyState,undefined);assert.equal(ai.button.dataset.copyState,'success');
  await copy(code);assert.equal(ai.button.dataset.copyState,undefined);assert.equal(code.button.dataset.copyState,'success');
  assert.deepEqual(writes,['Exact user\ntext','Exact user\ntext','Original **Markdown**\n','const exact = 1;\n']);
  fail=true;await copy(ai);assert.equal(ai.button.dataset.copyState,'failed');assert.equal(code.button.dataset.copyState,'success','failure preserves another successful marker');
  for(const timer of [...timers])timer();assert.equal(code.button.dataset.copyState,'success');fail=false;
  await copy(user);assert.equal(code.button.dataset.copyState,undefined);
  let release;pending=new Promise(resolve=>release=resolve);const slow=copy(ai),count=writes.length;
  await copy(code);assert.equal(writes.length,count,'overlapping clipboard writes are blocked across controls');
  originalAiMarkdown.set(ai.response,'Changed before acknowledgment');release();await slow;pending=null;
  assert.equal(ai.button.dataset.copyState,undefined,'changed source cannot receive stale success');
  assert.equal(user.button.dataset.copyState,undefined,'the successful stale copy also retires the previous marker');
  await copy(code);code.button.isConnected=false;mutation();assert.equal(code.button.dataset.copyState,undefined,'removed controls lose feedback');code.button.isConnected=true;
  await copy(user);user.message.source='Edited user prompt';mutation();assert.equal(user.button.dataset.copyState,undefined);
  await copy(ai);ai.message.dataset.copyRevision='different revision, even if text identical';mutation();assert.equal(ai.button.dataset.copyState,undefined);
  await copy(user);pending=new Promise(resolve=>release=resolve);const detached=copy(code);code.button.isConnected=false;release();await detached;pending=null;
  assert.equal(user.button.dataset.copyState,undefined);assert.equal(code.button.dataset.copyState,undefined);
  console.log('PASS Copy controller: shared persistence, exact sources, failures, serialized writes, stale/removed content and revision fencing');
})().catch(error=>{console.error(error);process.exitCode=1;});
