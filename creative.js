// Project context, source-backed musical traits and private A&R signals.
// The roster's original fields remain the only evidence for required filters.
const Creative = ((M) => {
  const {norm} = M;
  const unique = values => [...new Set(values.filter(Boolean))];
  const identity=value=>String(value||"").normalize("NFC").trim().toLowerCase();
  const sameName=(a,b)=>!!identity(a) && identity(a)===identity(b);
  const same = (a,b) => !!norm(a) && norm(a)===norm(b);
  const split = s => unique(s.split(",").map(t=>t.trim()));
  function safeUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol==="https:" && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }
  function sources(w) {
    const automatic=w?.webResearch;
    const research=w?.artistResearch && sameName(w.artistResearch.name,w.name) ? w.artistResearch :
      ["ready","accepted"].includes(automatic?.status) ? automatic : null;
    if (!research || !sameName(research.name,w.name) || !Array.isArray(research.sources)) return [];
    const checked=research.identityCheck;
    return research.sources.filter((s,i)=>(!checked || (Array.isArray(checked.indices) && checked.indices.includes(i))) &&
      s && safeUrl(s.url) && typeof s.fact==="string" &&
      typeof s.project==="string" && [s.terms,s.links].every(a=>Array.isArray(a) && a.every(v=>typeof v==="string")));
  }
  function preview(text, writers) {
    const [date,...lines]=text.trim().split(/\r?\n/);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10)!==date || !lines.length || lines.length>100) {
      throw Error("Start with a valid review date and include 1–100 source lines.");
    }
    const batch=new Map();
    lines.forEach((line,i)=>{
      const fields=line.split("|").map(t=>t.trim());
      const [name,project,terms,links,fact,url]=fields;
      const found=writers.filter(w=>sameName(w.name,name));
      if (fields.length!==6 || !fact || !safeUrl(url) || line.length>1800) throw Error("Check fields or secure source link on line "+(i+2)+".");
      if (found.length!==1) throw Error("Need one exact writer match for "+name+".");
      const writer=found[0];
      if (!batch.has(writer.id)) batch.set(writer.id,{writer, research:{name:writer.name,date,sources:[]}});
      batch.get(writer.id).research.sources.push({project,terms:split(terms),links:split(links),fact,url:safeUrl(url)});
    });
    return [...batch.values()];
  }
  async function save(client, owner, {writer,research}, ready) {
    const check=()=>{if (!ready()) throw Error("Wait for roster sync and preview again.");};
    check();
    const table=()=>client.from("songwriters");
    const match=q=>q.eq("owner_id",owner).eq("id",writer.id);
    const {data:row,error}=await match(table().select("id,data,updated_at")).single();
    check();
    if (error || !row || !sameName(row.data.name,writer.name) || Number(row.updated_at)!==Number(writer.updatedAt)) {
      throw Error("Profile changed. Refresh the preview.");
    }
    const data={...row.data,artistResearch:research};
    const result=await match(table().update({data,updated_at:Math.max(Date.now(),Number(row.updated_at)+1)}))
      .eq("updated_at",row.updated_at).select("id");
    if (result.error || result.data?.length!==1) throw Error("Could not save this version. Preview again.");
  }
  function searchText(w) {
    return sources(w).flatMap(s=>[s.project,...s.terms,...s.links,s.fact]).join(" ");
  }
  const projects=w=>unique([w.name,...sources(w).map(s=>s.project)]);
  function detect(prompt,writers) {
    const words=norm(prompt);
    const hits=[];
    for (const w of writers) for (const label of projects(w)) {
      const key=norm(label);
      if (key.length<3 || !words.includes(key)) continue;
      const atStart=words.startsWith(key+" ") && /^(?:is |are |needs? |wants? |seeks? |looking for |in |coming to |visiting )/.test(words.slice(key.length+1));
      const explicit=words.startsWith("pair "+key+" with ") || words.startsWith("for "+key+" ") ||
        (words.endsWith(" for "+key) && !/\b(?:written|worked|produced|wrote|credits?|like|similar|sounds?)\b/.test(words));
      if (atStart || explicit) hits.push({id:w.id,label});
    }
    return hits.length===1 ? hits[0] : null;
  }

  const palette=["Afro house","melodic house","tech house","R&B","soul","hip-hop","indie","alternative pop","folk","country",
    "reggae","rock","jazz","Latin","guitar","percussion","piano","spoken word","storytelling","intimate","cinematic","minimal",
    "anthemic","atmospheric","soulful","dark","pop","house","techno","dance","electronic"];
  const directions={
    brief:{label:"Brief"},
    crossover:{label:"Crossover",terms:["soul","R&B","pop","hip-hop","anthemic","folk","reggae"]},
    leftfield:{label:"Left field",terms:["alternative","indie","spoken word","minimal","intimate","jazz","experimental"]},
    club:{label:"Club",terms:["house","techno","club","dance","rhythmic","percussion"]},
    fresh:{label:"Fresh pairing"},
  };
  const marks={"Great fit":8,"Wrong direction":-8,"Too commercial":-5,"Too electronic":-5,"Already worked together":-4};
  const context=(session,s)=>JSON.stringify([session.focus?.id||"",norm(session.focus?.label),session.direction||"brief",s.performerOnly ? "rap performer" : s.role,
    !!s.preferBeyondDance,unique([...s.required.flat(),...s.preferred,...s.references,...s.credits.flat()].map(norm)).sort(),s.less.map(norm).sort(),s.exclude.map(norm).sort(),s.freshWith.map(norm).sort()]);
  function project(w, label=w.name, researched=true, existing=null, withTraits=true) {
    const solo=same(w.name,label);
    const rows=researched ? sources(w).filter(s=>solo || same(s.project,label)) : [];
    const p=existing||M.profile(w);
    p.research=unique(rows.flatMap(s=>s.terms.map(norm)));
    const reviewed=new Set((w.creditReviews||[]).map(r=>norm(r.artist)));
    const mentions=unique(rows.flatMap(s=>s.links)).filter(t=>!reviewed.has(norm(t)));
    // Don't transfer a member's personal history to a group.
    const people=unique([...(solo?p.evidence.map(e=>e.person):[]),...mentions]);
    // A group's sound stays separate from a member's individual bio.
    const main=solo ? [...p.bio.genres,...p.bio.strengths].filter(t=>t.level===3).map(t=>t.label) : [];
    const traits=withTraits ? unique([...main,...rows.flatMap(s=>s.terms),...(solo?palette.filter(t=>p.tags.includes(norm(t))):[])]) : [];
    return {w,label,solo,rows,people,traits,p};
  }
  const denied=(writer,label)=>(writer.creditReviews||[]).some(r=>r.type==="Dismissed" && same(r.artist,label));
  function relationship(a,b) {
    if (denied(a.w,b.label) || denied(b.w,a.label)) return null;
    for (const [from,to] of [[a,b],[b,a]]) {
      if (from.solo && from.p.people.includes(norm(to.label))) return {direct:true,text:from.label+" lists "+to.label+" in profile credits"};
      const source=from.rows.find(s=>s.links.some(t=>same(t,to.label)));
      if (source) return {direct:true,text:"Public link · "+source.fact,url:source.url};
    }
    const mutual=a.people.find(person=>norm(person).length>3 && b.people.some(t=>same(t,person)));
    return mutual ? {direct:false,text:"Both profiles list "+mutual+" · shared name only"} : null;
  }
  function connections(focus,writers,rooms) {
    const result=[];
    for (const w of writers) {
      if (w.id===focus.w.id) continue;
      const past=focus.solo ? rooms.filter(r=>["Held","Demo","Hold","Cut","Released"].includes(r.outcome) &&
        r.ids.includes(w.id) && r.ids.includes(focus.w.id)) : [];
      const link=relationship(focus,project(w,w.name,true,null,false));
      if (past.length || link) result.push({w,past,link});
    }
    return result.sort((a,b)=>b.past.length-a.past.length || Number(!!b.link?.direct)-Number(!!a.link?.direct));
  }
  function rank(session,writers,locationMatches,feedback=[],rooms=[],profiles) {
    const researched=session.useResearch!==false;
    const f=session.focus;
    const artist=f?.external ? {name:f.label,id:f.id,roles:[],tags:[],visitor:true,artistResearch:f.research} : writers.find(w=>w.id===f?.id);
    const focus=artist && project(artist,session.focus.label,researched);
    const direction=directions[session.direction]||directions.brief;
    const memory=focus?.solo ? M.memory(rooms) : new Map();
    const bySlot=new Map(session.plan.slots.map(s=>[s,context(session,s)]));
    const votes=new Map(feedback.map(v=>[v.key,v.value]));
    const projectCache=new Map();
    const candidate=(w,p)=>{
      if (!projectCache.has(w.id)) projectCache.set(w.id,project(w,w.name,researched,p,false));
      return projectCache.get(w.id);
    };
    function adjust(e,s) {
      const w=e.writer;
      const avoid=t=>[...s.less,...s.exclude].some(v=>same(v,t));
      const strongest=terms=>{
        const best=terms.filter(t=>!avoid(t)).map(t=>M.soundMatch(e.profile,t)).filter(Boolean)
          .sort((a,b)=>b.weight-a.weight)[0];
        if (best?.fact && !e.facts.includes(best.fact)) e.facts.push(best.fact);
        return best;
      };
      const reason=t=>{ e.reasons+=" · "+t; };
      if (focus) {
        const link=relationship(focus,candidate(w,e.profile));
        const prior=focus.solo && rooms.some(r=>["Held","Demo","Hold","Cut","Released"].includes(r.outcome) && r.ids.includes(artist.id) && r.ids.includes(w.id));
        const past=memory.get([artist.id,w.id].sort().join("|"))||0;
        const fresh=direction===directions.fresh || s.freshWith.some(t=>same(t,focus.label));
        const penalized=s.freshWith.some(t=>same(t,focus.label) && e.profile.people.includes(norm(t)));
        if (link) e.link=link;
        if (fresh && (link?.direct || prior)) {
          e.reasons=e.reasons.replace(/ · No listed work with [^·]+ · confirm directly/g,"");
          e.prior=true;
        }
        if (e.prior && !penalized) e.score-=22;
        if (!fresh && past) { e.score+=Math.min(6,past); e.historyFit=true; }
        if (fresh && !link?.direct && !prior) e.unconfirmed=true;
        const fit=s.preferBeyondDance ? null : strongest(focus.traits);
        if (fit) {
          // A small common thread can anchor an unexpected pairing, but cannot
          // outweigh the contrasting direction the team explicitly requested.
          const weight=direction===directions.leftfield?3:artist.visitor?9:5;
          e.score+=Math.round(weight*fit.weight);
          reason("Shares "+fit.reason+" with "+focus.label);
        }
        const breadth=s.preferBeyondDance && M.outsideDance(e.profile)[0];
        if (breadth && focus.traits.length) {
          reason("Try "+breadth.label+" against "+focus.label+"’s "+focus.traits[0]+" sound");
        }
      }
      if (direction.terms) {
        const match=strongest(direction.terms);
        if (match) {
          e.score+=Math.round(10*match.weight);
          reason(direction.label+" · "+match.reason);
          if(direction===directions.leftfield && focus?.traits.length) {
            const contrast=focus.traits.find(t=>!match.reason.toLowerCase().includes(t.toLowerCase()));
            if(contrast) reason("Try this with "+focus.label+"’s "+contrast+" sound");
          }
        }
      }
      e.feedbackKey=JSON.stringify([w.id,bySlot.get(s)]);
      e.feedback=votes.get(e.feedbackKey);
      if (Object.hasOwn(marks,e.feedback)) e.score+=marks[e.feedback];
    }
    return {...M.rank(session,writers,locationMatches,{artistId:artist?.id,profiles,traits:w=>researched?unique(sources(w).flatMap(s=>s.terms.map(norm))):[],adjust}),focus};
  }
  return {sources,preview,save,safeUrl,searchText,projects,detect,project,connections,rank,directions,marks};
})(typeof module!=="undefined" ? require("./matching") : Matching);
if (typeof module!=="undefined") module.exports=Creative;
