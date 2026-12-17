const ResearchUI=(()=>{
  const by=id=>document.getElementById(id);
  const draft=(tag,cls,text)=>{
    const el=document.createElement(tag);
    if (cls) el.className=cls;
    if (text) el.textContent=text;
    return el;
  };
  const button=(label,onClick)=>{
    const b=draft("button","mini-btn ghost",label);
    b.type="button";
    b.onclick=onClick;
    return b;
  };
  const cacheKey=()=>"sessionSync.visitors."+account;
  const autoKey=()=>"sessionSync.refreshResearch."+account;
  let analyze,account,rows=[],job=null,automatic=false;
  const unresolved=["failed","interrupted"];
  const active=id=>id && account===id && canUseSupabase() && supabaseUser.id===id;
  const eligible=row=>Research.status(row.data);
  function draw() {
    const counts={};
    rows.forEach(r=>{const k=eligible(r);counts[k]=(counts[k]||0)+1;});
    const sum=(...names)=>names.reduce((n,k)=>n+(counts[k]||0),0);
    const total=rows.length, pending=sum("pending"),running=sum("running"),errors=sum(...unresolved);
    by("web-coverage").hidden=!account||!total;
    by("web-totals").textContent=[
      (total-pending-running)+" of "+total+" checked",sum("manual","accepted","ready")+" active",
      sum("review")+" to review",sum("missing","invalid","dismissed")+" unresolved",
      errors+" failed or interrupted",sum("due")+" due",running && running+" in progress"
    ].filter(Boolean).join(" · ");
    by("web-meter").max=total||1;
    by("web-meter").value=total-pending-running;
    const start=by("web-start");
    start.textContent=job?(job.pause?"Pausing…":"Pause research"):"Research missing profiles ("+pending+")";
    start.disabled=job?job.pause:!pending;
    by("web-retry").hidden=!!job||!errors;
    by("web-refresh").hidden=!!job||!counts.due;
    by("web-review").disabled=!counts.review;
    by("web-gaps").disabled=!sum("missing","invalid","dismissed",...unresolved);
    by("web-auto").checked=automatic;
  }
  async function start(states) {
    if(job || !active(account)) return;
    const tasks=rows.filter(row=>states.includes(eligible(row)));
    if (!tasks.length) return;
    const user=account, current=job={pause:false};
    const ready=()=>current===job && active(user);
    const out=by("web-status");
    const update=({done,total,errors,conflicts})=>{
      if(ready()) out.textContent="This pass · "+done+" of "+total+" processed · "+errors+" errors · "+conflicts+" skipped or changed. Keep this tab open.";
    };
    update({done:0,total:tasks.length,errors:0,conflicts:0});
    draw();
    try {
      const summary=await Research.run(tasks,row=>Research.processRow({row,client:supabaseClient,owner:SHARED_OWNER_ID,ready,analyze}),
        ()=>!ready()||current.pause||!!supabaseWriting||!!supabasePushTimeout,update);
      if(!ready()) return;
      if(summary.reason || current.pause || summary.done<tasks.length) {
        automatic=false;
        localStorage.removeItem(autoKey());
      }
      await pullSongwritersFromSupabase();
      if(!ready()) return;
      out.textContent=(summary.reason || (summary.done===tasks.length?"Pass complete.":"Paused. Resume after roster sync."))+
        " Processed "+summary.done+" of "+tasks.length+" · "+summary.errors+" errors · "+summary.conflicts+" skipped or changed.";
    } finally { if(current===job) {job=null;draw();} }
  }
  function sync(next) {
    rows=next;
    draw();
    if(automatic&&!job&&rows.some(r=>eligible(r)==="due")) start(["due"]);
  }
  function setUser(id) {
    job=null;
    rows=[];
    account=id;
    automatic=!!id&&localStorage.getItem(autoKey())==="yes";
    by("web-status").textContent="";
    draw();
  }
  function init(request) {
    analyze=request;
    by("web-start").onclick=()=>{if(job) {job.pause=true;draw();} else start(["pending"]);};
    by("web-retry").onclick=()=>start(unresolved);
    by("web-refresh").onclick=()=>start(["due"]);
    by("web-auto").onchange=e=>{
      automatic=e.target.checked;
      localStorage.setItem(autoKey(),automatic?"yes":"no");
      if(automatic) start(["due"]);
    };
    for(const [id,query] of [["web-review","research:review"],["web-gaps","research:gaps"]]) by(id).onclick=()=>{
      writerSearchInput.value=query;
      writerSearchInput.dispatchEvent(new Event("input"));
    };
  }
  function review(dialog,w,showSources,nextProfile) {
    const r=Research.current(w);
    if(!r || (Research.manual(w) && !r.sources?.length)) return;
    const proposal=r.proposal || r;
    const section=draft("div","dna-check");
    const pending=proposal.status==="review" || !!r.proposal;
    if(pending) {
      section.append(draft("strong","","Check identity before using"),draft("p","hint",proposal.reason));
      const hits=Research.overlap(w);
      if (hits.length) section.append(draft("p","hint","Also in the profile · "+hits.join(" · ")+". Verify the context."));
      showSources(section,{...proposal,auto:true});
    } else if(r.status==="ready") section.append(draft("p","hint","Automatic match · "+r.reason));
    else if(r.status==="accepted") section.append(draft("p","hint","Team approved these web findings."));
    else section.append(draft("p","hint",r.status==="dismissed"?"Web findings dismissed.":r.status==="missing"?"No usable sources returned.":"Research incomplete."));
    const actions=draft("div","dna-actions"), message=draft("p","hint");
    const id=account;
    const inQueue=pending && writerSearchInput.value==="research:review";
    function next() {
      const waiting=loadSongwriters().filter(v=>Research.status(v)==="review" && v.id!==w.id).sort((a,b)=>a.name.localeCompare(b.name));
      const next=waiting.find(v=>v.name.localeCompare(w.name)>0)||waiting[0];
      if(next && active(id)) nextProfile(next);
      else dialog.close();
    }
    async function save(accept) {
      if (!active(id)) return;
      const row=rows.find(t=>t.id===w.id);
      if (!row || Number(row.updated_at)!==Number(w.updatedAt) || row.data.researchAttempt) {
        message.textContent="Profile changed. Reopen after sync.";return;
      }
      actions.querySelectorAll("button").forEach(b=>b.disabled=true);
      const keep={...r,lastCheck:proposal.date};
      delete keep.proposal;
      const webResearch=accept?{...proposal,status:"accepted"}:r.proposal?keep:{...proposal,status:"dismissed"};
      const changes={webResearch};
      if(accept && Research.manual(w)) {
        const existing=row.data.artistResearch;
        changes.artistResearch={...existing,sources:[...existing.sources,...proposal.sources.filter(s=>!existing.sources.some(t=>t.url===s.url))]};
      }
      try {
        const saved=await Research.patch(supabaseClient,SHARED_OWNER_ID,row,changes);
        if(!active(id)) return;
        if(!saved) throw Error("This profile changed. Reopen it and check again.");
        const stillOpen=()=>dialog.open && section.isConnected && active(id);
        if(!inQueue && stillOpen()) dialog.close();
        await pullSongwritersFromSupabase();
        if(inQueue && stillOpen()) next();
      } catch(e) {message.textContent=e.message;}
    }
    if (pending || r.status==="dismissed") actions.append(button(Research.manual(w)?"Add new sources":"Use these findings",()=>save(true)));
    if (pending || ["accepted","ready"].includes(r.status)) actions.append(button("Dismiss findings",()=>save(false)));
    if(inQueue) {
      actions.append(button("Skip to next",next));
      section.append(draft("p","hint","Decisions update the team profile and open the next writer. Skip leaves the finding pending."));
    }
    section.append(actions,message);
    dialog.append(section);
  }

  async function lookup(name) {
    const id=account;
    let cached=[];
    try {cached=JSON.parse(localStorage.getItem(cacheKey())||"[]").filter(c=>Date.now()-c.at<30*86400000);} catch {cached=[];}
    const hit=cached.find(c=>c.name.toLowerCase()===name.toLowerCase());
    if(hit) return hit.result;
    const result=await analyze({mode:"research",name});
    if(!active(id)) throw Error("Sign in again.");
    try {localStorage.setItem(cacheKey(),JSON.stringify([{name,result,at:Date.now()},...cached].slice(0,40)));} catch { /* Search can still run without the cache. */ }
    return result;
  }
  async function context(prompt,parsed,writers) {
    const focus=Creative.detect(prompt,writers);
    const direction=/\b(?:unexpected|left[ -]field|out of the box)\b/i.test(prompt)?"leftfield":"brief";
    if(focus) return {focus,direction};
    const label=Research.visitor(prompt,parsed.visitingArtist,writers);
    if(!label||!by("visitor-lookup").checked) return {direction};
    sessionStatus.textContent="Checking public sources for "+label+"…";
    try {
      const result=await lookup(label),guest=Research.external(result);
      if(guest) return {focus:guest,direction};
      return {visitorNotice:"Could not confirm "+label+". Using the brief alone. Open artist lookup to review.",visitorDraft:result,direction};
    } catch {
      return {visitorNotice:"Web lookup failed. Using the brief alone. You can retry below.",direction};
    }
  }
  function addVisitor(box,update,session) {
    if(session.visitorNotice) box.append(draft("p","hint",session.visitorNotice));
    const details=draft("details","dna-picker");
    details.append(draft("summary","","Look up a visiting artist"));
    const row=draft("div","dna-actions"),input=draft("input","visitor-name");
    const message=draft("p","hint","One paid web search per new public name. No roster entry is created.");
    const preview=draft("div");
    input.placeholder="Public artist name";
    input.setAttribute("aria-label","Visiting artist name");
    const apply=result=>{
      preview.replaceChildren();
      if(!result.sources?.length) {message.textContent="No usable sources. Check spelling or try a public project name.";return;}
      message.textContent=result.clear?"Check the artist before applying.":"Identity uncertain. Verify the sources before applying.";
      for(const s of result.sources) {
        const p=draft("p","hint",s.fact+" "),a=draft("a","dna-source","Source");
        a.href=Creative.safeUrl(s.url);a.target="_blank";a.rel="noopener noreferrer";
        p.append(a);preview.append(p);
      }
      preview.append(button("Pair with "+result.name,()=>update({focus:Research.external({...result,clear:true}),visitorDraft:null,visitorNotice:""},"Visiting artist")));
    };
    const go=button("Look up",async()=>{
      const name=input.value.trim();
      preview.replaceChildren();
      if(!Research.validName(name)) {message.textContent="Enter a public music name.";return;}
      if(loadSongwriters().some(w=>Creative.projects(w).some(n=>Matching.norm(n)===Matching.norm(name)))) {
        message.textContent="Already on the roster. Use Add a session artist above.";return;
      }
      go.disabled=true;
      message.textContent="Searching…";
      try {const result=await lookup(name);if(input.value.trim()===name) apply(result);}
      catch(e) {message.textContent=e.message;}
      finally {go.disabled=false;}
    });
    input.oninput=()=>{preview.replaceChildren();message.textContent="";};
    if(session.visitorDraft) {input.value=session.visitorDraft.name;apply(session.visitorDraft);}
    row.append(input,go);
    details.append(row,message,preview);
    box.append(details);
  }
  return {init,setUser,sync,review,context,addVisitor};
})();
