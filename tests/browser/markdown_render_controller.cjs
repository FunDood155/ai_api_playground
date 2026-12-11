/* Standalone controller checks, not a browser or sanitizer integration test. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../../static/markdown_render.js'),'utf8');
let sourceSeen, sanitized, options, stage;
const classes=new Set();
const response={classList:{add:n=>classes.add(n),remove:n=>classes.delete(n)},textContent:'',replaceChildren(...nodes){assert.equal(stage.childNodes[0],nodes[0]);this.nodes=nodes;}};
const context={document:{createElement(){stage={childNodes:[],querySelectorAll:()=>[],set innerHTML(value){assert.equal(value,'safe');this.childNodes=[{textContent:value}];}};return stage;}},
  marked:{parse(source){sourceSeen=source;return 'parsed';}},
  DOMPurify:{sanitize(html,opts){sanitized=html;options=opts;return 'safe';}},response};
vm.createContext(context);vm.runInContext(src,context);
const original='**exact**\n<iframe>untrusted</iframe>';
context.source=original;vm.runInContext('renderAiMarkdown(response,source)',context);
assert.equal(sourceSeen,original);assert.equal(sanitized,'parsed');assert(options.FORBID_TAGS.includes('iframe'));assert(options.FORBID_ATTR.includes('style'));
assert.equal(vm.runInContext('originalAiMarkdown.get(response)',context),original);assert.equal(response.nodes[0].textContent,'safe');
for (const failure of [undefined,{isSupported:false,sanitize(){throw Error('should not call');}},{sanitize(){throw Error('synthetic failure');}}]){
  context.DOMPurify=failure;vm.runInContext('renderAiMarkdown(response,source)',context);
  assert.equal(response.textContent,original);assert(classes.has('markdown-fallback'));assert.equal(vm.runInContext('originalAiMarkdown.get(response)',context),original);
}
console.log('PASS detached rendering, sanitization options, exact source and fail-closed plain-text fallback');
