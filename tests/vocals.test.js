const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../matching");
const C = require("../creative");

const hotlap = "hotlap wants to work with a rapper in LA";
const w = (name, role, tags=[], bio="", extra={}) =>
  ({id:name,name,location:"la",roles:[role],tags,bio,...extra});
const search = (prompt=hotlap, slot={role:"rapper"}) => M.plan(M.ground(prompt,{slots:[slot]}));
const rank = (plan,pool,params={}) => C.rank({plan,location:"la",...params},pool,(w,l)=>w.location===l);
const pool = [
  w("A","rapper"),
  w("B","co-writer",[],"Songwriter and rapper."),
  w("C","singer",["hip-hop"]),
  w("D","co-writer",["rap","vocals"]),
  w("E","co-writer",[],"Hip hop songwriter who sings hooks."),
  w("F","artist",[],"Vocalist. Selected credits — Kendrick Lamar – “Example”"),
  w("G","topliner",["rap"]),
  w("Producer","producer",["rap"],"Vocal producer who works with a rapper."),
  w("Writing only","co-writer",["rap"]),
  w("Artist only","artist",["hip hop"]),
  w("Voice only","singer",["pop"]),
  w("Elsewhere","rapper",[],"",{location:"london"}),
];

test("the Hotlap brief finds the same vocal capabilities across roles and alternate parses",()=>{
  for (const role of ["rapper","artist","topliner","singer","co-writer"]) {
    const plan=search(hotlap,{role,required:[["rapper"]],preferred:["rapper"],credits:[["a rapper"]]});
    assert.deepEqual(plan.slots.map(s=>s.role),["rapper"]);
    assert.equal(M.roleLabel(plan.slots[0]),"Rap / hip-hop vocals");
    const {all}=rank(plan,pool);
    assert.deepEqual(M.ids(all),["A","B","C","D","E","F","G"]);
    assert.match(all[1].reasons,/Rap performance \(bio\)/);
    assert.match(all[2].reasons,/hiphop tag.*singer role/);
    assert.match(all[4].reasons,/hip-hop \(bio\).*Vocals \(bio\)/);
    assert.equal(all[5].proofs[0].person,"Kendrick Lamar");
    assert.match(all[6].reasons,/Topline.*Confirm vocal delivery/);
    assert.doesNotMatch(all[6].reasons,/rapper/);
  }
});

test("the same request in different words has one seat, independent requests keep their own constraints",()=>{
  for(const text of ["rap vocalist in LA","hip-hop vocals","someone who does rap music and vocals","vocalists who work in hip hop"]) {
    const plan=search(text,{role:"singer",required:[["rap"],["vocals"]]});
    assert.deepEqual(M.ids(rank(plan,pool).all),["A","B","C","D","E","F","G"],text);
  }
  const room = M.ground("house producer and a rapper in LA",{slots:[{role:"producer"},{role:"rapper"}]});
  const {lists}=rank(room,[...pool,w("H","producer",["house"])]);
  assert.deepEqual(lists.map(M.ids),[["H"],["A","B","C","D","E","F","G"]]);
  assert.ok(M.valid(M.propose(lists,room,0).members,room));
  assert.equal(search("rap producer",{role:"producer"}).slots[0].role,"producer");
  assert.equal(M.ground("a rapper and a singer",{slots:[{role:"rapper"},{role:"singer"}]}).slots.length,2);
});

test("performance-only mode is explicit and survives a local edit",()=>{
  const plan=search("rappers only in LA");
  const {lists}=rank(plan,pool);
  assert.deepEqual(M.ids(lists[0]),["A","B"]);
  const edited=M.refine(plan,[{action:"more",value:"melodic"}],0,lists,"more melodic");
  assert.deepEqual(M.ids(rank(edited,pool).all),["A","B"]);
});

test("writing for rappers is genre evidence and needs separate vocal evidence",()=>{
  const pool=[
    w("Hook writer","co-writer",[],"Writes and sings hooks for rappers."),
    w("Verse writer","co-writer",[],"Writes verses for rappers."),
    w("Producer","producer",[],"Produces for rappers and handles vocal production."),
    w("Writer","co-writer",["hip hop"]),
  ];
  const results=rank(search(),pool).all;
  assert.deepEqual(M.ids(results),["Hook writer"]);
  assert.match(results[0].reasons,/Work with rappers.*Vocals/);
  assert.equal(rank(search("rappers only"),pool).all.length,0);
  assert.deepEqual(M.ids(rank(search("rap songwriter",{role:"co-writer"}),pool).all),["Hook writer","Verse writer","Writer"]);
});

test("a credit hint, guest, or song title never establishes vocal performance",()=>{
  const rejected=[
    "Produced for a rapper.", "Collaborated with rapper Sam.", "Writes for hip hop singers.",
    "A vocal producer and coach for a singer.", "Seeking a vocalist.", "Not a rapper.",
    "Doesn't sing.", "Selected credits — Another Artist – “Rapper”", "Vocal production and vocal arranging.",
  ].map(bio=>w(bio,"co-writer",["hip hop"],bio));
  const other=[
    "Inspired by Drake.", "Never worked with Kendrick Lamar.", "Future bass vocalist.",
    "Credits: Name – “Rap”", "Wants to write hip-hop.", "Vocalist in the future of pop.",
  ].map(bio=>w(bio,"singer",[],bio));
  for (const x of other) assert.equal(M.rapInBio(x.bio),false,x.bio);
  assert.deepEqual(M.ids(rank(search(),[...rejected,...other,
    {...pool[5],creditReviews:[{artist:"Kendrick Lamar",type:"Dismissed"}]},
    w("Research","singer",[],"",{artistResearch:{name:"Research",sources:[
      {terms:["rap"],links:[],project:"",fact:"rap",url:"https://example.org/"}]}}),
  ]).all),[]);
});

test("broader qualification still honors credits, exclusions, roster, publication and the session artist",()=>{
  const options={focus:{id:"visiting",label:"visiting"},publishedOnly:true};
  const plan=M.plan({slots:[{role:"rapper",credits:[["Alex"]],exclude:["country"]}],rosters:["RX"]});
  const base=w("OK","co-writer",["rap","singer"],"Worked with Alex.",{published:true,roster:"RX"});
  const writers=[base,...[{id:"visiting"},{bio:"Inspired by Alex."},{tags:["rap","singer","country"]},
    {published:false},{roster:"Elsewhere"}].map((o,i)=>({...base,id:String(i),...o}))];
  assert.deepEqual(M.ids(rank(plan,writers,options).all),["OK"]);
});

test("genre and vocals also work independently outside rap",()=>{
  const plan=search("country vocalist",{role:"singer"});
  const {all}=rank(plan,[w("Songwriter","co-writer",["country"],"Singer-songwriter."),w("Artist","artist",["country"]),
    w("Producer","producer",["country"],"Vocal producer."),w("Other","singer",["pop"])]);
  assert.deepEqual(M.ids(all),["Songwriter"]);
});
