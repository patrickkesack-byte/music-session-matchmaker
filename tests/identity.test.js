const test=require("node:test"), assert=require("node:assert/strict");
const I=require("../identity"), C=require("../creative"),R=require("../research"),M=require("../matching");
const name="Orbit County";
const src=(fact,host="a.test",extra={})=>({fact,project:"",terms:["ambient"],links:[],url:"https://"+host+"/music",...extra});
const facts=[src("Orbit County released 'Silver Rain' with Kai River."),src("Orbit County makes ambient folk.","b.test")];
const make=(bio,sources=facts,extra={})=>({id:"a",name,bio,roles:["producer"],webResearch:{name,status:"review",sources,date:"2026-12-17"},...extra});
const sample=make('Selected credits — Kai River - “Silver Rain”.');
const entry=w=>I.scan([{id:w.id,data:w}])[0];
test("matches full release names and named credits inside prose even without artist and work metadata",()=>{
  const check=entry(sample).check;
  assert.equal(check.strong,true);
  assert.match(check.why,/Kai River/);
  assert.match(check.why,/Silver Rain/);
  assert.equal(entry(make("Worked with Kai River.")).check.strong,true);
  assert.equal(entry(make("Worked with Kai River.",[src("Orbit County co-wrote for Kai Rivers.")])).check.strong,false);
});
test("shared styles, cities, short titles, denials and influences cannot confirm identities",()=>{
  for(const bio of ["Ambient folk singer from Los Angeles.","Inspired by Kai River.",'Never released “Silver Rain”.',"TBD","Producer for Orbit County."]) {
    assert.equal(entry(make(bio)).check.strong,false,bio);
  }
  const common=make('Released “Home” and “Forever”.',[src("Orbit County released 'Home'."),src("Orbit County released 'Forever'.","b.test")]);
  assert.equal(entry(common).check.strong,false);
  const single=make('Released “Silver Rain”.',[facts[0],src("Orbit County recorded this track.","www.a.test")]);
  assert.equal(entry(single).check.strong,false);
});
test("manual decisions, duplicates, explicit uncertainty and dismissals take priority",()=>{
  for(const status of ["accepted","dismissed","ready","missing"]) assert.equal(entry({...sample,webResearch:{...sample.webResearch,status}}),undefined);
  for(const extra of [{artistResearch:sample.webResearch},{researchAttempt:{}},{webResearch:{...sample.webResearch,proposal:sample.webResearch}}]) assert.equal(entry({...sample,...extra}),undefined);
  for(const w of [{...sample,creditReviews:[{type:"Dismissed",artist:"Kai River"}]},
    {...sample,webResearch:{...sample.webResearch,identity:"uncertain"}}]){
    assert.equal(entry(w).check.blocked,true);
    assert.throws(()=>I.decide(entry(w),"id"));
  }
  const duplicate=I.scan([{id:"a",data:sample},{id:"b",data:{...sample,name:"OrbitCounty"}}]);
  assert.equal(duplicate[0].check.blocked,true);
});
test("held sources remain inactive, soft preferences improve, credits and bios do not change, and undo is exact",()=>{
  const w=make(sample.bio,[...facts,src("Someone else is a country artist.","c.test",{terms:["country"]})]);
  const item=entry(w);
  assert.deepEqual(item.check.indices,[0,1]);
  const webResearch=I.decide(item,"run");
  const next={...w,webResearch};
  assert.equal(R.status(next,Date.parse("2026-12-17")),"ready");
  assert.deepEqual(C.sources(next),facts);
  assert.equal(C.searchText(next).includes("country"),false);
  const rank=slot=>C.rank({plan:M.plan({slots:[{role:"producer",...slot}]})},[next],()=>true).all;
  assert.match(rank({preferred:["ambient"]})[0].reasons,/ambient \(research\)/);
  assert.equal(rank({required:[["ambient"]]}).length,0);
  assert.equal(M.creativeText(w),M.creativeText(next));
  assert.deepEqual(I.revert(webResearch),w.webResearch);
  assert.equal(w.webResearch.status,"review");
});
test("a profile with no exact subject, malformed findings or a conflicting name cannot be promoted",()=>{
  for (const s of [src("Orbit Countywide performed 'Silver Rain' with Kai River."),src("Unrelated namesake Orbit County and Kai River."),{...facts[0],url:"javascript:bad"}]) {
    assert.equal(entry(make(sample.bio,[s])).check.blocked,true);
  }
});
