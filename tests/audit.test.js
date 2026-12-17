const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../matching");
const C = require("../creative");
const writer = (id,bio,tags=[],roles=[])=>({id,name:id,bio,tags,roles});
const session = (...slots)=>({plan:M.plan({slots})});
const rank = (slot,pool,options={})=>C.rank({...session(slot),...options},pool,()=>true).all;
function researched(w,terms,status="accepted") {
  return {...w,webResearch:{name:w.name,status,sources:[{project:"",terms,links:[],fact:"Style",url:"https://example.org/"}]}};
}

test("placeholder bios never reuse empty AI output or queue filler for enrichment",()=>{
  for (const bio of ["TBD","n/a","Bio pending update.","Not provided","-","Unknown"]) {
    assert.equal(M.hasBio({bio}),false);
    assert.equal(M.creativeText({bio}),"");
    assert.equal(M.isCurrent({bio,aiProfile:{source:M.sourceKey(bio),items:[]}}),false);
  }
  assert.match(M.creativeText({bio:"TBD",notes:"Credits: Avery - Version"}),/Avery/);
  assert.equal(M.hasBio({bio:"Singer."}),true);
});

test("names, playlists, credits and background are not a genre specialty",()=>{
  const pool=[
    writer("A","Producer. Recent collaborators include A. Waterhouse.",["house"]),
    writer("B","Producer. Inspired by Meduza.",["house","edm","dance"]),
    writer("C","Producer. Credits: Avery — Title • House Band — Demo",["house"]),
    writer("D","Producer who developed a connection with house as a child.",["house"]),
    writer("E","Producer. Renowned for innovative deep house."),
    writer("F","Producer.",["house"]),
  ];
  const result=rank({role:"producer",required:[["house"]]},pool);
  assert.deepEqual(M.ids(result),["E","F"]);
  assert.deepEqual(pool[0].tags,["house"]);
  for (const [bio,term] of [["Singer on playlists like Pop Daily","pop"],["Soulful singer","r&b"],["Singer inspired by Dua Lipa","pop"]]) {
    assert.equal(rank({role:"singer",required:[[term]]},[writer("A",bio,[term])]).length,0);
  }
});

test("outside dance ranks real primary activity over occasional work and a job title",()=>{
  const pool=[writer("A","Dance singer-songwriter."),writer("B","Dance singer. Occasionally sings folk."),writer("C","Folk singer. Also sings dance.")];
  const result=rank({role:"singer",preferBeyondDance:true},pool);
  assert.deepEqual(M.ids(result),["C","B","A"]);
  assert.ok(result[0].score>result[1].score && result[1].score>result[2].score);
  assert.match(result[2].reasons,/Other genres unconfirmed/);
  assert.equal(M.outsideDance(M.profile(writer("D","Indie pop singer."))).length,1);
});

test("accepted research corroborates eligible skills only, pending or renamed sources do not count",()=>{
  const pool=[writer("A","Producer.",["house"]),researched(writer("B","Producer.",["house"]),["house"]),
    researched(writer("C","Producer."),["house"]),researched(writer("D","Producer.",["house"]),["house"],"review"),
    {...researched(writer("E","Producer.",["house"]),["house"]),name:"Changed"}];
  const slot={role:"producer",required:[["house"]]};
  const result=rank(slot,pool);
  assert.deepEqual(M.ids(result),["B","A","E","D"]);
  assert.match(result[0].reasons,/Research also supports/);
  assert.deepEqual(M.ids(rank(slot,pool,{useResearch:false})),["A","B","E","D"]);
});

test("the strongest taste evidence wins regardless of trait or source order",()=>{
  const w=researched(writer("A","Country singer.",["dark"]),["dark"]);
  const f=researched(writer("F","Artist."),["dark","country"]);
  const slot={role:"singer"};
  const first=rank(slot,[w,f],{focus:{id:"F",label:"F"}})[0];
  assert.match(first.reasons,/Shares country \(bio\)/);
  assert.match(rank({...slot,preferred:["dark"]},[w])[0].reasons,/dark \(research\)/);
  assert.equal(rank({...slot,preferred:["intimate"]},[researched(w,["breathy"])])[0].covered.includes("intimate"),true);
});

test("team-reviewed work outranks the same unreviewed credit, and private notes stay out of proof",()=>{
  const a={...writer("A","Producer."),notes:"Org • Credits: Star - Song Private: personal notes"};
  const b={...writer("B","Producer."),creditReviews:[{artist:"Star",type:"Production",work:"Song"}]};
  const result=rank({role:"producer",credits:[["Star"]]},[a,b]);
  assert.deepEqual(M.ids(result),["B","A"]);
  assert.doesNotMatch(JSON.stringify(result[1].proofs),/personal|Private/);
});

test("repeat roles keep independent genres and counts while durations never create seats",()=>{
  const role="co-writer";
  for (const text of ["two writers","two songwriters","two pop lyricists","2 co-writers"]) {
    for (const slots of [[{role}],[{role},{role}]]) assert.equal(M.ground(text,{slots}).slots.length,2);
  }
  assert.equal(M.ground("two weeks in town, need a writer",{slots:[{role},{role}]}).slots.length,1);
  const p={role:"producer",required:[["house"]]};
  const plan=M.ground("house producer and a pop producer",{slots:[p,p]});
  assert.deepEqual(plan.slots.map(s=>s.required),[[["house"]],[["pop"]]]);
  const {lists}=M.rank({plan},[writer("A","House producer."),writer("B","Pop producer.")],()=>true);
  assert.deepEqual(M.ids(M.propose(lists,plan,0).members),["A","B"]);
});

test("not too is a preference while no remains a strict exclusion",()=>{
  const slot={role:"producer",exclude:["commercial"],required:[["commercial"]]};
  const pool=[writer("A","Commercial producer."),writer("B","Producer.")];
  const run=text=>M.rank({plan:M.ground(text,{slots:[slot]})},pool,()=>true).all;
  assert.deepEqual(M.ids(run("producer, not too commercial")),["B","A"]);
  assert.deepEqual(M.ids(run("producer, no commercial")),["B"]);
});

test("combined results retain pinned assignments even if another slot scores higher",()=>{
  const s=session({role:"producer",pin:"A",preferred:["funk"]},{role:"singer"});
  const pool=[writer("A","Producer and singer."),writer("B","Funk producer and singer.")];
  const {all}=M.rank(s,pool,()=>true);
  assert.equal(all[0].writer.id,"A");
  assert.equal(all[0].role,"producer");
  assert.ok(all[0].pinned);
});

test("audit snapshots isolate research and flag unconfirmed preferences without dropping eligible writers",()=>{
  const w=researched(writer("A","Country writer."),["storytelling"]);
  const profile=M.profile(w);
  const snapshot=new Map([[w,profile]]);
  const s=session({role:"co-writer",required:[["country"]],preferred:["storytelling"]});
  const run=useResearch=>C.rank({...s,useResearch},[w],()=>true,[],[],snapshot).all[0];
  const on=run(true), off=run(false);
  assert.equal(on.missingStyle,false);
  assert.equal(off.missingStyle,true);
  assert.match(off.reasons,/No preference evidence/);
  assert.deepEqual(off.unconfirmed,["storytelling"]);
  assert.deepEqual(on.profile.research,["storytelling"]);
  assert.deepEqual(off.profile.research,[]);
  assert.equal(profile.research,undefined);
  assert.equal(on.score,rank(s.plan.slots[0],[w])[0].score);
});
