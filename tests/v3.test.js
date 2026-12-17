const test=require("node:test");
const assert=require("node:assert/strict");
const M=require("../matching");
const S=require("../studio");
const w=(name,role="producer",bio="",tags=[])=>({id:name,name,roles:[role],tags,bio});
const role=(extras={})=>({role:"producer",...extras});
const search=(plan,pool)=>M.rank({plan},pool,()=>true);
const credit=(bio,extra={})=>search(M.plan({slots:[role({credits:[["Alex Example"]]})]}),[{...w("Pat","producer",bio),...extra}]).all;
test("affirmative credits in ordinary biographies carry source evidence",()=>{
  for (const line of [
    "Records including “Song” with Alex Example.",
    "A remix of “Song” alongside Alex Example.",
    "Their Alex Example collaboration “Song” became a hit.",
    "Collaborations with Alex Example, Jamie Example and others.",
    "A breakout collaboration with Alex Example, “Song,” helped establish the sound.",
    "A recent collaboration with Alex Example and Jamie Example, “Song,” charted.",
    "“Song” with frequent collaborator Alex Example reached the charts.",
  ]) assert.equal(credit(line)[0]?.proofs[0].quote,line,line);
});
test("denials, influences, wishlist, support, quoted titles and partial names cannot satisfy prior work",()=>{
  for (const line of [
    "Has never worked with Alex Example.","Hasn't collaborated with Alex Example.",
    "Inspired by Alex Example.","Wants to collaborate with Alex Example.",
    "Upcoming collaboration with Alex Example.","Received DJ support from Alex Example.",
    "Credits: Jamie Example – “Alex Example”","Credits: Alex Example Jr – Song",
    "Their song “Worked With Alex Example” received a nomination.",
  ]) assert.equal(credit(line).length,0,line);
  assert.equal(credit("No previous credits. Worked with Alex Example.")[0].proofs[0].person,"Alex Example");
});
test("a team correction takes precedence without changing the source",()=>{
  const creditReviews=[{artist:"Alex Example",type:"Dismissed"}];
  assert.equal(credit("Worked with Alex Example.",{creditReviews}).length,0);
  creditReviews[0]={artist:"Alex Example",type:"Production",work:"Demo"};
  assert.equal(credit("Inspired by Alex Example.",{creditReviews})[0].proofs[0].reviewed,true);
});
test("a duration does not multiply roles or turn new collaborators into mandatory credits",()=>{
  const slot={role:"singer",freshWith:["HotLap"],required:[["hotlap"]],credits:[["them before"]],less:["pop"]};
  const text="HotLap is in LA for two weeks. Find unexpected vocalists with strong alternative pop instincts, interesting lyrical perspectives and experience writing outside dance. Prioritize people who haven't worked with them before.";
  const plan=M.ground(text,{slots:[slot,slot]});
  assert.equal(plan.slots.length,1);
  assert.deepEqual(plan.slots[0].less,[]);
  assert.deepEqual(plan.slots[0].required,[]);
  assert.deepEqual(plan.slots[0].credits,[]);
  assert(plan.slots[0].preferBeyondDance);
  assert(plan.slots[0].preferred.includes("alternative pop"));
  const pool=[w("A","singer","Worked with HotLap. Alternative pop."),w("B","singer","Alternative pop.")];
  assert.deepEqual(M.ids(search(plan,pool).all),["B","A"]);
});
test("a credit is a single requirement and not also a genre",()=>{
  const plan=M.ground("Producer who worked with Alex Example",{slots:[role({required:[["alex example"]],credits:[["Alex Example"]]})]});
  assert.deepEqual(plan.slots[0].required,[]);
  assert.equal(search(plan,[w("P","producer","Selected credits — Alex Example – Song")]).all.length,1);
});
test("musical similarity, less, pinning and undo-safe immutable changes preserve hard roles",()=>{
  const plan=M.plan({slots:[{role:"singer",references:["Singer X"],sound:["intimate","sparse"],exclude:["country"]}]});
  const pool=[w("A","singer","Inspired by Singer X."),w("Benni Ola","singer","Hushed, minimal vocals.",["pop"]),w("C","singer","",["country"])];
  const {lists}=search(plan,pool);
  assert.deepEqual(M.ids(lists[0]),["Benni Ola","A"]);
  assert.match(lists[0][0].reasons,/via hushed/);
  const next=M.refine(plan,[{action:"more",value:"alt-R&B"},{action:"less",value:"pop"},{action:"pin",value:"Benni"}],0,lists,"more alt-R&B, less pop, keep Benni");
  assert.deepEqual(next.slots[0].less,["pop"]);
  assert.deepEqual(next.slots[0].preferred,["alt-r&b"]);
  assert.equal(next.slots[0].pin,"Benni Ola");
  assert.equal(plan.slots[0].pin,"");
  assert.throws(()=>M.refine(plan,[{action:"more",value:"country"}],0,lists,"more country"),/conflicts/);
  assert.throws(()=>M.refine(plan,[{action:"pin",value:"C"}],0,lists,"keep C"),/eligible/);
  assert.throws(()=>M.refine(plan,[{action:"more",value:"jazz"}],0,lists,"more pop"),/verify/);
});
test("outcomes influence eligible pairings and never bypass a pin",()=>{
  const plan=M.plan({slots:[role(),{role:"singer"}]});
  const {lists}=search(plan,[w("A"),w("B"),w("C","singer"),w("D","singer")]);
  const record={id:"r",ids:["B","D"],outcome:"Cut",again:"Yes"};
  const memory=M.memory([record,record,{id:"z",ids:["A","C"],outcome:"Cancelled"}]);
  assert.equal(memory.get("B|D"),8);
  assert.equal(memory.size,1);
  assert.deepEqual(M.ids(M.propose(lists,plan,0,[],[],memory).members),["B","D"]);
  plan.slots[0].pin="A";
  assert.equal(M.propose(lists,plan,0,[],[],memory).members[0].writer.id,"A");
});
const day="2027-01-12",zone="America/Los_Angeles";
const at=h=>S.instant(day,h*60,zone);
const schedule={mode:"specific",specificDate:day,allowWeekends:true};
const interval=(a,b)=>({start:at(a),end:at(b)});
const writers=[{busy:[interval(11,13)]},{busy:[interval(16,23)]}];
test("shared openings intersect writers with any free studio, with no guesses for missing links",()=>{
  const days=S.windows(schedule,zone,0);
  const rooms=[{name:"1",busy:[interval(11,23)]},{name:"2",busy:[interval(11,13)]}];
  assert.deepEqual(S.openings(days,writers,rooms,180),[{...interval(13,16),studio:"2"}]);
  assert.deepEqual(S.openings(days,writers,[rooms[0]],180),[]);
  assert.deepEqual(S.openings(days,[...writers,{busy:null}],[],180),[]);
  assert.deepEqual(S.openings(days,[...writers,{busy:[interval(13,16)]}],[],60),[]);
  assert.equal(S.wall(at(13),"Europe/London"),day+"T21:00");
});
test("calendar windows respect local daylight saving transitions and fixed times",()=>{
  const days=S.windows({mode:"range",startDate:"2027-03-13",endDate:"2027-03-14",allowWeekends:true,requestedTimeWindow:{startMinute:600,endMinute:720}},zone,0);
  assert.equal(days[1].start-days[0].start,23*3600000);
  assert.equal(S.wall(days[1].start,zone),"2027-03-14T10:00");
  assert(Number.isNaN(S.instant("2027-03-14",150,zone)));
});
test("Google, iCloud and studios use one common window, broken feeds are unconfirmed",async()=>{
  const team=["a","b"].map((id,i)=>({id,name:id,published:true,calendarId:id,calendarProvider:i?"icloud":"google"}));
  const services={now:0,authorized:()=>true,isIcs:()=>false,
    google:async()=>({calendars:{a:writers[0],studio:{busy:[]}}}),
    fetchIcs:async()=>"BEGIN:VCALENDAR\nEND:VCALENDAR",parse:()=>writers[1].busy};
  const run=()=>S.check(team,schedule,zone,180,["studio"],services);
  assert.equal((await run()).slots[0].start,at(13));
  services.fetchIcs=async()=>"<html>Error</html>";
  assert.equal((await run()).slots.length,0);
  services.authorized=()=>false;
  assert.equal((await run()).team[0].busy,null);
});
