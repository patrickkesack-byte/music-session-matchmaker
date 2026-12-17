const test = require("node:test");
const assert = require("node:assert/strict");
const M=require("../matching");
const C=require("../creative");
const w=(id,bio,roles=[],tags=[])=>({id,name:id,bio,roles,tags});
const rank=(slot,pool)=>M.rank({plan:M.plan({slots:[slot]})},pool,()=>true).all;
const run=(text,role,pool)=>C.rank({plan:M.ground(text,{slots:[{role}]})},pool,()=>true).all;
const keys=list=>list.map(item=>item.key);

test("multiple main roles, genre focus and secondary work retain the original evidence",()=>{
  const bio="Writer and producer specializing in R&B and pop. Also sings on country records. Known for infectious hooks and vivid storytelling.";
  const original=w("A",bio,["artist"],["pop"]);
  const before=JSON.stringify(original);
  const p=M.profile(original);
  assert.deepEqual(keys(p.bio.roles.filter(t=>t.level===3)),["producer","co-writer"]);
  assert.deepEqual(keys(p.bio.genres.filter(t=>t.level===3)),["rnb","pop"]);
  assert.deepEqual(keys(p.bio.roles.filter(t=>t.level===1)),["singer"]);
  assert.deepEqual(keys(p.bio.strengths),["hooks","storytelling"]);
  const result=run("country vocalist","singer",[original])[0];
  assert.equal(result.facts[0].clause.quote,"Also sings on country records.");
  assert.match(result.reasons,/Also does/);
  assert.equal(JSON.stringify(original),before);
});

test("tasks and genres on the same clause rank over a disconnected mention or tag",()=>{
  const pool=[
    w("A","Artist",["producer"],["house"]),
    w("B","Primarily a country producer. Occasionally sings on house records."),
    w("C","House producer. Also sings country music."),
    w("D","Guitarist and singer from the country of France."),
  ];
  assert.deepEqual(M.ids(run("house producer","producer",pool)),["C","B","A"]);
  assert.deepEqual(M.ids(run("country vocalist","singer",pool)),["C","B"]);
  assert.deepEqual(M.ids(run("country producer","producer",pool)),["B","C"]);
  assert.equal(run("country vocalist","singer",[pool[3]]).length,0);
});

test("skills apply to different jobs without depending on a role label",()=>{
  const pool=[
    w("A","Builds tracks and makes beats. Plays guitar and piano. Excels at sound design."),
    w("B","Writes pop lyrics. Strongest skill is writing hooks. Also plays guitar."),
    w("C","A pianist who writes vocal melodies. Specializes in folk."),
    w("D","Vocal producer and mix engineer."),
    w("E","Singer with a great producer."),
  ];
  assert.deepEqual(M.ids(rank({role:"producer",required:[["guitar"],["sound design"]]},pool)),["A"]);
  assert.deepEqual(M.ids(rank({role:"multi-instrumentalist"},pool)),["A"]);
  assert.deepEqual(M.ids(rank({role:"co-writer",required:[["hook writing"],["lyric writing"]]},pool)),["B"]);
  assert.deepEqual(M.ids(run("folk topliner","topliner",pool)),["C"]);
  assert.deepEqual(M.ids(run("vocal producer","producer",pool)),["D"]);
  assert.deepEqual(M.ids(rank({role:"singer"},pool)),["E"]);
  assert.deepEqual(M.ids(rank({role:"producer"},pool)),["A"]);
});

test("one multi-skilled person and two separate people yield different searches",()=>{
  const pool=[w("A","Primarily produces jazz, also sings."),w("B","Singer."),w("C","Jazz producer.")];
  assert.deepEqual(M.ids(run("jazz producer who can also sing","producer",pool)),["A"]);
  const plan=M.ground("jazz producer and a separate singer",{slots:[{role:"producer"},{role:"singer"}]});
  const {lists}=M.rank({plan},pool,()=>true);
  assert.deepEqual(lists.map(M.ids),[["A","C"],["B","A"]]);
  assert.equal(M.propose(lists,plan,0).members.length,2);
});

test("roles belonging to other people, titles, and stale genre tags are not skills",()=>{
  const pool=[
    w("A","Producer with collaborators including Frank, Bobby Raps, and Sir Nolan.",["producer"]),
    w("B","Singer featured on the Future Pop Show.",["singer"],["rap","hip-hop"]),
    w("C","Singer who grew up with a future star.",["singer"],["rap","hip-hop"]),
    w("D","Singer. Worked with Jamie (Lil Yachty, Dua Lipa).",["singer"],["hip-hop","rap"]),
    w("E","Producer with cuts for singer Alex, rapper Bob and writer Mike."),
    w("F","Produced by Alex. Inspired by country. Hopes to sing. Credits: Example — “House Singer”."),
    w("G","She is a lyricist. Does not produce or sing. Recently worked with Chance the Rapper."),
  ];
  assert.deepEqual(M.ids(rank({role:"rapper"},pool)),[]);
  assert.deepEqual(M.ids(rank({role:"singer"},pool)),["B","C","D"]);
  assert.deepEqual(M.ids(rank({role:"producer"},pool)),["A","E"]);
  assert.deepEqual(M.ids(rank({role:"co-writer",required:[["country"]]},pool)),[]);
});

test("bio evidence supports taste scoring, local follow-ups and the session artist's project",()=>{
  const a=w("A","Writer with pop cuts. Occasionally does sound design.",["co-writer"]);
  const b=w("B","R&B writer specializing in sound design and harmonies.",["co-writer"]);
  const c=w("C","Writer.",["co-writer"],["sound design"]);
  const plan=M.plan({slots:[{role:"co-writer"}]});
  const next=M.refine(plan,[{action:"more",value:"sound design"}],0,[],"more sound design");
  const best=rank(next.slots[0],[a,b,c])[0];
  assert.equal(best.writer.id,"B");
  assert.ok(best.facts.some(f=>f.key==="sound design"));
  assert.ok(C.project(b).traits.includes("R&B"));
  assert.deepEqual(C.project(b,"Group").traits,[]);
});

test("a session contribution is specific to the requested job",()=>{
  const a=w("A","Writer and producer known for sound design and beatmaking.");
  const b=w("B","Writer and producer known for lyrics and storytelling.");
  assert.deepEqual(M.ids(rank({role:"producer"},[a,b])),["A","B"]);
  assert.deepEqual(M.ids(rank({role:"co-writer"},[a,b])),["B","A"]);
  assert.match(rank({role:"co-writer"},[a,b])[0].reasons,/Strengths — lyrics, storytelling/);
});

test("an AI-supported soft preference links back to current evidence without creating a skill",()=>{
  const a=w("A","Singer. The restrained delivery leaves space for the lyric.");
  const evidence="restrained delivery";
  a.aiProfile={source:M.sourceKey(M.creativeText(a)),items:[{kind:"vocal",value:"intimate",evidence}]};
  const slot={role:"singer",preferred:["intimate"]};
  assert.ok(rank(slot,[a])[0].facts.some(f=>f.clause.quote===evidence));
  assert.equal(rank({...slot,required:[["intimate"]]},[a]).length,0);
  assert.doesNotMatch(rank(slot,[{...a,bio:"Singer. Loud pop choruses."}])[0].reasons,/intimate/);
});
