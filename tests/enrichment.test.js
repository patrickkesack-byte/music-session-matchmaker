const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../matching");
const E = require("../enrichment");

const item = {kind:"style", value:"anthemic", evidence:"big choruses"};
const raw = {bio:"Writes big choruses", roles:["producer"], tags:[], personalContact:"private", notes:"private", updatedAt:1};
const row = i => ({id:"r" + i, updated_at:1, data:{...raw}});
const layer = items => ({source:M.sourceKey(M.creativeText(raw)), items});

test("only bio and labeled credits form the versioned input", () => {
  const text = M.creativeText({...raw, notes:"Private\nCredits: Singer – Song. Private comments\nphone: 323-555-1234"});
  assert.equal(text, "Writes big choruses\nCredits: Singer – Song");
  assert.equal(M.creativeText({bio:"Bio pending update."}), "");
  const enriched = {...raw, aiProfile:layer([item])};
  assert.deepEqual(M.aiItems({...enriched, personalContact:"edited"}), [item]);
  assert.deepEqual(M.aiItems({...enriched, bio:"Changed bio"}), []);
  assert.deepEqual(M.aiItems({...enriched, tags:["anthemic"]}), []);
  assert.equal(M.isCurrent({...raw, aiProfile:layer([])}), true);
});

test("AI influences soft preferences only and is labeled", () => {
  const w = {...raw, name:"A", id:"a", aiProfile:layer([item, {...item,kind:"artist fit",value:"Someone"},{...item,kind:"role",value:"singer"}])};
  const rank = opts => M.rank({plan:M.plan({slots:[{role:"producer", ...opts}]})},[w],()=>true).all;
  assert.match(rank({preferred:["anthemic"]})[0].reasons,/AI suggestion/);
  assert.match(rank({references:["Someone"]})[0].reasons,/AI stylistic fit/);
  for (const opts of [{required:[["anthemic"]]},{credits:[["Someone"]]},{role:"singer"}]) assert.equal(rank(opts).length,0);
});

test("conditional writes preserve every original field, skip a conflict and verify the result", async () => {
  const original = row(1), filters = {};
  let update, response;
  const client = {from:()=>({
    update(obj){update=obj;return this},
    eq(k,v){filters[k]=v;return this},
    select(){return {data:response || [update]}}
  })};
  const profile = layer([item]);
  assert.equal(await E.save(client,"team",original,profile),true);
  assert.deepEqual(filters,{owner_id:"team",id:"r1",updated_at:1});
  assert.deepEqual(update.data,{...raw, aiProfile:profile});
  assert.deepEqual(original,row(1));
  response = [];
  assert.equal(await E.save(client,"team",original,profile),false);
  response = [{data:{...update.data, tags:["changed"]}}];
  await assert.rejects(E.save(client,"team",original,profile),/verification/);
});

test("pilot, resume, empty results, changed input and new imports", async () => {
  let calls=0, status;
  const rows = Array.from({length:12},(_,i)=>row(i));
  rows.push({...row(30),data:{bio:"Bio pending update."}});
  const runner = E.create({
    ready:()=>true, status:s=>status=s,
    analyze:async req=>{
      assert.deepEqual(Object.keys(req),["mode","bio"]);
      assert(!req.bio.includes("private"));
      return {suggestions:++calls % 2 ? [item, {...item, evidence:"invented"}] : []};
    },
    write:async (r,profile)=>{
      assert(profile.items.length<=1);
      r.data.aiProfile = profile;
      return true;
    }
  });
  await runner.update(rows);
  assert.equal(calls,3);
  runner.pause(true);
  await runner.update(rows);
  assert.equal(calls,3);
  runner.pause(false);
  await runner.update(rows);
  await runner.update(rows);
  assert.equal(calls,12);
  assert.equal(status.current,12);
  assert.equal(status.tagged,6);
  assert.equal(status.missing,1);
  rows[0].data.bio += " and hooks";
  rows.push(row(32));
  await runner.update(rows);
  assert.equal(calls,14);
  runner.stop();
  await runner.update([row(33)]);
  assert.equal(calls,14);
});

test("repeated service failures stop the queue and sign-out stops pending writes", async () => {
  let calls=0, status;
  const rows = Array.from({length:10},(_,i)=>row(i));
  const runner = E.create({ready:()=>true, status:s=>status=s, analyze:async()=>{calls++; throw Error("offline")}});
  await runner.update(rows);
  await runner.update(rows);
  assert.equal(calls,3);
  assert(status.blocked);
  let writes=0;
  const signingOut = E.create({ready:()=>true,status:()=>{},analyze:async()=>{signingOut.stop();return {suggestions:[]}},write:()=>writes++});
  await signingOut.update(rows);
  assert.equal(writes,0);
});

test("saved title, feature and generic collaboration suggestions stay out of search and review", () => {
  const bio = 'Selected credits — Example - “Chlorine” • Singer - Off With Her Head. Strong collaborator featuring Guest. Writes big choruses.';
  const suggestions = [
    {kind:"writing", value:"chlorine", evidence:"Chlorine"},
    {kind:"writing", value:"Off With Her Head", evidence:"Singer - Off With Her Head"},
    {kind:"production", value:"featuring Guest", evidence:"featuring Guest"},
    {kind:"influence", value:"Example", evidence:"Example"},
    {kind:"session strength", value:"strong collaborator", evidence:"Strong collaborator"},
    item,
  ];
  assert.deepEqual(M.aiItems({bio, aiProfile:{source:M.sourceKey(bio),items:suggestions}}),[item]);
});
