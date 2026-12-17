const test=require("node:test");
const assert=require("node:assert/strict");
const M=require("../matching");
const C=require("../creative");

const text="2026-12-17\nAvery|Moon Atlas|melodic house|Zoë|Shared a single with Zoë.|https://example.org/song\nZoë||soul,folk,spoken word|Moon Atlas|Featured artist.|https://example.org/vocal";
const writer=(id,name)=>({id,name,roles:["singer"],tags:["dance"],bio:"Dance vocalist.",location:"LA",updatedAt:100});
const roster=[writer("a","Avery"),writer("b","Bea"),writer("z","Zoë")];
const batch=C.preview(text,roster);
const writers=roster.map(w=>({...w,artistResearch:batch.find(b=>b.writer===w)?.research}));
const focus={id:"a",label:"Moon Atlas"};
const search=(slot={},options={})=>({focus,plan:M.plan({slots:[{role:"singer",...slot}]}),...options});
const ok=()=>true;
const run=(session,feedback=[],rooms=[])=>C.rank(session,writers,ok,feedback,rooms).lists[0];

test("detects the visiting project without treating references, prior work or ambiguous names as visitors",()=>{
  assert.deepEqual(C.detect("Moon Atlas is in LA looking for non dance vocalists",writers),focus);
  assert.deepEqual(C.detect("Avery needs a producer",writers),{id:"a",label:"Avery"});
  for(const s of ["a singer like Moon Atlas","people who worked with Moon Atlas","produced for Moon Atlas","Moon Atlas style producer"]) assert.equal(C.detect(s,writers),null);
  assert.equal(C.detect("Avery needs a producer",[...writers,writer("r","Avery")]),null);
});
test("research changes crossover order, keeps dance writers, and never adds credentials or changes enrichment",()=>{
  const withResearch=run(search({preferBeyondDance:true}));
  assert.deepEqual(withResearch.map(e=>e.writer.name),["Zoë","Bea"]);
  assert.match(withResearch[0].reasons,/soul \(research\)/);
  assert.match(withResearch[0].link.text,/Shared a single/);
  assert.equal(run(search({preferBeyondDance:true},{useResearch:false}))[0].writer.name,"Bea");
  assert.equal(run(search({preferred:["spoken word"]}))[0].writer.name,"Zoë");
  for (const slot of [{required:[["soul"]]},{role:"producer"},{credits:[["moon atlas"]]},{exclude:["dance"]},{published:true}]) {
    assert.equal(run(search(slot)).length,0);
  }
  assert.equal(C.rank(search(),writers,()=>false).lists[0].length,0);
  assert.equal(M.creativeText(writers[2]),M.creativeText(roster[2]));
  assert.deepEqual(writers[2].tags,["dance"]);
});
test("fresh direction respects links and dismissals without assuming that a room was held",()=>{
  const fresh=search({},{direction:"fresh"});
  assert.equal(run(fresh)[1].prior,true);
  assert.equal(run(fresh)[0].unconfirmed,true);
  const denied=writers.map(w=>({...w,creditReviews:[{type:"Dismissed",artist:"Moon Atlas"}]}));
  assert.equal(C.rank(fresh,denied,ok).lists[0][1].link,undefined);
  const a=C.project(writers[0]);
  const rooms=[{id:"test",ids:["a","b"],outcome:"Invited"}];
  assert.equal(C.connections(a,writers,rooms).some(c=>c.w.id==="b"),false);
  rooms[0].outcome="Held";
  assert.equal(C.connections(a,writers,rooms)[0].w.id,"b");
  assert.equal(C.connections(C.project(writers[0],focus.label),writers,rooms).some(c=>c.w.id==="b"),false);
  const entry=run(search({freshWith:["Moon Atlas"]})).find(e=>e.writer.id==="z");
  assert.equal(entry.prior,true);
  assert.doesNotMatch(entry.reasons,/No listed work/);
});
test("feedback is bounded to context and cannot override pins, appear in reasons or edit the session",()=>{
  const brief=search();
  const original=JSON.stringify(brief);
  const votes=[{key:run(brief)[1].feedbackKey,value:"Great fit"}];
  const result=run(brief,votes);
  assert.equal(result[0].writer.id,"z");
  assert.equal(result[0].score-result[1].score,8);
  assert.doesNotMatch(result[0].reasons,/Great fit/);
  assert.equal(run(search({pin:"b"}),votes)[0].writer.id,"b");
  assert.equal(run(search({},{focus:null}),votes)[0].writer.id,"a");
  assert.equal(run(search({},{direction:"club"}),votes)[1].feedback,undefined);
  assert.equal(run(search({less:["pop"]}),votes)[1].feedback,undefined);
  assert.equal(JSON.stringify(brief),original);
});
test("research import requires unique, exact names, a date and HTTPS links",()=>{
  for(const data of [text.replace("https:","javascript:"),text.replace("12-17","13-01"),text.replace("Zoë||","Zoe||"),text.replace("Avery","unknown")]) assert.throws(()=>C.preview(data,writers));
  assert.throws(()=>C.preview(text,[...writers,writer("d","Avery")]));
  assert.deepEqual(C.sources({...writers[0],name:"Changed"}),[]);
});
test("research saves preserve unmodified fields and check row version, session and owner",async()=>{
  let update,filters=[];
  const row={data:{...roster[0],teamRooms:[{}],aiProfile:{test:true}},updated_at:100};
  const client={from:()=>({eq(key,value){filters.push([key,value]);return this;},single:()=>({data:row}),
    select(){return update?{data:[{id:"a"}]}:this;},update(data){update=data;return this;}})};
  await C.save(client,"team",batch[0],ok);
  assert.deepEqual(update.data,{...row.data,artistResearch:batch[0].research});
  assert.deepEqual(filters.slice(-3),[["owner_id","team"],["id","a"],["updated_at",100]]);
  update=null;
  row.updated_at++;
  await assert.rejects(C.save(client,"team",batch[0],ok));
  await assert.rejects(C.save(client,"team",batch[0],()=>false));
  assert.equal(update,null);
});
