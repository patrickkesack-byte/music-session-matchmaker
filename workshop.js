// Controls for revising the current brief, reviewing credits and scheduling a room.
const Workshop = (() => {
  const el=(tag,cls,text)=>{
    const n=document.createElement(tag);
    if (cls) n.className=cls;
    if (text) n.textContent=text;
    return n;
  };
  const action=(text,onClick,primary=false)=>{
    const b=el("button",primary?"mini-btn":"mini-btn ghost",text);
    b.type="button";
    b.addEventListener("click",onClick);
    return b;
  };
  function field(parent,label,value="",type="text",options=null) {
    const wrap=el("label","studio-field",label);
    const input=el(options?"select":"input");
    if (options) for(const option of options) input.add(new Option(option,option));
    else input.type=type;
    input.value=value;
    wrap.append(input);
    parent.append(wrap);
    return input;
  }
  const disclosure=(label,cls="studio-panel")=>{
    const details=el("details",cls);
    details.append(el("summary","",label));
    return details;
  };
  const tip=t=>el("p","hint",t);
  function proofs(parent, entry) {
    const list=entry.proofs || [];
    if (!list.length) return;
    const info=disclosure("Credit evidence","credit-evidence");
    for (const item of list) {
      info.append(el("strong","",item.person+" · "+(item.reviewed?item.kind:"From profile")));
      info.append(tip(item.quote || item.text));
    }
    parent.append(info);
  }

  function creditEditor(parent,writer,p,save) {
    const reviews=writer.creditReviews||[];
    const details=disclosure("Review credits · "+p.evidence.length);
    const body=el("div","studio-body");
    const status=tip("");
    const controls=el("div","studio-fields");
    const artist=field(controls,"Artist or collaborator");
    const work=field(controls,"Track or project (optional)");
    const type=field(controls,"Relationship","Collaboration","",["Collaboration","Release","Writing session","Production","Remix","Dismissed"]);
    const list=el("div","credit-list");
    const submit=async reset=>{
      const name=artist.value.trim(), key=Matching.norm(name);
      if (!key || name.length>90 || work.value.length>160) {status.textContent="Use one artist name and a short project title.";return;}
      const next=reviews.filter(r=>Matching.norm(r.artist)!==key);
      if (!reset) next.push({artist:name,type:type.value,work:work.value.trim(),reviewedAt:Date.now(),
        quote:p.evidence.find(e=>e.key===key)?.quote || ""});
      try { await save(next); } catch(error) {status.textContent=error.message;}
    };
    for (const item of [...p.evidence,...reviews.filter(r=>r.type==="Dismissed").map(r=>({person:r.artist,kind:r.type,reviewed:true}))]) {
      const line=el("div","credit-row");
      const review=reviews.find(r=>Matching.norm(r.artist)===Matching.norm(item.person));
      line.append(action(item.person,()=>{
        artist.value=item.person;
        work.value=review?.work || "";
        type.value=review?.type || (item.kind==="Remix"?"Remix":"Collaboration");
        artist.focus();
      }),el("span","",item.reviewed?item.kind:"From profile"));
      if (item.quote || item.text!==item.person) line.append(tip(item.quote || item.text));
      list.append(line);
    }
    body.append(tip("Pick an artist below or add one. Confirmed credits and dismissals apply to this artist across the shared profile. Reset restores automatic detection."),
      controls,action("Save team review",()=>submit(false),true),action("Reset review",()=>submit(true)),status,list);
    details.append(body);
    parent.append(details);
  }

  function briefTools(parent, state, run, analyze) {
    const {session,lists,slot}=state;
    const bar=el("form","refine-bar");
    const query=el("input");
    query.placeholder="Refine this search… e.g. more alt-R&B, less pop, keep Benni";
    query.setAttribute("aria-label","Refine this search");
    query.maxLength=800;
    const submit=el("button","mini-btn","Refine");
    const status=tip("");
    status.setAttribute("role","status");
    bar.append(query,submit);
    const edit=disclosure("Edit filters");
    const body=el("div","studio-body");
    const common=el("div","studio-fields");
    const city=field(common,"City or remote",session.location);
    const date=session.schedule;
    const from=field(common,"Start date",date.mode==="anytime"?"":date.startDate || date.specificDate,"date");
    const to=field(common,"End date",date.mode==="anytime"?"":date.endDate || date.specificDate,"date");
    const weekends=field(common,"Include weekends",date.allowWeekends?"Yes":"No","",["Yes","No"]);
    body.append(common,tip("Use commas between terms and “or” for alternatives in Required or Worked with. Changes here run against the roster without another AI request."));
    const split=v=>v.split(",").map(x=>x.trim()).filter(Boolean);
    const groups=v=>split(v).map(t=>t.split(/\s+or\s+/i));
    const roles=session.plan.slots.map((s,i)=>{
      const box=el("fieldset","studio-fields");
      box.append(el("legend","", (i+1)+" · "+Matching.roleLabel(s)+" · "+lists[i].length+" eligible"));
      const fields={};
      for (const [key,label] of Object.entries({required:"Required",preferred:"Preferred",less:"Less of",exclude:"Exclude",credits:"Worked with",references:"Sound references",sound:"Musical traits",freshWith:"Prefer new to"})) {
        fields[key]=field(box,label,(s[key]||[]).map(t=>Array.isArray(t)?t.join(" or "):t).join(", "));
      }
      const beyond=field(box,"Prefer breadth beyond dance",s.preferBeyondDance?"Yes":"No","",["Yes","No"]);
      const performer=s.role==="rapper" && field(box,"Require rap performance",s.performerOnly?"Yes":"No","",["Yes","No"]);
      const lock=field(box,"Pinned writer","","",["Anyone eligible"]);
      for (const e of lists[i]) lock.add(new Option(e.writer.name,e.writer.id));
      lock.value=s.pin||"Anyone eligible";
      body.append(box);
      return ()=>{
        const next={...s,pin:lock.value==="Anyone eligible"?"":lock.value,preferBeyondDance:beyond.value==="Yes"};
        if (performer) next.performerOnly=performer.value==="Yes";
        for (const [k,input] of Object.entries(fields)) next[k]=["credits","required"].includes(k)?groups(input.value):split(input.value);
        return next;
      };
    });
    function proposed() {
      if ((to.value&&!from.value)||(to.value&&to.value<from.value)) throw new Error("Check the start and end dates.");
      const end=to.value||from.value;
      const mode=!from.value?"anytime":end===from.value?"specific":"range";
      const schedule={...date,mode,startDate:from.value,endDate:end,specificDate:mode==="specific"?from.value:"",allowWeekends:weekends.value==="Yes"};
      return {...session,location:city.value.trim().toLowerCase()||"anywhere",schedule,
        plan:Matching.plan({...session.plan,slots:roles.map(read=>read())})};
    }
    const preview=tip("");
    const counts=()=>{
      try {
        const changed=proposed();
        const {lists}=Intelligence.rank(changed,loadSongwriters());
        preview.textContent=lists.map((l,i)=>Matching.roleLabel(changed.plan.slots[i])+" · "+l.length+" eligible").join("  /  ");
      } catch(e) {preview.textContent=e.message;}
    };
    let timer;
    body.addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(counts,240);});
    body.append(preview,action("Apply filters",()=>{try{run(proposed(),"Updated filters");}catch(e){preview.textContent=e.message;}},true));
    edit.append(body);
    bar.addEventListener("submit",async event=>{
      event.preventDefault();
      const prompt=query.value.trim();
      if (!prompt || submit.disabled) return;
      submit.disabled=true;status.textContent="Reading changes…";
      try {
        const response=await analyze({mode:"refine",prompt,roles:session.plan.slots.map(s=>s.role)});
        if (!bar.isConnected || prompt!==query.value.trim()) {status.textContent="Search changed. Refine again.";return;}
        const plan=Matching.refine(session.plan,response.changes,slot,lists,prompt);
        run({...session,plan},prompt);
      } catch(e) {status.textContent=e.message;}
      finally {submit.disabled=false;}
    });
    const options=el("div","refine-options");
    options.append(edit);
    if (session.priorId) options.append(action("Undo change",()=>run(null)));
    if (session.revision) parent.append(tip("Last change · "+session.revision));
    const pinned=lists.flatMap(l=>l.filter(e=>e.pinned).map(e=>e.writer.name));
    if (pinned.length) parent.append(tip("Pinned · "+pinned.join(" + ")));
    parent.append(bar,status,options);
  }

  function schedulePanel(entries,session,actionLabel) {
    const panel=disclosure(actionLabel,"studio-panel openings");
    const body=el("div","studio-body");
    const form=el("div","studio-fields");
    const local=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zones=[...new Set([local,"America/Los_Angeles","America/New_York","Europe/London","Europe/Amsterdam","Asia/Tokyo","UTC",...(Intl.supportedValuesOf?.("timeZone")||[])])];
    const zone=field(form,"Session time zone",local,"",zones);
    const duration=field(form,"Duration in hours","3","",["1","1.5","2","2.5","3","4","5","6","8"]);
    const out=el("div","studio-results");
    out.setAttribute("role","status");
    const studioIds=loadGoogleSettings().studioCalendarIds||[];
    const studio=field(form,"Studio",studioIds.length?"Any linked studio":"Writers only","",["Writers only",...(studioIds.length?["Any linked studio"]:[]),...studioIds.map((_,i)=>"Studio "+(i+1))]);
    const find=action("Find shared times",async()=>{
      const minutes=Number(duration.value)*60;
      const tz=zone.value;
      const which=studio.selectedIndex-2;
      const selected=studio.selectedIndex===0?[]:which<0?studioIds:[studioIds[which]];
      find.disabled=true;
      out.textContent="Checking calendars…";
      const request=++generation;
      try {
        const result=await Studio.check(entries.map(e=>e.writer),session.schedule,tz,minutes,selected,{
          isIcs:isIcloudLikeCalendarUrl,authorized:hasLiveGoogleToken,google:fetchFreeBusy,
          fetchIcs:fetchIcloudIcsText,parse:parseIcsBusyEventsWithIcalJs,
        });
        if (generation!==request) return;
        out.replaceChildren();
        const missing=result.team.filter(w=>!w.busy);
        if (missing.length) out.append(tip("Confirm directly · "+missing.map(w=>w.name).join(", ")+". No shared time verified."));
        if (result.rooms.some(r=>!r.busy)) out.append(tip("Some studio calendars could not be checked. Only verified studios qualify."));
        const stamp=at=>new Intl.DateTimeFormat("en-US",{timeZone:tz,hour:"numeric",minute:"2-digit"}).format(at);
        for (const slot of result.slots) {
          const day=new Intl.DateTimeFormat("en-US",{timeZone:tz,weekday:"short",month:"short",day:"numeric",year:"numeric"}).format(slot.start);
          out.append(el("p","studio-time",[day,stamp(slot.start)+" – "+stamp(slot.end),tz,which>=0?studio.value:slot.studio].filter(Boolean).join(" · ")));
        }
        if (!result.slots.length && !missing.length) out.append(tip("No verified opening. Try a shorter duration or different dates."));
        if (result.slots.length) out.append(tip("Free on the checked calendars. No time has been booked."));
      } catch(e) {if (generation===request) out.textContent=e.message;}
      finally {find.disabled=false;}
    },true);
    let generation=0;
    form.addEventListener("change",()=>{generation++;out.replaceChildren();});
    body.append(tip(entries.map(e=>e.writer.name).join(" + ")),form,tip("Checks up to 31 days from the brief. The default window is 11 am to 11 pm. Missing calendars need direct confirmation."),find,out);
    panel.append(body);
    return panel;
  }
  return {creditEditor,briefTools,schedulePanel,proofs,field};
})();
