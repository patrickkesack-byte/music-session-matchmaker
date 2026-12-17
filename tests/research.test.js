const test=require("node:test"),assert=require("node:assert/strict");
const R=require("../research"),C=require("../creative"),M=require("../matching"),S=require("../artist-search");
const name="Demo Artist",writer={name,id:"a",roles:["producer"],bio:"Released the single All Together.",notes:"keep private",teamRooms:[{id:"1"}]};
const source={url:"https://example.org/album",project:"",fact:"Demo Artist released All Together featuring Test Voice.",work:"All Together",terms:["atmospheric"],links:["Test Voice"]};
const result={name,clear:true,date:"2026-12-17",sources:[source]};
function body(rows) {
  return {status:"completed",output:[
    {type:"web_search_call",status:"completed",action:{sources:[{url:source.url+"?utm_source=openai"}]}},
    {type:"message",content:[{type:"output_text",text:JSON.stringify({name,identity:"clear",sources:rows})}]}
  ]};
}
test("provider source allowlist blocks invented URLs, non-music tags, unlisted contacts and unverified links",()=>{
  const response=S.extract(body([{...source,collaborators:["Test Voice","Someone Else"],terms:["atmospheric","2023","Coachella"]},
    {...source,url:"https://wrong.example/album"}]),name);
  assert.deepEqual(response.sources,[source]);
  assert.equal(S.extract(body([{...source,fact:"Demo Artist once aspired to work with Test Voice.",collaborators:["Test Voice"]}]),name).sources[0].links.length,0);
  assert.equal(S.extract(body([source]),"Different").sources.length,0);
  assert.throws(()=>S.extract({status:"completed",output:[]},name));
  assert.equal(S.publicName("x@example.org"),false);
});
test("unconfirmed identities stay out of ranking, manual research takes precedence and approved facts stay soft",()=>{
  const webResearch=R.assess(writer,result);
  assert.equal(webResearch.status,"ready");
  assert.equal(C.sources({...writer,webResearch}).length,1);
  for(const p of [R.assess({...writer,bio:"Other music"},result),R.assess(writer,{...result,clear:false})]) {
    assert.equal(p.status,"review");
    assert.deepEqual(C.sources({...writer,webResearch:p}),[]);
  }
  const team={...writer,artistResearch:{...result,sources:[{...source,fact:"team version"}]},webResearch};
  assert.equal(C.sources(team)[0].fact,"team version");
  for (const s of [{required:[["atmospheric"]]},{credits:[["Test Voice"]]}])
    assert.equal(C.rank({plan:M.plan({slots:[{role:"producer",...s}]})},[{...writer,webResearch}],()=>true).all.length,0);
});
test("visitors need a literal session subject and never create a roster candidate",()=>{
  const prompt="Demo Artist is coming to LA and wants to write something unexpected";
  assert.equal(R.visitor(prompt,name,[]),name);
  assert.equal(R.visitor(prompt,name,[writer]),"");
  for(const p of ["singers like Demo Artist","producer who worked with Demo Artist","writers in LA"]) assert.equal(R.visitor(p,name,[]),"");
  assert.equal(R.external({...result,clear:false}),null);
  const guest=R.external(result), plan=M.plan({slots:[{role:"singer"}]});
  const pool=["Another","Test Voice"].map(n=>({name:n,id:n,roles:["singer"],tags:n==="Test Voice"?["atmospheric"]:[]}));
  assert.equal(C.rank({focus:guest,plan},pool,()=>true).all[0].writer.name,"Test Voice");
  assert.equal(C.rank({focus:guest,plan,direction:"fresh"},pool,()=>true).all[0].writer.name,"Another");
  assert.equal(C.rank({focus:guest,plan,useResearch:false},pool,()=>true).all[0].writer.name,"Another");
});
test("one claim per profile and version, second worker cannot charge, merge preserves other fields",async()=>{
  const row={id:"a",updated_at:7,data:writer};
  let current=row,calls=0;
  const client={from(){return {eq(k,v){if(k==="updated_at")this.version=v;return this;},update(next){this.patch=next;return this;},
    select(){if(current.updated_at!==this.version)return {data:[]};current={...current,...this.patch};return {data:[current]};}};}};
  const task={client,owner:"team",row,ready:()=>true,analyze:async fields=>{calls++;assert.deepEqual(fields,{mode:"research",name,roles:["producer"]});return result;}};
  await Promise.all([R.processRow(task),R.processRow(task)]);
  assert.equal(calls,1);
  assert.equal(current.data.webResearch.status,"ready");
  const {webResearch,...rest}=current.data;
  assert.deepEqual(rest,writer);
  await R.processRow({...task,row:current,analyze:async()=>({...result,sources:[]})});
  assert.equal(C.sources(current.data).length,1);
});
test("the queue checks 485 items only once, can pause, and stops on rate limits",async()=>{
  const items=Array.from({length:485},(_,i)=>i);
  const calls=new Set();
  const summary=await R.run(items,async n=>calls.add(n),()=>false,()=>{});
  assert.equal(calls.size,485);
  assert.equal(summary.done,485);
  const blocked=await R.run(items,async()=>{throw Object.assign(Error("limited"),{status:429});},()=>false,()=>{});
  assert.equal(blocked.done,1);
  const paused=await R.run(items,async()=>{},()=>true,()=>{});
  assert.equal(paused.done,0);
});
test("fresh, unresolved, stale and interrupted profiles are distinguished",()=>{
  const date=Date.parse(result.date);
  assert.equal(R.status(writer,date),"pending");
  assert.equal(R.status({...writer,artistResearch:result},date),"manual");
  assert.equal(R.status({...writer,artistResearch:result},date+90*864e5),"due");
  assert.equal(R.status({...writer,webResearch:{...result,status:"missing"}},date),"missing");
  assert.equal(R.status({...writer,researchAttempt:{name,at:date-121000}},date),"interrupted");
});
test("the endpoint authenticates, bounds paid searches and never forwards other fields",async t=>{
  const handler=require("../api/ai-pairing");
  const orig=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY="fixture";
  t.after(()=>{if(orig)process.env.OPENAI_API_KEY=orig;else delete process.env.OPENAI_API_KEY;});
  const responses=[];
  t.mock.method(global,"fetch",async(url,options)=>{
    if(url.endsWith("/auth/v1/user"))return {ok:true,json:async()=>({email:"demo@insomniac.com"})};
    responses.push(JSON.parse(options.body));return {ok:true,json:async()=>body([source])};
  });
  const req={method:"POST",headers:{},body:{...writer,roles:["producer","secret"],mode:"research"}};
  const res={status(n){this.code=n;return this;},json(data){this.data=data;}};
  await handler(req,res);assert.equal(res.code,401);
  req.headers.authorization="Bearer demo";
  await handler(req,res);assert.equal(res.code,200);
  assert.equal(responses.length,1);assert.equal(responses[0].max_tool_calls,1);
  assert.deepEqual(JSON.parse(responses[0].input),{name,roles:["producer"]});
});
test("isolated provider errors do not interrupt other writers",async()=>{
  const calls=new Set();
  const summary=await R.run(Array.from({length:31},(_,i)=>i),async i=>{
    calls.add(i);
    if(i%5===0) throw Error("incomplete");
  },()=>false,()=>{});
  assert.equal(summary.errors,7);
  assert.equal(calls.size,31);
  assert.equal(summary.reason,"");
});
test("a sourced team import fills a failed lookup without scheduling a repeat",()=>{
  const w={...writer,artistResearch:result,webResearch:{...result,sources:[],status:"failed"}};
  assert.equal(R.status(w,Date.parse(result.date)),"manual");
  assert.deepEqual(C.sources(w),[source]);
});
test("review evidence highlights exact shared mentions without activating suggestions",()=>{
  const w={...writer,bio:'Selected credits: Test Voice — “All Together”',webResearch:{...result,status:"review"}};
  assert.deepEqual(R.overlap(w),["All Together","Test Voice"]);
  assert.deepEqual(C.sources(w),[]);
});
