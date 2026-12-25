// The fact check must catch bad questions and must never be able to stop a game.
const fs=require('fs'), vm=require('vm');
const html=fs.readFileSync('index.html','utf8');
let code=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>')).replace(/^\s*init\(\);\s*$/m,'');
code+=`;toast=m=>globalThis.__toasts.push(m);globalThis.__api={fetchQ,factCheck,checkPrompt,publicState,get G(){return G;}};`;
const el=()=>({style:new Proxy({},{get:()=>'',set:()=>true}),classList:{add(){},remove(){},toggle(){},contains(){return false;}},
  dataset:{},value:'',textContent:'',innerHTML:'',children:[],appendChild(){},addEventListener(){},querySelector(){return el();},
  querySelectorAll(){return [];},focus(){},remove(){}});
let written=[], verdict, prompts, flags, saved, recent=[], checks, hang;
const say=t=>({ok:true,json:async()=>({content:[{type:'text',text:t}]})});
const sb={document:{getElementById:el,querySelector:el,querySelectorAll:()=>[],createElement:el,addEventListener(){},body:el(),head:el(),visibilityState:'visible'},
  window:{addEventListener(){},speechSynthesis:{cancel(){}},history:{pushState(){}}},navigator:{},
  localStorage:{getItem:()=>null,setItem(){},removeItem(){}},speechSynthesis:{cancel(){}},
  setTimeout:(f,ms)=>setTimeout(f,ms>=4000?60:Math.min(ms,5)),clearTimeout:t=>clearTimeout(t),setInterval:()=>1,clearInterval(){},
  fetch:async(u,o)=>{ u=String(u); const b=o&&o.body?JSON.parse(o.body):{};
    if(/recent\//.test(u)) return {ok:true,json:async()=>recent};
    if(/api\/flags/.test(u)){ flags.push(b); return {ok:true,json:async()=>({})}; }
    if(/api\/questions$/.test(u)){ saved.push(b); return {ok:true,json:async()=>({})}; }
    if(/api\/claude/.test(u)){ const p=b.messages[0].content;
      if(/^Fact-check/.test(p)){ checks.push(p); if(hang) return new Promise(()=>{}); const v=verdict(checks.length,p); if(v instanceof Error) throw v; return typeof v==='string'?say(v):v; }
      prompts.push(p); const n=prompts.length; return say(JSON.stringify(written[n-1]||{question:'Question '+n+'?',answer:'Answer '+n})); }
    return {ok:true,json:async()=>({})}; },
  console:{log(){},warn(){},error(){}},JSON,Date,Set,Map,Math,Array,Object,String,Number,Boolean,RegExp,Promise,Error,AbortController,
  isNaN,parseInt,parseFloat,encodeURIComponent,Intl,location:{origin:'http://x',search:'',protocol:'http:',host:'x'},__toasts:[]};
sb.globalThis=sb; vm.createContext(sb); vm.runInContext(code,sb); const A=sb.__api;
let fail=0; const chk=(n,c)=>{console.log((c?'PASS ':'FAIL ')+n); if(!c)fail++;};
const doubts=()=>sb.__toasts.filter(t=>/fact check/i.test(t));
const go=async(v,o={})=>{ prompts=[];flags=[];saved=[];checks=[];written=o.written||[];recent=o.recent||[];hang=!!o.hang;sb.__toasts.length=0;verdict=v;A.G.askedQuestions=[]; return A.fetchQ('History',1); };
(async()=>{
const has=(p,n)=>p.includes('Question '+n+'?');
let q=await go(()=>'Correct.\nOK');
chk('a good question goes straight through', /^Question [123]\?$/.test(q.question)&&prompts.length===3&&!flags.length&&!doubts().length);
chk('exactly one question goes into the history', saved.length===1&&saved[0].question===q.question);

// lanes 1-3 all fail, so a second round has to happen
q=await go((n,p)=>[1,2,3].some(k=>has(p,k))?'Relativity was Einstein.\nREJECT':'Fine.\nOK');
chk('bad questions are replaced', !/^Question [123]\?$/.test(q.question)&&!doubts().length);
chk('the writer is told what was wrong', /REJECTED BY A FACT-CHECKER[\s\S]*Question 1\?[\s\S]*Relativity was Einstein/.test(prompts[prompts.length-1])&&!/REJECTED BY/.test(prompts[0]));
chk('rejected ones are saved with the reason', flags.length===3&&flags.every(f=>f.reason==='auto_check'&&/Einstein/.test(f.explanation)&&f.tier===200)&&flags[0].question==='Question 1?');

q=await go((n,p)=>has(p,2)?'Fine.\nOK':'Bad.\nREJECT');
chk('one clean question out of three is enough', q.question==='Question 2?'&&saved.length===1);

q=await go(()=>'Secret reason: the answer is Bob.\nREJECT');
chk('gives up and still plays a question', /^Question \d\?$/.test(q.question)&&checks.length<=7&&saved.length===1);
chk('and warns the host once, without the reason', doubts().length===1&&!/Bob|Secret/.test(doubts()[0]));

const t=Date.now(); q=await go(null,{hang:true});
chk('a check that hangs lets the question through', /^Question/.test(q.question)&&Date.now()-t<1500&&!doubts().length);
chk('a network error lets it through', /^Question/.test((await go(()=>new Error('down'))).question)&&!flags.length);
chk('a server error lets it through', /^Question/.test((await go(()=>({ok:false,json:async()=>({})}))).question)&&!flags.length);
chk('a reply with no verdict lets it through', /^Question/.test((await go(()=>'I am not sure about this')).question)&&!flags.length);
await go(()=>'No reason to REJECT it.\nOK');
chk('"REJECT" inside the reasoning is not a verdict', !flags.length);
verdict=()=>'Wrong.\n**REJECT**.';
chk('punctuation does not hide a verdict', (await A.factCheck({question:'q',answer:'a'})).ok===false);

const rep=[{fingerprint:'x',answer:'Same',asked_at:'2026-01-01'}], same=Array(9).fill({question:'Old one?',answer:'Same'});
q=await go(()=>'ok\nOK',{recent:rep,written:same});
chk('repeats are not checked until one is needed', q.question==='Old one?'&&checks.length===1&&prompts.length===9);
chk('the writer is told it just repeated itself', /ALREADY USED[\s\S]*Same/.test(prompts[8])&&!/just tried/.test(prompts[0]));
q=await go(()=>'bad\nREJECT',{recent:rep,written:same});
chk('a repeat that fails the check still warns', q.question==='Old one?'&&doubts().length===1);
let died=false; const f=sb.fetch; sb.fetch=async(u,o)=>/api\/claude/.test(u)?{ok:false,json:async()=>({})}:f(u,o);
try{ await go(()=>'ok\nOK'); }catch(e){ died=/failed/.test(e.message); } sb.fetch=f;
chk('if the AI is down it still ends with the usual retry message', died);
chk('no check details reach the other screens', !/fact.?check|REJECT/i.test(JSON.stringify(A.publicState())));
console.log(fail?('\n'+fail+' FAILED'):'\nfact check tests passed'); process.exit(fail?1:0);
})();
