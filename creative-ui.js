// All content from profiles and research files is rendered as text.
const CreativeUI = (() => {
  const el=(tag,cls,text)=>{
    const n=document.createElement(tag);
    if (cls) n.className=cls;
    if (text) n.textContent=text;
    return n;
  };
  const hint=t=>el("p","hint",t);
  function button(text,run,primary=false) {
    const b=el("button",primary?"mini-btn":"ghost mini-btn",text);
    b.type="button";
    b.addEventListener("click",run);
    return b;
  }
  function link(url) {
    const safe=Creative.safeUrl(url);
    if (!safe) return el("span");
    const a=el("a","dna-source",new URL(safe).hostname.replace(/^www\./,""));
    a.href=safe;
    a.target="_blank";
    a.rel="noopener noreferrer";
    return a;
  }
  function showSources(parent,research) {
    parent.append(el("h4","",(research.auto?"Web findings · ":"Public sources · reviewed ")+research.date));
    for (const s of research.sources) {
      const row=el("div","dna-source-row");
      if (s.project) row.append(el("strong","",s.project+" · "));
      row.append(document.createTextNode(s.fact+" "),link(s.url));
      if (s.terms.length) row.append(hint(s.terms.join(" · ")));
      parent.append(row);
    }
  }
  function evidence(parent,facts) {
    if (!facts?.length) return;
    const details=el("details","dna-picker");
    details.append(el("summary","","Evidence from the bio"));
    const quotes=new Set(facts.map(f=>f.clause.quote));
    for (const quote of quotes) {
      const labels=facts.filter(f=>f.clause.quote===quote).map(f=>f.label);
      const row=el("div","dna-source-row");
      row.append(el("strong","",labels.join(" · ")),el("p","",quote));
      details.append(row);
    }
    parent.append(details);
  }
  function bioSummary(parent,bio) {
    const {roles,genres,strengths}=bio;
    if (!roles.length && !genres.length && !strengths.length) return;
    const box=el("div","dna-board");
    box.append(el("strong","","From the bio"));
    const list=(label,items)=>{
      if (!items.length) return;
      const row=el("p");
      row.append(el("strong","",label+" · "),document.createTextNode(items.map(item=>item.label).join(", ")));
      box.append(row);
    };
    const main=t=>t.level===3;
    list("Primary work",roles.filter(main));
    list(roles.some(main)?"Additional work":"Work mentioned",roles.filter(t=>!main(t)));
    list("Main genres",genres.filter(main));
    list(genres.some(main)?"Other genres":"Genres mentioned",genres.filter(t=>!main(t)));
    list("Skills",strengths);
    evidence(box,[...roles,...genres,...strengths]);
    parent.append(box);
  }
  function showProfile(writer,history,label=writer.name) {
    const dialog=document.getElementById("artist-dna");
    const writers=loadSongwriters();
    const profile=Creative.project(writer,label);
    const head=el("div","dna-row");
    head.append(el("h3","",label),button("Close",()=>dialog.close()));
    dialog.replaceChildren(head,hint(["Artist DNA",!profile.solo && writer.name,writer.location,...writer.roles||[]].filter(Boolean).join(" · ")));
    const projects=el("div","dna-actions");
    for (const name of Creative.projects(writer)) {
      if (name!==label) projects.append(button(name,()=>showProfile(writer,history,name)));
    }
    const mainWork=profile.solo && profile.p.bio.roles.filter(r=>r.level===3);
    const need=(mainWork?.length ? mainWork.some(r=>r.key==="producer") : writer.roles?.includes("producer"))?"a vocalist":"a producer";
    projects.prepend(button("Pair with "+label,()=>{
      dialog.close();
      switchView("pairing");
      pairingPromptInput.value=label+" is looking for "+need;
      pairingPromptInput.focus();
    },true));
    dialog.append(projects);
    if (profile.solo && !writer.visitor) {
      const tags=(writer.tags||[]).filter(t=>!writer.roles?.includes(t) && t!==writer.location);
      const ai=Matching.aiItems(writer).filter(t=>t.kind!=="role");
      bioSummary(dialog,profile.p.bio);
      dialog.append(el("h4","","Roster profile"),el("p","",writer.bio || "Bio pending"));
      if (tags.length) dialog.append(hint("Profile tags · "+tags.join(" · ")));
      if (ai.length) dialog.append(hint("AI suggestions · "+ai.map(t=>t.value).join(" · ")));
    }
    if (profile.rows.length) showSources(dialog,{date:writer.artistResearch?.date||writer.webResearch?.date,auto:writer.visitor||!Research.manual(writer),sources:profile.rows});
    else dialog.append(hint("No public research on file."));
    if (!writer.visitor && profile.solo) ResearchUI.review(dialog,writer,showSources,next=>showProfile(next,history));
    if (Research.status(writer)==="review" && writerSearchInput.value==="research:review") {
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop=0;
      head.querySelector("button").focus();
      return;
    }
    const connections=Creative.connections(profile,writers,history);
    dialog.append(el("h4","","Roster connections · "+connections.length));
    if (!connections.length) dialog.append(hint("No links found in the available records. Confirm past work directly."));
    if (connections.length) dialog.append(hint("A shared release or credit does not establish a writing session. Only recorded outcomes count toward session history."));
    const extra=el("details");
    extra.append(el("summary","","Show "+(connections.length-6)+" more"));
    connections.forEach(({w,link:relation,past},i)=>{
      const row=el("div","dna-source-row");
      row.append(button(w.name,()=>showProfile(w,history)));
      if (past.length) row.append(hint("Session history · "+past.map(r=>r.outcome).join(", ")));
      if (relation) {
        row.append(hint(relation.text));
        if (relation.url) row.append(link(relation.url));
      }
      (i<6?dialog:extra).append(row);
    });
    if (connections.length>6) dialog.append(extra);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    head.querySelector("button").focus();
  }
  const dna=(writer,history)=>button(Research.status(writer)==="review"?"Artist DNA · Review":Creative.sources(writer).length?"Artist DNA · Sourced":"Artist DNA",()=>showProfile(writer,history()));
  function board(parent,current,revise,history,votes,forget) {
    const {session,focus}=current;
    const box=el("div","dna-board");
    const row=el("div","dna-actions");
    const status=hint("");
    function update(patch,label) {
      try { revise({...session,...patch},label); }
      catch(e) { status.textContent=e.message; }
    }
    if (focus) {
      const heading=el("div","dna-actions");
      heading.append(button("Pairing with "+focus.label,()=>showProfile(focus.w,history(),focus.label)),
        el("span","hint",focus.traits.slice(0,4).join(" · ")),
        button("Remove artist",()=>update({focus:null,direction:"brief"},"Removed artist")));
      box.append(heading);
      if (focus.w.visitor) box.append(hint("Visiting artist · Open the name above to check public sources. Use Remove artist if the identity is wrong."));
    } else {
      const picker=el("details","dna-picker");
      picker.append(el("summary","","Add a session artist"));
      const input=el("select");
      input.setAttribute("aria-label","Session artist");
      input.add(new Option("Choose an artist or project…",""));
      picker.addEventListener("toggle",()=>{
        if (!picker.open || input.options.length>1) return;
        const options=loadSongwriters().flatMap(w=>Creative.projects(w).map(label=>({label,id:w.id,name:w.name})));
        for (const {id,label,name} of options.sort((a,b)=>a.label.localeCompare(b.label))) {
          input.add(new Option(label===name?label:label+" · "+name,JSON.stringify({id,label})));
        }
      });
      input.onchange=()=>{if(input.value) update({focus:JSON.parse(input.value)},"Changed session artist");};
      picker.append(input);
      box.append(picker);
    }
    if (!focus) ResearchUI.addVisitor(box,update,session);
    for (const [value,d] of Object.entries(Creative.directions)) {
      if (value==="fresh"&&!focus) continue;
      const b=button(d.label,()=>update({direction:value},"Direction · "+d.label));
      b.setAttribute("aria-pressed",String(value===(session.direction||"brief")));
      b.disabled=value===(session.direction||"brief");
      if (d.terms) b.title="Favor "+d.terms.join(", ");
      row.append(b);
    }
    const toggle=el("label","dna-toggle","Use public research");
    const check=el("input");
    check.type="checkbox";
    check.checked=session.useResearch!==false;
    check.onchange=()=>{
      update({useResearch:check.checked},"Public research "+(check.checked?"on":"off"));
      if (status.textContent) check.checked=!check.checked;
    };
    toggle.prepend(check);
    row.append(toggle);
    box.append(row);
    const selected=Creative.directions[session.direction];
    if (selected?.terms) box.append(hint("Favor "+selected.terms.join(", ")));
    if (session.direction==="fresh") box.append(hint("Deprioritize listed connections and prior sessions. Check unlisted work directly."));
    if (votes.length) {
      const review=el("details","dna-picker");
      review.append(el("summary","","My A&R feedback ("+votes.length+")"));
      review.append(hint("Only on this device for your account. Feedback adjusts similar searches for the same artist, role and direction. Reports omit it."));
      for(const v of votes) {
        const line=el("div","dna-actions");
        line.append(el("span","hint",v.label+" · "+v.value),button("Forget",()=>forget(v.key)));
        review.append(line);
      }
      box.append(review);
    }
    box.append(status);
    parent.append(box);
  }
  function candidate(parent,e,history,change) {
    evidence(parent,e.facts);
    if (e.link) {
      const row=hint(e.link.text+" ");
      if (e.link.url) row.append(link(e.link.url));
      parent.append(row);
    }
    if (e.prior) parent.append(hint("Lower priority for a fresh pairing due to a known link or session."));
    if (e.historyFit) parent.append(hint("Prior session history helped this match."));
    if (e.unconfirmed) parent.append(hint("No prior connection found here. Confirm directly."));
    const tools=el("div","dna-actions");
    tools.append(dna(e.writer,history));
    if (change) {
      const select=el("select","dna-vote");
      select.setAttribute("aria-label","Private A&R feedback for "+e.writer.name);
      select.title="Adjust similar searches for your account on this device. Clear to undo.";
      select.add(new Option(e.feedback?"Clear feedback":"My feedback…",""));
      for (const mark of Object.keys(Creative.marks)) select.add(new Option(mark,mark));
      select.value=e.feedback||"";
      select.onchange=()=>change(e,select.value);
      tools.append(select);
    }
    parent.append(tools);
  }

  function init() {
    const byId=id=>document.getElementById(id);
    byId("dna-filter").onclick=()=>{
      writerSearchInput.value="has:research";
      writerSearchInput.dispatchEvent(new Event("input"));
    };
    const input=byId("dna-data"), file=byId("dna-file"), output=byId("dna-preview"), status=byId("dna-status");
    const preview=byId("dna-check");
    file.onchange=async()=>{
      output.replaceChildren();
      if (!file.files[0]) return;
      input.value=await file.files[0].text();
      preview.click();
    };
    input.oninput=()=>{ output.replaceChildren(); status.textContent=""; };
    preview.onclick=()=>{
      output.replaceChildren();
      const owner=supabaseUser?.id;
      try {
        const batch=Creative.preview(input.value,loadSongwriters());
        const pending=batch.filter(({writer,research})=>!writer.artistResearch || writer.artistResearch.date!==research.date ||
          JSON.stringify(sources(writer).map(s=>[s.project,s.terms,s.links,s.fact,s.url]))!==JSON.stringify(research.sources.map(s=>[s.project,s.terms,s.links,s.fact,s.url])));
        const additions=pending.filter(t=>!t.writer.artistResearch);
        const changes=pending.length-additions.length;
        status.textContent=batch.length+" matched · "+additions.length+" new · "+changes+" replacements · "+(batch.length-pending.length)+" unchanged";
        if (!pending.length) return;
        for(const {writer,research} of pending) {
          const details=el("details","dna-source-row");
          details.append(el("summary","",writer.name+" · "+research.sources.length+" sources"+(writer.artistResearch?" · Replace research":"")));
          showSources(details,research);
          output.append(details);
        }
        const save=button("Save research for "+pending.length+" writers",async()=>{
          const ready=()=>canUseSupabase() && supabaseUser.id===owner && !supabaseWriting && !supabasePushTimeout && !inlineEditingWriterId;
          for (const control of [save,file,input,preview]) control.disabled=true;
          let count=0;
          try {
            for (const item of pending) {
              status.textContent="Saving "+item.writer.name+"…";
              await Creative.save(supabaseClient,SHARED_OWNER_ID,item,ready);
              count++;
            }
            status.textContent="Saved research for "+count+" writers. Bios unchanged.";
            file.value=input.value="";
          } catch(e) {
            status.textContent="Saved "+count+" of "+pending.length+". "+e.message;
          } finally {
            output.replaceChildren();
            await pullSongwritersFromSupabase();
            for (const control of [file,input,preview]) control.disabled=false;
          }
        },true);
        output.append(save);
      } catch(e) {status.textContent=e.message;}
    };
  }
  function clear() {
    const dialog=document.getElementById("artist-dna");
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    for (const id of ["dna-file","dna-data"]) document.getElementById(id).value="";
    for (const id of ["dna-status","dna-preview"]) document.getElementById(id).replaceChildren();
  }
  return {init,clear,dna,board,candidate};
})();
