// The Analyze button once blamed the ruleset for a mistake in the counting: steals
// were scored as plain answers and only the first 1000 rows were ever read.
const path=require('path'), fs=require('fs'), vm=require('vm');
const root=path.join(__dirname,'..');
const S=require(path.join(root,'stats.js'));
let fail=0; const chk=(n,c)=>{console.log((c?'PASS ':'FAIL ')+n); if(!c)fail++;};
const T0=Date.parse('2026-12-01T20:00:00Z'); let id=0;
const at=(min,o)=>({id:String(++id).padStart(6,'0'),player_id:'p1',category:'History',tier:200,correct:false,is_steal:false,
  mode:'normal',difficulty_ruleset_version:2,attempted_at:new Date(T0+min*60000).toISOString(),...o});

(async()=>{
// every row is read, not just the first page
const big=Array.from({length:2345},(_,i)=>i); let calls=0;
const got=await S.fetchAll(()=>({range:async(a,b)=>{calls++;return {data:big.slice(a,b+1),error:null};}}));
chk('reads past 1000 rows', got.length===2345 && calls===3 && got[2344]===2344);
let threw=false; try{ await S.fetchAll(()=>({range:async()=>({data:null,error:{message:'x'}})})); }catch(e){threw=true;}
chk('a database error is not mistaken for "no data"', threw);

// one result per question, however many steals
const a=[ at(0,{correct:true}),
  at(5), at(5.1,{is_steal:true,player_id:'p2'}), at(5.2,{is_steal:true,player_id:'p3',correct:true}),
  at(9), at(9.1,{is_steal:true,player_id:'p2'}), at(9.2,{is_steal:true,player_id:'p3'}),
  at(12) ];
const q=S.outcomes(a);
chk('steals never become questions', q.length===4);
chk('outcomes named correctly', q.map(x=>x.outcome).join()==='first,stolen,nobody,untried');
const c=S.someoneByMode(q).normal[200];
chk('someone got it: 2 of 4, 1 unknown', c.ok===2&&c.n===4&&c.untried===1);
chk('null is_steal (old rows) is a first try', S.outcomes([at(0,{is_steal:null})]).length===1);
chk('a steal in another category does not attach', S.outcomes([at(0),at(1,{is_steal:true,correct:true,category:'Art'})])[0].outcome==='untried');
chk('a steal long after does not attach', S.outcomes([at(0),at(60,{is_steal:true,correct:true})])[0].outcome==='untried');

// the question on screen
const qs=[{category:'History',tier:200,asked_at:new Date(T0-120000).toISOString(),fingerprint:'thrown away',answer:'X'},
          {category:'History',tier:200,asked_at:new Date(T0-30000).toISOString(),fingerprint:'short',question:'The full question?',answer:'Y'}];
const m=S.attachQuestions(S.outcomes([at(0)]),qs)[0];
chk('uses the replacement, and the full text', m.question==='The full question?'&&m.answer==='Y');
chk('old rows are marked as cut short', S.attachQuestions(S.outcomes([at(0)]),[qs[0]])[0].question==='thrown away…');
chk('a stale question is not attached', S.attachQuestions(S.outcomes([at(60)]),qs)[0].question===null);

chk('spots number and date questions', S.questionType({category:'History',question:'In what year did it sink?',answer:'1912'})==='number or date'
  && S.questionType({category:'The Human Body',question:'How many bones…',answer:'Two hundred six'})==='number or date');
chk('math puzzles are kept apart', S.questionType({category:'Math Puzzles',question:'How many?',answer:'8'})==='math puzzle');
chk('names stay names', S.questionType({category:'Pop Music',question:'Which band sang it?',answer:'ABBA'})==='name, place or thing');

// a weaker crowd must not look like a harder mode
const mix=[]; for(let i=0;i<200;i++){
  mix.push(at(i*20,{player_id:'strong',mode:'normal',correct:i%10<8}));
  mix.push(at(i*20+5,{player_id:'weak',mode:'easy',correct:i%10<2})); }
const adj=S.compareGroups(S.addExpected(S.outcomes(mix)),r=>r.mode,25);
chk('mode comparison allows for who played', adj.every(g=>Math.abs(g.difference)<=5&&g.evidence==='could be chance'));
const ev=S.evidence(mix,qs,2);
chk('no player ids or names leave the server', !/strong|weak|player_id/.test(JSON.stringify(ev)));
chk('question list is capped', S.evidence(a,qs,2,{maxQuestions:1}).questions.length<=1);

// ── the admin page: prompt and display ────────────────────────────────────
const html=fs.readFileSync(path.join(root,'public','admin.html'),'utf8');
let code=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>'));
code=code.slice(0,code.indexOf('function wireModeSelector'));
const el=()=>({style:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},querySelectorAll:()=>[],innerHTML:'',textContent:''});
const els={}; let reply, sent;
const sb={console,JSON,Date,Math,Number,String,Object,Array,setInterval:()=>1,clearInterval(){},setTimeout,encodeURIComponent,navigator:{},
  document:{getElementById:i=>els[i]||(els[i]=el()),querySelectorAll:()=>[],addEventListener(){}},
  fetch:async(u,o)=>{ if(/evidence/.test(u)) return {ok:true,json:async()=>ev}; sent=JSON.parse(o.body); return {ok:true,json:async()=>reply}; }};
vm.createContext(sb);
vm.runInContext(code+`;globalThis.A={run:runAssistant,md:mdToHTML,table:tierTable,set(s,r,v){LAST_STATS=s;RULESETS=r;SELECTED=v;}};`,sb);
const cell={att:40,ok:18};
sb.A.set({tiersByMode:{normal:{200:cell}},someone:{normal:{200:{n:40,ok:24,untried:3}}},byVersion:{2:{normal:{200:cell}}},totalAll:40},
  [{difficulty_ruleset_version:2,tiers:[75,66,50,33,20].map((pct,i)=>({name:'t'+i,pct,anchor:'a'+i}))}],2);
reply={content:[{type:'text',text:'## Bottom line\n| A | B |\n|---|---|\n| 1 | **2** |\nDone'}],stop_reason:'end_turn'};
await sb.A.run();
const prompt=sent.messages[0].content;
chk('prompt carries both scores', /"first_tries":40/.test(prompt)&&/"someone_got_it_pct":60/.test(prompt));
chk('prompt has no leftovers', !/undefined|NaN|\[object Object\]/.test(prompt));
chk('tables are drawn', /<th>A<\/th>/.test(els.assistOut.innerHTML)&&/<b>2<\/b>/.test(els.assistOut.innerHTML)&&!/---/.test(els.assistOut.innerHTML));
chk('a finished answer has no warning', !/cut off/.test(els.assistOut.innerHTML));
reply={content:[{type:'text',text:'## SQL\n```sql\ninsert into'}],stop_reason:'max_tokens'};
await sb.A.run();
chk('a cut-off answer says so, outside the SQL box', /<\/pre><\/div>[\s\S]*cut off before the end/.test(els.assistOut.innerHTML));
chk('tier table shows both scores', /45%/.test(sb.A.table({}, {normal:{200:cell}},{}, {normal:{200:{n:40,ok:24}}}))&&/someone 60%/.test(sb.A.table({}, {normal:{200:cell}},{}, {normal:{200:{n:40,ok:24}}})));

console.log(fail?('\n'+fail+' FAILED'):'\nstats checks passed'); process.exit(fail?1:0);
})();
