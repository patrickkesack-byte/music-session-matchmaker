// Public music research stays separate from team bios, hard credits and AI tags.
const Research = ((M,C)=>{
  const day=86400000;
  const key=s=>String(s||"").trim().normalize("NFC").toLowerCase();
  const same=(a,b)=>key(a)===key(b);
  const today=()=>new Date().toISOString().slice(0,10);
  const validName=n=>typeof n==="string" && n.trim().length>=2 && n.length<=85 &&
    /\p{L}/u.test(n) && !/(?:[\u0000-\u001f<>@]|[/:]{2}|www\.|\.(com|net|org)\b|(?:\d[\s().+-]*){7,})/i.test(n);
  const current=w=>same(w.name,w.webResearch?.name)?w.webResearch:null;
  const manual=w=>same(w.name,w.artistResearch?.name)&&w.artistResearch?.sources?.length;
  function status(w,now=Date.now()) {
    const r=current(w);
    const a=w.researchAttempt;
    if (a && same(w.name,a.name)) return now-a.at<120000?"running":"interrupted";
    if (r?.proposal) return "review";
    if (manual(w) && (!r || (!r.sources?.length && w.artistResearch.date>=r.date))) {
      return now-Date.parse(w.artistResearch.date)>=90*day?"due":"manual";
    }
    if (r?.lastError && now-Date.parse(r.lastCheck)<90*day) return r.lastError;
    if (r && ["review","dismissed","failed"].includes(r.status)) return r.status;
    const date=r?.lastCheck || r?.date || (manual(w)&&w.artistResearch.date);
    if(!date) return validName(w.name)?"pending":"invalid";
    if (now-Date.parse(date)>=90*day) return "due";
    return r?.status||"manual";
  }
  function assess(writer,result) {
    const base={name:writer.name,date:result.date||today(),identity:result.clear?"clear":"uncertain",sources:[]};
    if (!same(writer.name,result.name) || !result.sources?.length) return {...base,status:"missing"};
    const bio=M.norm(writer.bio);
    const appears=t=>M.norm(t).length>=4 && (" "+bio+" ").includes(" "+M.norm(t)+" ");
    const credit=result.sources.flatMap(s=>[s.work,...s.links]).find(t=>t && !same(t,writer.name) && appears(t));
    const hosts=new Set(result.sources.map(s=>new URL(s.url).hostname.replace(/^www\./,"")));
    const genre=result.sources.flatMap(s=>s.terms).find(t=>appears(t) && !/^(?:music|dance|pop|electronic|vocals?|vocal production|songwriting)$/i.test(t));
    const multiWord=key(writer.name).split(/\s+/).length>1;
    const confirmed=result.clear && !manual(writer) && (credit || (multiWord && hosts.size>=2 && genre));
    const reason=confirmed?(credit?"Bio also mentions "+credit:"Multiple sources and bio overlap on "+genre):
      manual(writer)?"Compare with the team’s existing research.":"Check that this is the same person before using these findings.";
    return {...base,sources:result.sources,status:confirmed?"ready":"review",reason};
  }
  // Give reviewers concrete cross-checks without turning a mention into a credit.
  function overlap(writer) {
    const currentWeb=current(writer);
    const findings=(currentWeb?.proposal||currentWeb)?.sources||[];
    const mentions=M.norm(findings.map(s=>s.fact).join(" "));
    const titles=[...String(writer.bio||"").matchAll(/["“]([^"”\n]{4,80})["”]/g)].map(m=>m[1]);
    const names=M.profile(writer).evidence.map(e=>e.person);
    const hits=[...new Set([...titles,...names])].filter(t=>{
      const term=M.norm(t);
      return term.length>=5 && term!==M.norm(writer.name) && (" "+mentions+" ").includes(" "+term+" ");
    });
    return hits.slice(0,4);
  }
  function visitor(prompt,proposed,writers) {
    const label=String(proposed||"").trim();
    if(!validName(label) || label.split(/\s+/).length>7 || /^(?:me|we|i|us|our|they|he|she|someone|an? |the (?:producer|artist|writer)|artists?|singers?|writers?|producers?|vocalists?|topliners?)$/i.test(label)) return "";
    const p=key(prompt), n=key(label), index=p.indexOf(n);
    if(index<0 || writers.some(w=>C.projects(w).some(t=>M.norm(t)===M.norm(label)))) return "";
    const before=p.slice(0,index),after=p.slice(index+n.length);
    if (/\b(?:like|worked with|similar to|inspired by|produced for|written for|wrote for|credits? (?:for|with)|remixed|sounds? like|reference|collaborated with)\s*$/.test(before)) return "";
    if(!/^(?:$|[\s,:.!?])/.test(after) || !/(?:^|[\s,:])$/.test(before)) return "";
    if(!/^\s*(?:is|are|will|needs?|wants?|seeks?|visiting|coming|looking|in|has|would like)\b/.test(after) &&
       !/\b(?:pair|for|with|hosting)\s+$/.test(before)) return "";
    return label;
  }
  function external(result) {
    const name=result.name;
    if (!validName(name) || !result.clear || !result.sources?.length) return null;
    return {id:"visitor:"+key(name),label:name,external:true,research:{name,date:result.date,sources:result.sources}};
  }

  function previewBios(input,rows) {
    const lines=input.trim().split(/\r?\n/).filter(line=>line.trim());
    if (!lines.length || lines.length>100) throw Error("Enter 1–100 bios.");
    const seen=new Set();
    return lines.map((line,i)=>{
      const [name,bio,link,...extra]=line.split("|").map(t=>t.trim());
      const url=C.safeUrl(link);
      const matches=rows.filter(r=>same(r.data.name,name));
      const row=matches[0];
      const fail=msg=>{throw Error("Line "+(i+1)+" · "+msg);};
      if (!name || matches.length!==1 || seen.has(row.id)) fail("Use one unique roster name per writer.");
      if (M.hasBio(row.data)) fail("A bio already exists for "+name+".");
      if (row.data.researchAttempt) fail("Research in progress. Try again after sync.");
      if (extra.length || !url || !M.hasBio({bio}) || bio.length<30 || bio.length>4000 || /@|https?:\/\//i.test(bio))
        fail("Check the bio and HTTPS source. Keep contact details and links out of the bio.");
      seen.add(row.id);
      return {row,changes:{bio,bioSource:{url,source:M.sourceKey(bio),date:today()}}};
    });
  }

  // Claim a specific row version before the billable call. A stale or crashed
  // claim needs explicit retry, so another tab never silently repeats a search.
  async function patch(client,owner,row,changes) {
    const next={...row.data,...changes};
    if(!next.researchAttempt) delete next.researchAttempt;
    const {data,error}=await client.from("songwriters")
      .update({data:next,updated_at:Math.max(Number(row.updated_at)+1,Date.now())})
      .eq("owner_id",owner).eq("id",row.id).eq("updated_at",row.updated_at).select("id,data,updated_at");
    if(error) throw Error("Could not save research. Check your connection.");
    return data?.[0]||null;
  }
  async function processRow({row,client,owner,ready,analyze}) {
    if(!ready() || !validName(row.data.name)) return "skipped";
    const attempt={id:crypto.randomUUID(),at:Date.now(),name:row.data.name};
    const claimed=await patch(client,owner,row,{researchAttempt:attempt});
    if(!claimed) return "skipped";
    if(!ready()) return "interrupted";
    let research, failure;
    try {
      const result=await analyze({mode:"research",name:row.data.name,roles:(row.data.roles||[]).filter(t=>M.roles.includes(t))});
      research=assess(row.data,result);
    } catch(error) { failure=error; }
    if(!ready()) return "interrupted";
    const changes={researchAttempt:null};
    const old=current(row.data);
    if (failure || research.status==="missing") {
      if(old?.sources?.length) changes.webResearch={...old,lastCheck:today(),lastError:failure?"failed":"missing"};
      else changes.webResearch=failure?{name:row.data.name,date:today(),sources:[],status:"failed"}:research;
    } else if(old?.sources?.length && ["ready","accepted"].includes(old.status)) {
      changes.webResearch={...old,proposal:research,lastCheck:today()};
    } else changes.webResearch=research;
    const saved=await patch(client,owner,claimed,changes);
    if(!saved) return "interrupted";
    if(failure) throw failure;
    return changes.webResearch.status;
  }
  async function run(tasks,process,stop,progress) {
    let index=0,done=0,errors=0,consecutive=0,conflicts=0,reason="";
    async function worker() {
      while(!reason && !stop() && index<tasks.length) {
        const row=tasks[index++];
        try {
          const state=await process(row);
          if(["skipped","interrupted"].includes(state)) conflicts++;
          else consecutive=0;
        } catch(err) {
          errors++;
          if(++consecutive>=4 || [401,429,503].includes(err.status)) reason=err.message;
        }
        progress({done:++done,total:tasks.length,errors,conflicts,reason});
      }
    }
    // Verify the first write before expanding to seven simultaneous lookups.
    if(tasks.length && !stop()) {
      const first=tasks[index++];
      try { if(["skipped","interrupted"].includes(await process(first))) conflicts++; }
      catch(err) { errors++; consecutive++; if([401,429,503].includes(err.status)) reason=err.message; }
      progress({done:++done,total:tasks.length,errors,conflicts,reason});
    }
    if(!reason) await Promise.all(Array.from({length:7},worker));
    return {done,errors,conflicts,reason};
  }
  return {status,current,manual,overlap,assess,visitor,external,processRow,patch,run,validName,previewBios};
})(typeof module!=="undefined"?require("./matching"):Matching,typeof module!=="undefined"?require("./creative"):Creative);
if(typeof module!=="undefined") module.exports=Research;
