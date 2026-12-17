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
    by("identity-scan").disabled=comparing || !!job;
    start.disabled=comparing || (job?job.pause:!pending);
    by("web-retry").hidden=!!job||!errors;
    by("web-refresh").hidden=!!job||!counts.due;
    by("web-review").disabled=!counts.review;
    by("web-gaps").disabled=!sum("missing","invalid","dismissed",...unresolved);
    by("web-auto").checked=automatic;
  }
  async function start(states) {
    if(job || comparing || !active(account)) return;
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
    by("bio-lines").value="";
    by("bio-progress").textContent="";
    by("bio-preview").replaceChildren();
    by("identity-results").hidden=true;
    by("identity-results").replaceChildren();
    rows=[];
    account=id;
    automatic=!!id&&localStorage.getItem(autoKey())==="yes";
    by("web-status").textContent="";
    draw();
  }
  // Compare the authenticated snapshot. Each save checks the exact row version
  // from the preview, including when the user reverses a previous decision.
  let comparing=false;
  async function applyChecks(items,undo=false) {
    const user=account, batch=crypto.randomUUID();
    const panel=by("identity-results"),status=by("web-status");
    if(comparing||!active(user)||job||!items.length) return;
    comparing=true;
    draw();
    panel.querySelectorAll("button,input").forEach(el=>el.disabled=true);
    let saved=0,skipped=0,errors=0,index=0;
    const current=new Map(rows.map(r=>[r.id,r]));
    const names=Identity.counts(rows.map(r=>r.data));
    const valid=()=>active(user)&&!supabaseWriting&&!supabasePushTimeout&&!inlineEditingWriterId;
    async function saveNext() {
      while(valid() && index<items.length && errors<3) {
        const item=items[index++], row=item.row;
        try {
          if(current.get(row.id)?.updated_at!==row.updated_at || row.data.researchAttempt ||
            (!undo && Identity.compare(row.data,names)?.blocked!==false)) {skipped++;continue;}
          const webResearch=undo?Identity.revert(Research.current(row.data)):Identity.decide(item,batch);
          const updated=await Research.patch(supabaseClient,SHARED_OWNER_ID,row,{webResearch});
          if(updated?.data?.webResearch?.status===webResearch.status) saved++;
          else skipped++;
        } catch {errors++;}
        if(active(user)) status.textContent="Saved "+saved+" of "+items.length+" decisions…";
      }
    }
    try {
      await Promise.all(Array.from({length:4},saveNext));
      if(!active(user)) return;
      await pullSongwritersFromSupabase();
      if(!active(user)) return;
      panel.hidden=true;
      panel.replaceChildren();
      status.textContent=(undo?"Returned to review · ":"Activated · ")+saved+
        " of "+items.length+" · "+skipped+" changed · "+errors+" errors · "+(items.length-index)+" not attempted. No paid lookups.";
    } finally {
      comparing=false;
      draw();
    }
  }
  function compareSaved() {
    if(comparing || !active(account) || job) return;
    const panel=by("identity-results");
    panel.replaceChildren();
    panel.hidden=false;
    const matches=Identity.scan(rows);
    const strong=matches.filter(m=>m.check.strong);
    const restricted=matches.filter(m=>m.check.blocked);
    const other=matches.filter(m=>!m.check.strong&&!m.check.blocked);
    const previous=rows.filter(r=>r.data.webResearch?.identityCheck && r.data.webResearch.status==="ready" && !r.data.webResearch.proposal);
    const title=draft("strong","","Saved source comparison");
    const summary=draft("p","hint",matches.length+" pending profiles compared · "+strong.length+" strong matches · "+other.length+
      " to inspect · "+restricted.length+" held for individual review");
    const info=draft("p","hint","No new web searches or AI charges. Verify the checked artists before saving. Only checked findings will be used for musical preferences. Existing bios and required credits stay unchanged.");
    const actions=draft("div","dna-actions");
    const selection=new Map();
    const save=button("Activate selected",()=>applyChecks([...selection.values()]));
    const count=()=>{
      save.disabled=!selection.size;
      save.textContent="Activate selected ("+selection.size+")";
    };
    actions.append(save,button("Clear selection",()=>{
      for(const el of panel.querySelectorAll('input[type="checkbox"]')) el.checked=false;
      selection.clear();
      count();
    }),button("Close comparison",()=>{panel.hidden=true;panel.replaceChildren();}));
    panel.append(title,summary,info,actions);
    function group(label,items,open) {
      if(!items.length) return;
      const section=draft("details","identity-section");
      section.open=open;
      section.append(draft("summary","",label+" ("+items.length+")"));
      const list=draft("div","identity-list");
      for(const item of items) {
        const {row,check}=item,w=row.data;
        const card=draft("div","identity-row");
        const head=draft("label","identity-name");
        const box=draft("input");
        box.type="checkbox";
        box.disabled=check.blocked;
        box.checked=check.strong;
        box.setAttribute("aria-label","Use findings for "+w.name);
        head.append(box,draft("strong","",w.name));
        const details=draft("details","identity-evidence");
        const signals=draft("summary","",check.why+" · "+check.domains+" source domains");
        details.append(signals,draft("p","identity-bio",w.bio||"Bio unavailable"));
        const findings=[];
        const update=()=>{
          const indices=findings.filter(f=>f.input.checked).map(f=>f.i);
          box.checked=indices.length>0;
          if(box.checked) selection.set(row.id,{row,check:{...check,indices}});
          else selection.delete(row.id);
          count();
        };
        for(const h of check.hits) {
          const s=w.webResearch.sources[h.i];
          const line=draft("p","identity-source");
          const input=draft("input");
          input.type="checkbox";
          input.disabled=check.blocked||!check.indices.includes(h.i);
          input.checked=box.checked&&!input.disabled;
          input.setAttribute("aria-label","Use "+h.host+" for "+w.name);
          input.onchange=update;
          findings.push({input,i:h.i});
          const url=draft("a","dna-source",h.host);
          url.href=Creative.safeUrl(s.url);
          url.target="_blank";url.rel="noopener noreferrer";
          line.append(input,document.createTextNode(s.fact+" "),url);
          if(input.disabled) line.append(document.createTextNode(" · Held"));
          details.append(line);
        }
        box.onchange=()=>{
          for (const {input} of findings) input.checked=!input.disabled&&box.checked;
          update();
        };
        update();
        card.append(head,details);
        list.append(card);
      }
      section.append(list);
      panel.append(section);
    }
    group("Matching titles or collaborators",strong,true);
    group("Other possible matches",other,false);
    group("Individual review required",restricted,false);
    count();
    const batches=new Map();
    for(const row of previous) {
      const check=row.data.webResearch.identityCheck;
      if(!batches.has(check.batch)) batches.set(check.batch,[]);
      batches.get(check.batch).push({row});
    }
    if(batches.size) {
      const undo=draft("details","identity-section");
      undo.append(draft("summary","","Undo saved comparisons"));
      for(const items of [...batches.values()].sort((a,b)=>b[0].row.data.webResearch.identityCheck.at-a[0].row.data.webResearch.identityCheck.at)) {
        const details=draft("details","identity-source");
        const stamp=new Date(items[0].row.data.webResearch.identityCheck.at).toLocaleString();
        details.append(draft("summary","",stamp+" · "+items.length+" profiles"),
          draft("p","hint",items.map(x=>x.row.data.name).sort().join(", ")),
          button("Return these "+items.length+" to review",()=>applyChecks(items,true)));
        undo.append(details);
      }
      panel.append(undo);
    }
  }
  function previewBios() {
    const user=account, panel=by("bio-preview"), status=by("bio-progress"), input=by("bio-lines");
    panel.replaceChildren();
    if(!active(user)) return;
    let items;
    try { items=Research.previewBios(input.value,rows); }
    catch(e) {status.textContent=e.message;return;}
    status.textContent=items.length+" missing bios matched. Check the text and sources before saving.";
    for(const {row,changes} of items) {
      const link=draft("a","dna-source",row.data.name+" · "+new URL(changes.bioSource.url).hostname);
      link.href=changes.bioSource.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      panel.append(link,draft("p","hint",changes.bio));
    }
    const save=button("Save "+items.length+" bios",async()=>{
      const ready=()=>active(user) && !job && !comparing && !supabaseWriting && !supabasePushTimeout && !inlineEditingWriterId;
      if(!ready()) {status.textContent="Wait for other changes to sync first.";return;}
      input.disabled=save.disabled=by("bio-check").disabled=true;
      let saved=0;
      const failed=[];
      try {
        for(const {row,changes} of items) {
          if(!ready()) break;
          try {
            const result=await Research.patch(supabaseClient,SHARED_OWNER_ID,row,changes);
            if(result?.data.bio===changes.bio && result.data.bioSource?.url===changes.bioSource.url) saved++;
            else failed.push(row.data.name);
          } catch { failed.push(row.data.name); }
          if(!active(user)) return;
          status.textContent="Saved "+saved+" of "+items.length+" bios…";
        }
        if(!active(user)) return;
        await pullSongwritersFromSupabase();
        if(!active(user)) return;
        status.textContent="Saved "+saved+" of "+items.length+" bios."+
          (failed.length?" Check changed or unsaved profiles · "+failed.join(", "):"");
        if(saved===items.length) input.value="";
        panel.replaceChildren();
      } finally { input.disabled=save.disabled=by("bio-check").disabled=false; }
    });
    panel.append(save);
  }
  function init(request) {
    by("bio-check").onclick=previewBios;
    by("bio-lines").oninput=()=>{
      by("bio-preview").replaceChildren();
      by("bio-progress").textContent="";
    };
    by("identity-scan").onclick=compareSaved;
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
    } else if(r.status==="ready" && r.identityCheck) {
      section.append(draft("p","hint",r.identityCheck.method+" · "+r.identityCheck.evidence));
      section.append(button("Return to review",async()=>{
        const row=rows.find(t=>t.id===w.id);
        if (!row || Number(row.updated_at)!==Number(w.updatedAt)) {
          section.append(draft("p","hint","Profile changed. Reopen after sync."));return;
        }
        dialog.close();
        await applyChecks([{row}],true);
      }));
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
