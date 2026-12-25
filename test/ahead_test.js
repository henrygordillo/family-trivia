// Building ahead must make taps instant without wasting re-deals, repeating
// itself, leaking answers, or ever being worse than writing on demand.
const fs=require('fs'), vm=require('vm');
const html=fs.readFileSync('index.html','utf8');
let code=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>')).replace(/^\s*init\(\);\s*$/m,'');
code+=`;toast=m=>{};globalThis.__api={pickQ,takeQuestion,startAhead,resetAhead,publicState,saveGame,nextAhead,
  get G(){return G;},get ahead(){return _ahead;},set inGame(v){_inGame=v;}};`;
const el=()=>({style:new Proxy({},{get:()=>'',set:()=>true}),classList:{add(){},remove(){},toggle(){},contains(){return false;}},
  dataset:{},value:'',textContent:'',innerHTML:'',children:[],appendChild(){},addEventListener(){},querySelector(){return el();},
  querySelectorAll(){return [];},focus(){},remove(){},scrollTo(){}});
let writes=0,saved=[],delay=0,answer=n=>'Answer '+n,flying=0,peak=0,down=false,disk='',byCat={};
const sb={document:{getElementById:el,querySelector:el,querySelectorAll:()=>[],createElement:el,addEventListener(){},body:el(),head:el(),visibilityState:'visible'},
  window:{addEventListener(){},scrollTo(){},speechSynthesis:{cancel(){}},history:{pushState(){}}},navigator:{},
  localStorage:{getItem:()=>null,setItem(k,v){disk+=v;},removeItem(){}},speechSynthesis:{cancel(){}},
  setTimeout:(f,ms)=>setTimeout(f,Math.min(ms,ms>=4000?500:5)),clearTimeout:t=>clearTimeout(t),setInterval:()=>1,clearInterval(){},
  fetch:async(u,o)=>{ u=String(u); const b=o&&o.body?JSON.parse(o.body):{};
    if(/recent\//.test(u)) return {ok:true,json:async()=>[]};
    if(/api\/questions$/.test(u)) saved.push(b.answer);
    if(/api\/claude/.test(u)){ if(down) return {ok:false,json:async()=>({})};
      const p=b.messages[0].content; let t;
      if(/^Fact-check/.test(p)) t='ok\nOK';
      else{ const n=++writes; flying++; peak=Math.max(peak,flying); await new Promise(r=>setTimeout(r,typeof delay==='function'?delay(n):delay)); flying--;
        t=JSON.stringify({question:`Q${n} ${p.match(/category "([^"]+)"/)[1]}?`,answer:answer(n)}); }
      return {ok:true,json:async()=>({content:[{type:'text',text:t}]})}; }
    return {ok:true,json:async()=>({})}; },
  console:{log(){},warn(){},error(){}},JSON,Date,Set,Map,Math,Array,Object,String,Number,Boolean,RegExp,Promise,Error,AbortController,
  isNaN,parseInt,parseFloat,encodeURIComponent,Intl,location:{origin:'http://x',search:'',protocol:'http:',host:'x'}};
sb.globalThis=sb; vm.createContext(sb); vm.runInContext(code,sb); const A=sb.__api;
let fail=0; const chk=(n,c)=>{console.log((c?'PASS ':'FAIL ')+n); if(!c)fail++;};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const idle=async()=>{ for(let i=0;i<400;i++){ await wait(5); if(A.ahead.workers===0) return; } };
function board(){ A.G.categories=['Art','History','Music']; A.G.numCats=3; A.G.numQ=5; A.G.used={}; A.G.blocked={'2-4':true}; A.G.qData={}; A.G.askedQuestions=[];
  A.G.players=['a','b']; A.G.turnOrder=[0,1]; A.G.phase='pick'; A.G.curCat=null; A.G.curQ=null; A.resetAhead(); A.inGame=true; writes=0; saved=[]; peak=0; delay=0; answer=n=>'Answer '+n; down=false; }
(async()=>{
board();
chk('nothing is written before the first tap', writes===0&&A.ahead.workers===0);
await A.pickQ(0,0);
chk('the first tap works and starts the rest', !!A.G.qData['0-0'].question&&A.ahead.workers===2);
await idle();
chk('the whole board gets built, minus blocked and played tiles', A.ahead.ready.size===13&&!A.ahead.ready.has('2-4')&&!A.ahead.ready.has('0-0'));
chk('only the question that was seen counts as used', saved.length===1);
const all=[...A.ahead.ready.values()].map(r=>r.q.answer);
const pub=JSON.stringify(A.publicState()); disk=''; A.saveGame();
chk('waiting answers reach neither the other screens nor the saved game', all.every(a=>!pub.includes('"'+a+'"')&&!disk.includes('"'+a+'"')));
A.G.used['0-0']=1; A.G.phase='pick'; const w=writes, want=A.ahead.ready.get('1-2').q.question;
await A.pickQ(1,2);
chk('a built tile is instant: no new writing', A.G.qData['1-2'].question===want&&writes===w);
chk('and is then recorded as used, once', saved.length===2&&!A.ahead.ready.has('1-2'));

board(); delay=20; A.startAhead(); await idle();
chk('two at a time in the background', peak<=2);

board(); answer=n=>'Same '+Math.floor(n/4); await A.pickQ(0,0); await idle();
const an=[...A.ahead.ready.values()].map(r=>r.q.answer).concat(A.G.askedQuestions.map(x=>x.a));
chk('no answer appears twice on a board', new Set(an).size===an.length&&an.length>5);

// tapped while its background attempt is stuck: the fast one must win
board(); await A.pickQ(0,0); await wait(1); await idle(); board(); A.G.used['0-0']=1; A.G.curCat=0;A.G.curQ=0;
delay=n=>n<=2?400:5; A.startAhead(); await wait(15); const busy=[...A.ahead.busy.keys()][0].split('-').map(Number);
A.G.phase='reading'; [A.G.curCat,A.G.curQ]=busy; let t=Date.now(); let q=await A.takeQuestion(...busy);
chk('a slow background attempt never holds up a tap', !!q.question&&Date.now()-t<250);
await wait(450); await idle();
chk('and its late answer is dropped', !A.ahead.ready.has(busy.join('-'))&&saved.length===1&&A.ahead.ready.size>5);
// tapped when the background attempt is nearly done: use it
board(); A.G.used['0-0']=1; delay=n=>n<=2?40:400; A.startAhead(); await wait(20); const b2=[...A.ahead.busy.keys()][0].split('-').map(Number);
t=Date.now(); q=await A.takeQuestion(...b2);
chk('a nearly finished one is used', /^Q[12] /.test(q.question)&&Date.now()-t<250&&saved.length===1);
await wait(450);

board(); delay=10; await A.pickQ(0,0); await wait(30); const old=A.ahead; A.resetAhead(); A.G.categories=['Food','Space','Sport']; A.G.phase='pick'; await wait(80);
chk('a re-deal throws the old board away', A.ahead!==old&&A.ahead.ready.size===0&&A.ahead.busy.size===0);
const w2=writes; await wait(80); chk('and the old workers stop', writes===w2);

board(); delay=10; await A.pickQ(0,0); A.inGame=false; await wait(60); const w3=writes; await wait(60);
chk('leaving the game stops the building', writes===w3&&A.ahead.workers===0);

board(); await A.pickQ(0,0); down=true; await wait(100); await idle(); down=false; A.G.phase='pick'; A.G.used['0-0']=1;
const miss=[0,1,2].flatMap(c=>[0,1,2,3].map(r=>[c,r])).find(([c,r])=>!A.ahead.ready.has(c+'-'+r)&&!(c===0&&r===0));
if(miss) await A.pickQ(...miss);
chk('if building ahead fails, tapping still works as before', !miss||!!A.G.qData[miss.join('-')].question);
console.log(fail?('\n'+fail+' FAILED'):'\nbuild-ahead tests passed'); process.exit(fail?1:0);
})();
