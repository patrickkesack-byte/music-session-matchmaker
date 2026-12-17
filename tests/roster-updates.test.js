const test=require("node:test");
const assert=require("node:assert/strict");
const M=require("../matching"), R=require("../research");
const a={id:"a",name:"Example A",bio:"TBD"},b={id:"b",name:"Example B",bio:"Existing bio."};
const rows=[a,b].map(data=>({data,id:data.id,updated_at:1}));
const bio="Jazz keyboardist known for improvised piano solos.";
const line="Example A | "+bio+" | https://example.org/profile";
test("preview only fills an exact unique placeholder and ties the source to this bio",()=>{
  const [{row,changes}]=R.previewBios(line,rows);
  assert.equal(row,rows[0]);
  assert.equal(changes.bioSource.source,M.sourceKey(changes.bio));
  assert.equal(changes.bio,bio);
  assert.equal(a.bio,"TBD");
  for(const text of [line.replace("Example A","Example B"),line.replace(" A "," C "),line+"\n"+line,
    line.replace("https","http"),line.replace(bio,"TBD"),line.replace(bio,bio+" contact@example.com")])
    assert.throws(()=>R.previewBios(text,rows));
  assert.throws(()=>R.previewBios(line,[...rows,rows[0]]));
});
test("real session logs require actual participants, a completed stage, a real date and no duplicate",()=>{
  const date="2026-12-17";
  const log=(people=[a,b],outcome="Demo",when=date,old=[])=>M.loggedSession(when,people,outcome,"Yes",date,old);
  for(const args of [[[a]],[[a,a]],[[a,null]],[[a,b],"Invited"],[[a,b],"Cut","2026-02-30"],[[a,b],"Held","2027-01-01"]])
    assert.throws(()=>log(...args));
  const entry=log();
  assert.throws(()=>log([b,a],"Cut",date,[entry]));
  assert.deepEqual(entry.names,[a.name,b.name]);
  assert.equal(M.memory([entry,{...entry,id:"other",ids:["b","a"]}]).get("a|b"),6);
  assert.equal(M.memory([{...entry,again:"No"}]).size,0);
});
