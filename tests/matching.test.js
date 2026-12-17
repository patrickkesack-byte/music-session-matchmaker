const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../matching");
const handler = require("../api/ai-pairing");

const writer = (name, role, tags=[], extra={}) => ({id:name,name,roles:[role],tags,location:"la",...extra});
const p = (name, tags, extra) => writer(name,"producer",tags,extra);
const t = (name, tags, extra) => writer(name,"topliner",tags,extra);
const rank = (plan, writers, options={}) => M.rank({plan,location:"la",...options},writers,(w,l)=>w.location===l);
const single = (conditions={}) => M.plan({slots:[{role:"producer",...conditions}]});
const ground = (text, conditions) => M.ground(text,{slots:[{role:"producer",...conditions}]});

test("or joins alternatives, regardless of summary or AI preference labels", () => {
  const plans = [
    ground("House or techno producer", {preferred:["house","techno"]}),
    ground("producer for house or techno", {required:[{anyOf:["house"]},{anyOf:["techno"]}]}),
  ];
  for (const plan of plans) {
    assert.deepEqual(M.ids(rank(plan,[p("A",["deep house"]),p("B",["techno"]),p("C",["electronic"])]).all),["A","B"]);
  }
});

test("no techno is an exclusion, general house does not guarantee deep house", () => {
  const plan = ground("deep house producer, no techno",{required:[["techno"]],preferred:["deep house"]});
  const pool = [p("A",["house"]),p("B",["deep house","techno"]),p("C",["deep house"])];
  assert.deepEqual(M.ids(rank(plan,pool).all),["C"]);
});

test("credit requirement drops invented filters and rejects unrelated bios, tags and song titles", () => {
  const plan = ground("LA producer who has worked with Kim Petras, no techno.", {required:[["house","deep house"]]});
  const pool = [
    p("A",[],{bio:'Selected credits — Kim Petras - "Song"'}),
    p("B",[],{notes:'RX • Additional credits — Kim Petras, Someone - "Song"'}),
    p("C",["kim petras"],{bio:"Inspired by Kim Petras"}),
    p("D",[],{bio:"Recent collaborators include Dr. Luke, Kim Petras. Selected credits — Jay - Demo"}),
    p("E",[],{notes:'Cuts: Artist - "Kim Petras"'}),
    p("F",[],{bio:"Produced for Kim Petras.",location:"nyc"}),
  ];
  assert.deepEqual(M.ids(rank(plan,pool).all),["A","B","D"]);
  assert.match(rank(plan,pool).all[0].reasons,/Credit — Kim Petras/);
});

test("references reward evidence without excluding candidates, distinct from collaboration", () => {
  const plan = ground("Producer for a track between Chris Lake and Tate McRae. Nothing too commercial.",{});
  const pool = [p("A",[]),p("B",[],{bio:"Worked with Chris Lake."}),p("C",["commercial"])];
  assert.deepEqual(M.ids(rank(plan,pool).all),["B","A"]);
});

test("a single producer request cannot grow into an unsolicited room", () => {
  const slots = ["producer","topliner"].map(role => ({role,credits:[["kim petras"]]}));
  const plan = M.ground("LA producer who worked with Kim Petras",{slots});
  assert.deepEqual(plan.slots.map(s=>s.role),["producer"]);
  assert.deepEqual(plan.slots[0].credits,[["kim petras"]]);
  assert.equal(M.ground("Producer and a soulful topliner in LA, include one of our writers",{slots}).slots.length,2);
});

test("specialty tags and roles work without substring matches", () => {
  const plan = M.ground("LA multi-instrumentalist producer",{slots:[{role:"multi-instrumentalist"}]});
  const pool = [p("A",["multi-instrumentalist"]),p("B",[],{roles:["producer","multi-instrumentalist"]}),t("C",["multi-instrumentalist"])];
  assert.deepEqual(M.ids(rank(plan,pool).all),["A","B"]);
  assert.equal(rank(single({required:[["male singer"]]}),[p("A",["female singer"])]).all.length,0);
  for (const role of ["rapper","spoken-word","multi-instrumentalist"]) {
    assert.equal(rank(M.plan({slots:[{role}]}),[writer("A",role)]).all.length,1);
  }
});

test("duplicate model slots are removed, role preferences remain scoped, exact counts are retained", () => {
  const slots = [{role:"producer",published:true},{role:"topliner",published:true,preferred:["soulful"]}];
  const plan = M.ground("House or techno producer and a soulful topliner in LA, include one of our writers",{slots:[...slots,...slots]});
  assert.equal(plan.slots.length,2);
  assert(!plan.slots.some(s=>s.published));
  assert.equal(plan.minPublished,1);
  const {lists}=rank(plan,[p("A",["techno"]),t("B",["soulful"],{published:true})]);
  assert.deepEqual(lists.map(M.ids),[["A"],["B"]]);
  assert.equal(M.ground("two producers", {slots:[slots[0],slots[0]]}).slots.length,2);
});

test("rooms, replacements and alternatives respect membership and publishing constraints", () => {
  const plan = M.plan({slots:[{role:"producer"},{role:"topliner"}],minPublished:1});
  const pool = [p("A",[],{published:true,bio:"Recent collaborators include B."}),t("B"),t("C"),p("D"),p("E",[],{published:true}),t("F")];
  const {lists}=rank(plan,pool);
  const rooms=[];
  for (const mode of [0,1,2]) rooms.push(M.propose(lists,plan,mode,rooms));
  assert(rooms.every(room=>M.valid(room.members,plan)));
  assert.equal(new Set(rooms.map(r=>M.signature(r.members))).size,3);
  assert.match(M.describe(rooms[0].members),/lists B/);
  const swapped=M.swaps(rooms[0],0,lists,plan,[]);
  assert.deepEqual(M.ids(swapped),["E"]);
  assert(!M.propose(rank(plan,[p("X",[],{published:true,roles:["producer","topliner"]})]).lists,plan,0));
  assert(!M.propose(rank(plan,[p("X"),t("Y")]).lists,plan,0));
});

test("roster and publishing filters cannot be bypassed", () => {
  const plan = M.plan({slots:[{role:"producer"}],rosters:["example"],publishedScope:"include"});
  assert.deepEqual(M.ids(rank(plan,[p("A",[],{roster:"Example"}),p("B",[],{roster:"Example Music",published:true}),p("C",[],{published:true})]).all),["B"]);
});

test("suggestions require verbatim evidence, are unique and omit contact and calendar fields", () => {
  const w = p("A",["pop"],{bio:"Melodic guitar. contact@example.com",notes:"Private commentary",personalContact:"private",calendarId:"webcal://example.test"});
  assert.equal(M.creativeText(w),"Melodic guitar. [removed]");
  const items=["guitar","pop","guitar","invented"].map(value=>({kind:"style",value,evidence:value==="invented"?"fabricated":"Melodic guitar"}));
  assert.deepEqual(M.suggestions(w,items),[items[0]]);
});

test("API rejects missing auth and checks date, roles and evidence using mocked services",async (ctx)=>{
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY="fixture";
  ctx.after(()=>{ if(original===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=original; });
  let requests=0;
  ctx.mock.method(global,"fetch",async url=>{
    requests++;
    if(url.endsWith("/auth/v1/user")) return {ok:true,json:async()=>({email:"fixture@insomniac.com"})};
    const result={slots:[{role:"producer",preferred:["house","techno"]}],scheduleMode:"specific",location:"LA",specificDate:"2026-01-01"};
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(result)}}]})};
  });
  const res={status(code){this.code=code;return this},json(data){this.data=data}};
  const req={method:"POST",headers:{},body:{prompt:"House or techno producer next week"}};
  await handler(req,res);
  assert.equal(res.code,401);
  assert.equal(requests,0);
  req.headers.authorization="Bearer fixture";
  await handler(req,res);
  assert.equal(res.code,200);
  assert.equal(res.data.scheduleMode,"range");
  assert.equal(new Date(res.data.startDate).getUTCDay(),1);
  assert.equal(new Date(res.data.endDate).getUTCDay(),0);
  assert.deepEqual(res.data.slots[0].required,[["house","techno"]]);
});
