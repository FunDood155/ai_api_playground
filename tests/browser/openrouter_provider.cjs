/* The same provider regression scenarios, with separate synthetic OpenRouter state. */
'use strict';
require('./groq_provider.cjs')({openrouter:true}).then(code=>{process.exitCode=code;}).catch(error=>{console.error(error);process.exitCode=1;});
