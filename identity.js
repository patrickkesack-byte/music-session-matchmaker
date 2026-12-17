// Compare the roster to existing findings in memory. No searches, API keys or model requests.
const Identity=((M,C,R)=>{
  const key=t=>String(t||"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/[’']/g,"").replace(/&/g," and ").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const compact=t=>key(t).replace(/ /g,"");
  const has=(text,t)=>key(t)!=="" && (" "+key(text)+" ").includes(" "+key(t)+" ");
  const unique=a=>[...new Map(a.filter(Boolean).map(t=>[key(t),t])).values()];
  const quoted=t=>[...String(t||"").matchAll(/["“]([^"“”\n]{2,82})["”]|(?:^|[\s(])['‘]([^\n]{2,82}?)['’](?=[\s.,;!?)·]|$)/gu)].map(m=>m[1]||m[2]);
  const speculative=/\b(?:inspir\w*|influenc\w*|sounds? like|would love|hoping|admires?|support from|shared the stage|never|not|without|namesake|unrelated|confused with|unconfirmed|different artist|uncertain|ambiguous)\b/i;
  const general=/^(?:the|and|an|a|with|her|his|their|this|that|singer|songwriter|producer|musician|record|label|records|artist|composer|artists|song|album|single|dance|rock|folk|pop|electronic|indie|alternative|house|hip|hop|rnb|soul|music|international|award|grammy|nominated|winning|multi|platinum|gold|los|angeles|new|york|city|london|united|states|kingdom|american|british|canadian|country|nashville|based|collaborators|credits|selected|recent|billboard|spotify|tiktok|soundcloud|apple|youtube|top|hot|\d+)$/i;
  const common=/^(?:home|stay|closer|alone|forever|tonight|again|love|hold on|i love you|let go|let me go|without you|all night|somebody|never|you|mine|lost|alive|dreams|higher|better|falling|ghost|breathe|money|beautiful|the one|save me|take me home|all i need|friends|feelings|sorry|love me|waiting|runaway|broken|missing you|right now|one more time|goodbye|back to you|adore you|all of me)$/;
  const details=t=>String(t||"").split(/(?<=[.!?])\s+|[\n;•]/).filter(s=>!speculative.test(s)).join(" • ");
  const valid=s=>s && C.safeUrl(s.url) && typeof s.fact==="string" && typeof s.project==="string" &&
    [s.links,s.terms].every(a=>Array.isArray(a)&&a.every(v=>typeof v==="string"));
  const domain=s=>new URL(s.url).hostname.replace(/^www\./,"").split(".").slice(/\.(?:co\.uk|com\.au|co\.nz)$/.test(new URL(s.url).hostname)?-3:-2).join(".");
  function pathText(s) {
    try {return decodeURIComponent(new URL(s.url).pathname);} catch {return "";}
  }
  function counts(writers) {
    const names=new Map();
    for (const w of writers) {
      for(const k of new Set(C.projects(w).map(compact))) names.set(k,(names.get(k)||0)+1);
    }
    return names;
  }
  function compare(w,names) {
    const r=R.current(w);
    if(!r||r.status!=="review"||r.proposal||R.manual(w)||w.researchAttempt||!Array.isArray(r.sources)) return null;
    const name=key(w.name),alias=compact(name),bio=details(w.bio);
    const duplicate=names.get(alias)!==1;
    const excluded=(w.creditReviews||[]).filter(x=>x.type==="Dismissed").map(x=>x.artist);
    const distinct=t=>compact(t).length>=4 && !has(name,t) && !has(t,name) && !key(t).split(" ").every(word=>general.test(word)) &&
      !excluded.some(n=>key(n)===key(t)) && !/@|https?:/i.test(t);
    const verified=(w.creditReviews||[]).filter(x=>x.type!=="Dismissed");
    const titles=unique([...quoted(bio),...verified.map(x=>x.work)]).filter(distinct);
    const people=unique(M.profile({...w,bio,notes:""}).evidence.map(x=>x.person)).filter(distinct);
    const textNames=unique([...bio.matchAll(/(?<![\p{L}\d])[\p{Lu}\d][\p{L}\d'’$.]*(?:\s+(?:&|[\p{Lu}\d][\p{L}\d'’$.]*)){1,3}/gu)].map(m=>m[0].replace(/\.$/,""))).filter(distinct);
    const hits=r.sources.map((s,i)=>{
      if(!valid(s)) return null;
      const fact=details(s.fact), url=pathText(s);
      const subject=has(fact,name)||has(url,name)||has(fact,alias)||has(url,alias);
      const works=unique([...quoted(fact),has(fact,s.work)&&s.work]).filter(distinct);
      const sharedTitles=titles.filter(t=>works.some(a=>key(a)===key(t)));
      const sharedPeople=people.filter(t=>has(fact,t) && !works.some(a=>key(a)===key(t)));
      const proper=textNames.filter(t=>has(fact,t) && ![...sharedTitles,...sharedPeople].some(a=>key(a)===key(t)));
      const rejected=excluded.some(n=>has(s.fact,n)) || /\b(?:namesake|unrelated|confused with|different artist|uncertain|ambiguous|no reliable)\b/i.test(s.fact);
      return {i,subject,rejected,works:sharedTitles,people:sharedPeople,proper,host:domain(s)};
    }).filter(Boolean);
    const named=hits.filter(h=>h.subject&&!h.rejected);
    const works=unique(named.flatMap(h=>h.works)),links=unique(named.flatMap(h=>h.people));
    const clues=unique(hits.flatMap(h=>[...h.works,...h.people,...h.proper]));
    const domains=new Set(named.map(h=>h.host)).size;
    const exact=works.filter(t=>!common.test(key(t)) && compact(t).length>=7);
    const peopleStrong=links.filter(t=>compact(t).length>=6 && !common.test(key(t)));
    const block=duplicate||hits.some(h=>h.rejected)||!alias||!named.length||r.identity==="uncertain";
    const strong=!block && (works.length+links.length>=2 && (exact.length||peopleStrong.length) ||
      (alias.length>=6 && domains>=2 && (exact.length || peopleStrong.some(t=>key(t).includes(" ")))));
    const reason=[works.length && "Title · "+works.join(", "),links.length && "Credits · "+links.join(", ")].filter(Boolean).join(" / ");
    const why=duplicate?"Duplicate name or alias":hits.some(h=>h.rejected)?"Conflicting evidence":
      !named.length?"No exact artist name in the saved text or link":r.identity==="uncertain"?"Identity flagged as uncertain":
      reason|| (clues.length?"Also mentioned · "+clues.join(", "):"No matching credit or title found");
    // Only activate sources that name the subject. For short names, each
    // finding must independently share a title or collaborator.
    const indices=named.filter(h=>alias.length>=6 || h.works.length+h.people.length).map(h=>h.i);
    return {strong:!!strong,blocked:block||!indices.length,why,indices,clues,domains,hits};
  }
  function scan(rows) {
    const names=counts(rows.map(row=>row.data));
    const out=[];
    for(const row of rows) {
      const check=compare(row.data,names);
      if(check) out.push({row,check});
    }
    return out.sort((a,b)=>Number(b.check.strong)-Number(a.check.strong)||Number(a.check.blocked)-Number(b.check.blocked)||
      b.check.clues.length-a.check.clues.length||b.check.domains-a.check.domains||a.row.data.name.localeCompare(b.row.data.name));
  }
  function decide(item,batch) {
    const {row,check}=item, r=R.current(row.data);
    if(!r || r.status!=="review" || r.proposal || check.blocked || !check.indices.length) throw Error("Recheck this profile first.");
    return {...r,status:"ready",identityCheck:{batch,indices:check.indices,at:Date.now(),evidence:check.why,
      method:check.strong?"Saved credit match":"Source comparison"}};
  }
  function revert(r) {
    if(!r?.identityCheck || r.status!=="ready" || r.proposal) throw Error("Profile already changed.");
    const next={...r,status:"review"};
    delete next.identityCheck;
    return next;
  }
  return {scan,compare,counts,decide,revert};
})(typeof module!=="undefined"?require("./matching"):Matching,typeof module!=="undefined"?require("./creative"):Creative,typeof module!=="undefined"?require("./research"):Research);
if(typeof module!=="undefined") module.exports=Identity;
