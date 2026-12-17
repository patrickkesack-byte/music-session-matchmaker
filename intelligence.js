// UI for structured briefs. Writer data and room scoring stay in this browser.
const Intelligence = (() => {
  const byId = id => document.getElementById(id);
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const button = (label, action, cls = "ghost mini-btn") => {
    const btn = node("button", cls, label);
    btn.type = "button";
    btn.addEventListener("click", action);
    return btn;
  };
  let userId, state;
  const pending = new Map();
  const cache = new Map();
  const reviewed = new Set();
  let reviewList = [], batch;
  let enrichment;
  const pauseKey = () => "sessionSync.pauseAI." + userId;

  function showProgress({total, current, tagged, missing, failed, blocked, paused}) {
    const done = current + missing === total;
    const label = blocked ? "Stopped after errors" : paused ? "Paused" : done ? "Up to date" :
      failed && current + missing + failed === total ? "Needs retry" : "Analyzing";
    byId("ai-coverage").hidden = !total;
    byId("ai-missing").classList.toggle("hidden", !missing);
    byId("ai-progress").textContent = [
      "AI profiles", label, current + " of " + (total - missing) + " analyzed",
      tagged + " with new suggestions", missing && missing + " need bios", failed && failed + " failed",
    ].filter(Boolean).join(" · ");
    const btn = byId("ai-toggle");
    btn.dataset.action = paused ? "Resume" : blocked || label === "Needs retry" ? "Retry" : "Pause";
    btn.textContent = btn.dataset.action + " on this device";
  }
  const key = () => "sessionSync.savedRooms." + userId;
  const saved = () => JSON.parse(localStorage.getItem(key()) || "[]");
  const slotIds = room => Matching.ids(room.members);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function gaps(writer) {
    const unknown=t=>/^(?:unknown|tbd|n\/a|unspecified)?$/i.test(String(t||"").trim());
    const base=String(writer.bio||"").match(/\b(LA|Los Angeles|London|Miami|New York|Nashville|Berlin)[– -]based\b/i)?.[1];
    return [!writer.roles?.length && "missing role",unknown(writer.location) && "missing location",
      base && !writerMatchesSessionLocation({...writer,tags:[]},base) && "bio mentions "+base,
      unknown(writer.roster) && "missing roster",!Matching.hasBio(writer) && "missing bio"].filter(Boolean);
  }
  function init() {
    ResearchUI.init(analyze);
    CreativeUI.init();
    byId("run-audit").addEventListener("click",runAudit);
    byId("past-session").addEventListener("toggle",()=>{
      if (byId("past-session").open && userId) setupSessionLog();
    });
    byId("profile-gaps").addEventListener("click", () => {
      writerSearchInput.value = "needs:review";
      writerSearchInput.dispatchEvent(new Event("input"));
    });
    byId("ai-missing").addEventListener("click", () => {
      writerSearchInput.value = "needs:bio";
      writerSearchInput.dispatchEvent(new Event("input"));
    });
    byId("ai-toggle").addEventListener("click", event => {
      const pause = event.currentTarget.dataset.action === "Pause";
      localStorage.setItem(pauseKey(), String(pause));
      enrichment?.pause(pause);
      if (!pause) pullSongwritersFromSupabase();
    });
    window.addEventListener("storage", event => {
      if (event.key === pauseKey()) enrichment?.pause(event.newValue === "true");
    });
    byId("review-matches").addEventListener("click", reviewBatch);
  }

  function setUser(id) {
    if (id === userId) return;
    userId = id;
    byId("past-session").open=false;
    byId("past-session-form").replaceChildren();
    byId("audit-results").replaceChildren();
    ResearchUI.setUser(id);
    CreativeUI.clear();
    shared=[];
    enrichment?.stop();
    byId("ai-coverage").hidden = true;
    enrichment = id && Enrichment.create({
      analyze, status:showProgress, paused:localStorage.getItem(pauseKey()) === "true",
      ready:() => canUseSupabase() && supabaseUser.id === id && !supabasePushTimeout && !supabaseWriting,
      write:(row, profile) => Enrichment.save(supabaseClient, SHARED_OWNER_ID, row, profile),
    });
    cache.clear();
    pending.clear();
    reviewed.clear();
    batch = null;
    reviewList = [];
    byId("review-progress").textContent = "";
    state = null;
    latestRenderedSessionId = null;
    selectedPairingWriterIds.clear();
    pairingResultsCard.classList.add("hidden");
    reportPanel.classList.add("hidden");
    renderSaved();
  }

  async function analyze(fields) {
    if (!canUseSupabase()) throw new Error("Sign in to use AI.");
    const {data} = await supabaseClient.auth.getSession();
    if (!data.session?.access_token || data.session.user.id !== userId) throw new Error("Please sign in again.");
    const response = await fetch("/api/ai-pairing", {
      method: "POST",
      headers: { "Content-Type":"application/json", Authorization:"Bearer " + data.session.access_token },
      body: JSON.stringify({...fields, timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Object.assign(new Error(result?.error || "The AI service is unavailable. Try again shortly."),{status:response.status});
    return result;
  }

  function setReviewList(writers) {
    reviewList = writers;
    const queue = writers.filter(w => !reviewed.has(w.id) && !Matching.isCurrent(w) && Matching.creativeText(w));
    const btn = byId("review-matches");
    btn.classList.toggle("hidden", !batch && !queue.length);
    btn.textContent = batch ? "Stop after current profile" : queue.length
      ? "Suggest updates for " + (queue.length > 5 ? "next 5" : queue.length) : "Review complete";
    btn.disabled = !batch && !queue.length;
    return queue.slice(0,5);
  }

  async function requestSuggestions(writer, source) {
    const owner = userId;
    if (!pending.has(writer.id)) pending.set(writer.id, analyze({mode:"profile", bio:source}));
    try {
      const response = await pending.get(writer.id);
      if (owner !== userId) return [];
      cache.set(writer.id, {source, items:response.suggestions});
      reviewed.add(writer.id);
      return response.suggestions;
    } finally {
      pending.delete(writer.id);
    }
  }

  async function reviewBatch() {
    if (batch) {
      batch.stop = true;
      return;
    }
    const queue = setReviewList(reviewList);
    if (!queue.length || !window.confirm("Send bios and extracted credits to OpenAI for " +
      queue.map(w => w.name).join(", ") + "? Each profile uses one request. You review changes before saving.")) return;
    const task = { stop:false };
    batch = task;
    setReviewList(reviewList);
    const status = byId("review-progress");
    let done = 0;
    try {
      for (const writer of queue) {
        if (task.stop || batch !== task) break;
        status.textContent = "Reading " + writer.name + " · " + (done+1) + " of " + queue.length;
        await requestSuggestions(writer, Matching.creativeText(writer));
        done++;
        const card = [...songwriterList.children].find(el => el.dataset.writerId === writer.id);
        const details = card?.querySelector(".profile-insights");
        if (details) {
          if (details.dataset.ready) {
            details.querySelector(".profile-review").replaceChildren();
            delete details.dataset.ready;
          }
          details.open = true;
          details.dispatchEvent(new Event("toggle"));
        }
      }
      if (batch === task) status.textContent = done + " reviewed. Check suggestions on each profile.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      if (batch === task) batch = null;
      setReviewList(reviewList);
    }
  }

  function attachProfile(item, writer) {
    const details = item.querySelector(".profile-insights");
    details.before(CreativeUI.dna(writer,history));
    const sourceUrl=Creative.safeUrl(writer.bioSource?.url);
    if(sourceUrl && writer.bioSource.source===Matching.sourceKey(writer.bio)) {
      const link=node("a","dna-source","Bio source · "+new URL(sourceUrl).hostname);
      link.href=sourceUrl;
      link.target="_blank";
      link.rel="noopener noreferrer";
      details.before(link);
    }
    const missing=gaps(writer);
    if (missing.length) details.before(node("p","gap-note","Review · "+missing.join(" · ")));
    const stored = Matching.isCurrent(writer);
    const tags = Matching.aiItems(writer);
    if (tags.length) details.querySelector("summary").textContent = "Credits & AI suggestions · " + tags.map(s => s.value).join(" · ");
    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.ready) return;
      details.dataset.ready = "true";
      const panel = details.querySelector(".profile-review");
      const p = Matching.profile(writer);
      const examples = [...new Set(p.evidence.filter(e => e.kind === "Credit").map(e=>e.text))];
      if (examples.length) {
        const works = node("ul", "profile-credits");
        examples.forEach(e => works.append(node("li", "", e)));
        panel.append(works);
      }
      const source = Matching.creativeText(writer);
      const preview = node("details", "profile-preview");
      preview.append(node("summary", "", "Preview text sent to OpenAI"), node("p", "", source));
      const status = node("p", "hint");
      status.setAttribute("role","status");
      const results = node("div", "suggestion-list");
      const suggest = button("Suggest profile updates", async () => {
        const owner = userId;
        suggest.disabled = true;
        status.textContent = "Reading credits and bio…";
        try {
          const suggestions = await requestSuggestions(writer,source);
          if (owner !== userId) return;
          review(suggestions);
          setReviewList(reviewList);
        } catch (error) {
          status.textContent = error.message;
        } finally {
          suggest.disabled = false;
        }
      });
      suggest.disabled = !source;
      panel.append(preview);
      if (!stored) panel.append(suggest);
      panel.append(status, results);
      Workshop.creditEditor(panel,writer,p,async reviews=>{
        await applyUpdates(writer,source,[],[],reviews);
        songwriterStatus.textContent="Saved credit review for "+writer.name+".";
        renderSongwriters();
        renderLatestSessionResult();
      });
      function review(items, shared = false) {
        results.replaceChildren();
        const suggestions = Matching.suggestions(writer, items);
        status.textContent = suggestions.length
          ? shared ? "AI suggestions · Select to add to confirmed fields or remove from AI suggestions. Edits apply when you add."
            : "AI preview · Select and edit what you want to add to confirmed fields."
          : "No new supported suggestions for this profile.";
        if (!suggestions.length) return;
        const rows = suggestions.map(s => {
          const row = node("div", "suggestion-row");
          const check = node("input");
          check.type = "checkbox";
          check.setAttribute("aria-label", "Approve " + s.value);
          const input = node(s.kind === "role" ? "select" : "input");
          input.setAttribute("aria-label", "Edit " + s.kind + " suggestion");
          if (s.kind === "role") Matching.roles.forEach(r => input.add(new Option(r,r)));
          input.value = s.value;
          const evidence = node("div");
          evidence.append(node("strong", "", s.kind + " · "), document.createTextNode("“" + s.evidence + "”"));
          row.append(check,input,evidence);
          results.append(row);
          return {s, check, input};
        });
        const approve = button("Add selected to shared profile", async () => {
          const selected = rows.filter(r => r.check.checked);
          const updates = selected.map(r => ({...r.s, value:r.input.value.trim().toLowerCase()}));
          if (!updates.length || updates.some(s => !Matching.norm(s.value) || /[,|\n@]/.test(s.value) || s.value.length > 55)) {
            status.textContent = "Select at least one suggestion. Use a single value of up to 55 characters per field.";
            return;
          }
          approve.disabled = true;
          try {
            await applyUpdates(writer, source, updates, shared ? selected.map(r => r.s.value) : []);
            cache.delete(writer.id);
            songwriterStatus.textContent = "Updated " + writer.name + " with the selected attributes.";
            renderSongwriters();
            renderLatestSessionResult();
          } catch (error) {
            status.textContent = error.message;
            approve.disabled = false;
          }
        }, "mini-btn");
        results.append(approve, shared ? button("Remove selected suggestions", async () => {
          const removed = rows.filter(r => r.check.checked).map(r => r.s.value);
          if (!removed.length) { status.textContent = "Select a suggestion to remove."; return; }
          try {
            await applyUpdates(writer, source, [], removed);
            songwriterStatus.textContent = "Removed selected AI suggestions for " + writer.name + ".";
            renderSongwriters();
            renderLatestSessionResult();
          } catch (error) { status.textContent = error.message; }
        }) : button("Dismiss", () => {
          cache.delete(writer.id);
          results.replaceChildren();
          status.textContent = "Suggestions dismissed.";
        }));
      }
      const previous = cache.get(writer.id);
      if (stored) review(tags, true);
      else if (previous?.source === source) review(previous.items);
    });
    if (!stored && cache.has(writer.id)) details.open = true;
  }

  async function applyUpdates(writer, source, updates, removed, reviews) {
    if (!canUseSupabase() || inlineEditingWriterId || supabasePushTimeout || supabaseWriting) throw new Error("Finish editing and let the roster sync first.");
    const current = loadSongwriters().find(w => w.id === writer.id);
    if (!current || current.updatedAt !== writer.updatedAt || Matching.creativeText(current) !== source) throw new Error("Profile changed. Reopen it for a fresh review.");
    const next = { ...current, roles:normalizeRoles([...(current.roles || []), ...updates.filter(s => s.kind === "role").map(s => s.value)]),
      tags:normalizeTagsArray([...current.tags, ...updates.filter(s => s.kind !== "role").map(s => s.value)]),
      updatedAt:Math.max(Date.now(), current.updatedAt + 1) };
    if (removed.length) next.aiProfile = {...current.aiProfile, items:current.aiProfile.items.filter(s => !removed.includes(s.value))};
    if (reviews) next.creditReviews=reviews;
    // Approvals update just this row, only when the reviewed version still exists.
    const {data,error} = await supabaseClient.from("songwriters").update({data:next, updated_at:next.updatedAt})
      .eq("owner_id", SHARED_OWNER_ID).eq("id",writer.id).eq("updated_at",current.updatedAt).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("Profile changed. Wait for sync and reopen it.");
    saveSongwriters(loadSongwriters().map(w => w.id === next.id ? next : w), {skipRemote:true,skipSupabase:true});
  }

  // A shared lineup lives on the first writer's row. This uses the same team
  // access policy as the roster, without creating synthetic writers.
  let shared = [];
  function history() {
    return [...shared,...saved().filter(r=>!shared.some(other=>other.id===r.id))];
  }
  function syncProfiles(rows) {
    const next=rows.flatMap(row=>(row.data.teamRooms||[]).filter(r=>r.ids?.[0]===row.id &&
      (r.session?.plan?.slots || (r.sessionDate && Matching.sessionOutcomes.includes(r.outcome)))));
    if (!same(shared,next)) {
      shared=next;
      renderSaved();
    }
    ResearchUI.sync(rows);
    enrichment?.update(rows);
  }
  async function writeShared(record,next) {
    const anchor=record.ids[0], owner=userId;
    if (!canUseSupabase() || supabaseWriting || supabasePushTimeout || inlineEditingWriterId) throw new Error("Finish editing and wait for sync first.");
    const {data:row,error}=await supabaseClient.from("songwriters").select("id,data,updated_at")
      .eq("owner_id",SHARED_OWNER_ID).eq("id",anchor).single();
    if (error || !row || owner!==userId) throw new Error("Could not load the first writer. Check roster sync.");
    const previous=row.data.teamRooms||[];
    const old=previous.find(r=>r.id===record.id);
    if (old?.version!==record.version) throw new Error("Room changed. Wait for the latest team update.");
    const teamRooms=previous.filter(r=>r.id!==record.id);
    if (next) teamRooms.unshift({...next,version:crypto.randomUUID()});
    const version=Number(row.updated_at);
    const stamp=Math.max(Date.now(),version+1);
    const result=await supabaseClient.from("songwriters").update({data:{...row.data,teamRooms},updated_at:stamp})
      .eq("owner_id",SHARED_OWNER_ID).eq("id",anchor).eq("updated_at",row.updated_at).select("id");
    if (owner!==userId) return;
    if (result.error || !result.data?.length) throw new Error("Room could not sync. Reopen it and try again.");
    shared=[...shared.filter(r=>r.ids[0]!==anchor),...teamRooms];
    const writers=loadSongwriters();
    const w=writers.find(w=>w.id===anchor);
    if (w && w.updatedAt===version) {
      w.teamRooms=teamRooms;
      w.updatedAt=stamp;
      saveSongwriters(writers,{skipRemote:true,skipSupabase:true});
    }
  }

  function setupSessionLog() {
    const form=byId("past-session-form"), owner=userId;
    form.replaceChildren();
    const today=()=>new Intl.DateTimeFormat("sv-SE").format(new Date());
    const date=Workshop.field(form,"Session date","","date");
    date.max=today();
    date.required=true;
    const names=node("datalist");
    names.id="past-session-names";
    const writers=loadSongwriters();
    const choices=new Map();
    for(const w of writers) {
      const label=[w.name,w.roster,w.location].filter(Boolean).join(" · ");
      const unique=choices.has(label)?label+" · "+w.id:label;
      choices.set(unique,w);
      names.append(new Option(unique,unique));
    }
    const members=node("div","dna-actions");
    form.append(names,members);
    const add=button("Add writer",()=>{
      const field=Workshop.field(members,"Writer "+(members.children.length+1));
      field.setAttribute("list",names.id);
      field.placeholder="Type a roster name";
      if(members.children.length<=2) field.required=true;
      add.disabled=members.children.length>=6;
    });
    form.append(add);
    add.click();add.click();
    const outcome=Workshop.field(form,"Outcome","","",["",...Matching.sessionOutcomes]);
    outcome.required=true;
    const again=Workshop.field(form,"Pair again?","Undecided","",["Undecided","Yes","No"]);
    const submit=node("button","mini-btn","Log session");
    submit.type="submit";
    const status=node("p","hint");
    status.setAttribute("role","status");
    form.append(submit,status);
    form.onsubmit=event=>{
      event.preventDefault();
      if(!owner || owner!==userId) return;
      try {
        const current=loadSongwriters();
        const people=Array.from(members.querySelectorAll("input"),input=>input.value.trim()).filter(Boolean).map(value=>{
          const selected=choices.get(value);
          const found=current.filter(w=>selected?w.id===selected.id && w.name===selected.name:Matching.norm(w.name)===Matching.norm(value));
          return found.length===1 ? found[0] : null;
        });
        const entry=Matching.loggedSession(date.value,people,outcome.value,again.value,today(),history());
        localStorage.setItem(key(),JSON.stringify([{...entry,id:crypto.randomUUID()},...saved()]));
        renderSaved();
        form.reset();
        status.textContent="Saved privately · "+entry.names.join(" + ")+" · "+entry.sessionDate;
        if(state && showLatestPairingResults) render(state.session,current);
      } catch(e) {status.textContent=e.message;}
    };
  }

  function renderSaved() {
    const list = byId("saved-rooms-list");
    const rooms = userId ? history() : [];
    byId("saved-rooms").classList.toggle("hidden", !userId);
    list.replaceChildren();
    if (!rooms.length) return;
    list.append(node("p","hint","Private rooms stay on this device. Share a lineup, filters, dates and outcomes with the roster team. Shared rooms are stored with the first writer and are lost if that profile is deleted."));
    rooms.forEach(record => {
      const row = node("div", "saved-room");
      const session=record.session||loadSessions().find(s=>s.id===record.sessionId);
      const status=node("span","hint",record.version?"Team":"Private");
      const open=button(record.names.join(" + "), () => {
        if (!session) {
          sessionStatus.textContent = "The original search is no longer on this device.";
          return;
        }
        const sessions=loadSessions();
        if (!sessions.some(s=>s.id===session.id)) saveSessions([session,...sessions]);
        state = null;
        latestRenderedSessionId = session.id;
        showLatestPairingResults = true;
        pairingPromptInput.value = session.promptText || session.title;
        sessionStatus.textContent = "";
        selectedPairingWriterIds.clear();
        reportPanel.classList.add("hidden");
        byId("saved-rooms").open = false;
        render(session,loadSongwriters(),record);
      });
      row.append(record.sessionDate ? node("strong","",record.sessionDate+" · "+record.names.join(" + ")) : open,status);
      const outcome=Workshop.field(row,"Outcome",record.outcome||"Saved","",record.sessionDate ? Matching.sessionOutcomes :
        ["Saved","Invited","Accepted",...Matching.sessionOutcomes,"Cancelled"]);
      const again=Workshop.field(row,"Pair again?",record.again||"Undecided","",["Undecided","Yes","No"]);
      const update=async action=>{
        const local=saved().filter(r=>r.id!==record.id);
        const next={...record,outcome:outcome.value,again:again.value};
        row.querySelectorAll("button,select").forEach(c=>c.disabled=true);
        const account=userId;
        try {
          if (action==="share" && record.sessionDate) {
            const participants=loadSongwriters();
            if(!record.ids.every(id=>participants.some(w=>w.id===id))) throw Error("A participant is no longer on the roster.");
            await writeShared(record,next);
          } else if (action==="share") {
            if (!session) throw new Error("Open a new search first.");
            const {id,plan,location,schedule,publishedOnly,includePublished,createdAt,focus,direction,useResearch}=session;
            const title=record.names.join(" + ");
            next.session={id,plan,location,schedule,publishedOnly,includePublished,createdAt,focus,direction,useResearch,title,promptText:title};
            await writeShared(record,next);
          } else if (record.version) {
            await writeShared(record,action==="private"?null:next);
          }
          if (userId!==account) return;
          if (action==="private" || (!record.version && action==="save")) {
            delete next.version;
            local.unshift(next);
          }
          localStorage.setItem(key(),JSON.stringify(local));
          renderSaved();
          if (state && showLatestPairingResults) render(state.session,loadSongwriters());
        } catch(error) {
          status.textContent=error.message;
          row.querySelectorAll("button,select").forEach(c=>c.disabled=false);
        }
      };
      row.append(button("Save outcome",()=>update("save")),
        button(record.version?"Move to private":"Share with team",()=>update(record.version?"private":"share")));
      if (!record.version) row.append(button("Remove",()=>update("remove")));
      list.append(row);
    });
  }

  const voteKey=()=>"sessionSync.feedback."+userId;
  function votes() {
    if (!userId) return [];
    try {
      const items=JSON.parse(localStorage.getItem(voteKey())||"[]");
      return Array.isArray(items) ? items.filter(v=>v && Object.hasOwn(Creative.marks,v.value)) : [];
    } catch { return []; }
  }
  function rank(session,writers) {
    return Creative.rank(session,writers,writerMatchesSessionLocation,votes(),history());
  }

  // Fixed inputs isolate ranking from changes in the AI interpretation of a brief.
  // Use the same live profiles, eligibility rules, feedback and room logic as Pairing.
  function runAudit() {
    const output=byId("audit-results");
    output.replaceChildren();
    const writers=loadSongwriters();
    if (!userId || !lastSupabaseSyncMs || !writers.length) {
      output.textContent="Wait for roster sync and try again.";
      return;
    }
    const count=fn=>writers.filter(fn).length;
    const profiles=writers.map(Matching.profile);
    // Reuse parsed bios for this snapshot only. Each ranking gets its own research fields.
    const snapshot=new Map(profiles.map(p=>[p.writer,p]));
    const rooms=history(), memory=Matching.memory(rooms), feedback=votes();
    const line=text=>output.append(node("p","hint",text));
    const missing=count(w=>!Matching.hasBio(w));
    const synced=new Date(lastSupabaseSyncMs).toLocaleString();
    const conflicts=writers.filter(w=>gaps(w).some(t=>t.startsWith("bio mentions")));
    line(writers.length+" profiles · Last sync "+synced+" · "+missing+" missing or placeholder bios");
    if (conflicts.length) line("Check listed city against bio for "+conflicts.map(w=>w.name).join(", "));
    line(profiles.filter(p=>p.bio.roles.length).length+" with roles in bios · "+
      profiles.filter(p=>p.bio.genres.length).length+" with genres in bios · "+
      profiles.filter(p=>p.evidence.length).length+" with listed credits or collaborators");
    line(count(w=>Matching.isCurrent(w))+" current AI profiles · "+count(w=>Creative.sources(w).length)+
      " with active research · "+count(w=>Research.status(w)==="review")+" awaiting review · "+
      count(w=>Research.status(w)==="due")+" due for refresh");
    line(memory.size+" pairs with positive session history · "+feedback.length+" private ratings on this device");
    const checks=[
      ["Pop writer with hooks","LA",{role:"co-writer",required:[["pop"]],preferred:["hooks"]}],
      ["R&B topliner","LA",{role:"topliner",required:[["r&b"]]}],
      ["Vocals beyond dance","LA",{role:"singer",preferBeyondDance:true}],
      ["Hip-hop vocals","LA",{role:"rapper"}],
      ["Country writer with storytelling","Nashville",{role:"co-writer",required:[["country"]],preferred:["storytelling"]}],
      ["House producer","London",{role:"producer",required:[["house"]]}],
      ["Producer with a Kim Petras credit","LA",{role:"producer",credits:[["Kim Petras"]]}],
      ["Intimate indie vocalist","Anywhere",{role:"singer",required:[["indie"]],preferred:["intimate"]}],
      ["House or techno producer + soulful topliner, one published","LA",
        {role:"producer",required:[["house","techno"]]},{role:"topliner",preferred:["soulful"]}],
    ];
    let changed=0, violations=0;
    for (const [label,location,...slots] of checks) {
      const plan=Matching.plan({slots,minPublished:slots.length>1?1:0});
      const run=useResearch=>Creative.rank({plan,location,useResearch},writers,writerMatchesSessionLocation,feedback,rooms,snapshot).lists;
      const lists=run(true), baseline=run(false);
      const room=Matching.propose(lists,plan,0,[],[],memory);
      const detail=node("details");
      const summary=node("summary","",label+" · "+location+" · "+lists.map(l=>l.length).join(" / ")+" eligible");
      if (slots.length>1) summary.textContent+=room?" · Room found":" · No complete room";
      if (room && !Matching.valid(room.members,plan)) violations++;
      detail.append(summary);
      if (room) detail.append(node("p","hint",room.members.map(e=>e.writer.name).join(" + ")));
      lists.forEach((list,i)=>{
        const ids=Matching.ids(list), base=Matching.ids(baseline[i]);
        if (!same(ids.slice(0,5),base.slice(0,5))) changed++;
        if (!same(ids.sort(),base.sort())) violations++;
        const leaders=list.slice(0,5);
        const ties=list.filter(e=>e.score===list[0].score).length;
        const preference=plan.slots[i].preferred[0];
        const hits=preference && leaders.filter(e=>!e.unconfirmed.includes(preference)).length;
        if (leaders.length && (ties>1 || preference)) {
          const note=[ties>1 && ties+" tied for first",preference && hits+"/"+leaders.length+" show "+preference].filter(Boolean).join(" · ");
          summary.textContent+=" · "+note;
        }
        for (const e of leaders) detail.append(node("p","hint",e.writer.name+" · "+e.reasons));
      });
      output.append(detail);
    }
    line("Saved research changed "+changed+" of "+checks.reduce((n,c)=>n+c.length-2,0)+
      " top-five lists · "+violations+" eligibility changes or invalid rooms");
  }
  function feedback(key,value,label) {
    if (!userId || !state) return;
    const items=votes().filter(v=>v.key!==key);
    if (value) items.unshift({key,value,label});
    try { localStorage.setItem(voteKey(),JSON.stringify(items)); }
    catch { sessionStatus.textContent="Feedback could not be saved on this device."; drawCandidates(); return; }
    const {session}=state;
    reportPanel.classList.add("hidden");
    // Preserve deliberate swaps and saved lineups. Refresh automatic suggestions.
    render(session,loadSongwriters());
    sessionStatus.textContent=(value?"Feedback saved for similar searches on this device.":"Feedback removed.")+
      (state.rooms.some(r=>r.chosen)?" Use Another room to replace a chosen lineup.":"");
  }

  function revise(current, draft, change) {
    if (state!==current) throw new Error("The search changed. Please try again.");
    const sessions=loadSessions();
    const next=draft ? {...draft,id:crypto.randomUUID(),createdAt:Date.now(),priorId:current.session.id,revision:change,
      requiredTags:[...new Set(draft.plan.slots.flatMap(s=>[...s.required.flat(),...s.preferred]))]} :
      sessions.find(s=>s.id===current.session.priorId);
    if (!next) {sessionStatus.textContent="Earlier search unavailable.";return;}
    const {lists}=rank(next,loadSongwriters());
    if (next.plan.slots.some((s,i)=>s.pin && !lists[i].some(e=>e.writer.id===s.pin))) {
      throw new Error("A pinned writer would be excluded. Unpin them or adjust the filters.");
    }
    if (next.plan.slots.length>1 && next.plan.slots.some(s=>s.pin) && !Matching.propose(lists,next.plan,0)) {
      throw new Error("Those pins cannot form an eligible room. Adjust the filters or unpin someone.");
    }
    if (draft) saveSessions([next,...sessions]);
    latestRenderedSessionId=next.id;
    reportPanel.classList.add("hidden");
    sessionStatus.textContent="";
    render(next,loadSongwriters());
  }

  function resolve(ids, lists) {
    return ids.map((id,i) => lists[i]?.find(entry => entry.writer.id === id));
  }

  function render(session, writers, record) {
    const previous = state?.session.id === session.id ? state : null;
    const {lists,all,focus} = rank(session,writers);
    const rooms = [];
    const plan = session.plan;
    const memory=Matching.memory(history());
    let notice = "";
    if (lists.length > 1) {
      const modes=Matching.labels.map((_,i)=>i);
      if (record) modes.sort((a,b)=>Number(b===record.mode)-Number(a===record.mode));
      for (const mode of modes) {
        const prior = previous?.rooms.find(room => room.mode === mode);
        const ids = record?.mode === mode ? record.ids : prior?.chosen && slotIds(prior);
        const members = ids && resolve(ids, lists);
        if (members?.every(Boolean) && Matching.valid(members,plan) &&
            !rooms.some(r => Matching.signature(r.members) === Matching.signature(members))) {
          rooms.push({mode,members,chosen:true});
        } else {
          if (record?.mode === mode) notice = "Saved writers no longer meet this brief. Showing current suggestions.";
          const room = Matching.propose(lists,plan,mode,rooms,[],memory);
          if (room) rooms.push(room);
        }
      }
    }
    rooms.sort((a,b)=>a.mode-b.mode);
    state = {session, lists, all, rooms, focus, notice, history:previous?.history || [],
      active:Math.max(0,rooms.findIndex(r => r.mode === (record?.mode ?? previous?.rooms[previous.active]?.mode))),
      slot:previous?.slot ?? Math.max(0,lists.findIndex(l => l.length)), availability:previous?.availability || new Map()};
    if (!previous) visiblePairingResultsCount = PAIRING_RESULTS_PAGE_SIZE;
    selectedPairingWriterIds = new Set([...selectedPairingWriterIds].filter(id => all.some(e => e.writer.id === id)));
    pairingResultsCard.classList.remove("hidden");
    sessionsList.classList.remove("loading");
    drawBoard();
    drawCandidates();
  }

  function briefSummary(session) {
    const {plan} = session;
    const schedule = session.schedule;
    const dates = schedule.mode === "range" ? schedule.startDate + " – " + schedule.endDate : schedule.specificDate;
    const time = schedule.requestedTimeWindow;
    const format = m => String(Math.floor(m/60)).padStart(2,"0") + ":" + String(m%60).padStart(2,"0");
    return [formatLocationLabel(session.location), dates, time && format(time.startMinute) + " – " + format(time.endMinute) + " local time",
      session.publishedOnly ? "Published only" : plan.minPublished && "At least " + plan.minPublished + " published",
      plan.rosters.length && plan.rosters.join(" or "), plan.excludedRosters.length && "Exclude " + plan.excludedRosters.join(", ")]
      .filter(Boolean).join(" · ");
  }

  function drawBoard() {
    const {session, rooms, active, lists, notice} = state;
    const board = byId("room-board");
    board.replaceChildren(node("h3","brief-heading",session.title), node("p","hint",briefSummary(session)));
    const details = node("details","brief-details");
    details.append(node("summary","","How the brief was read"));
    session.plan.slots.forEach(s => {
      details.append(node("p","", [Matching.slotLabel(s), s.preferred.length && "Prefer " + s.preferred.join(", "),
        s.references.length && "References — " + s.references.join(", "),
        s.sound?.length && "Suggested traits — "+s.sound.join(", ")].filter(Boolean).join(" · ")));
    });
    board.append(details);
    const current=state;
    CreativeUI.board(board,current,(draft,change)=>revise(current,draft,change),history,votes(),key=>feedback(key));
    Workshop.briefTools(board,current,(draft,change)=>revise(current,draft,change),analyze);
    if (notice) board.append(node("p","hint",notice));
    if (lists.length === 1) return;
    if (!rooms.length) {
      const missing = session.plan.slots.filter((_,i) => !lists[i].length).map(Matching.slotLabel);
      board.append(node("p","room-empty",missing.length ? "No match for " + missing.join(", ") +
        ". Other roles are shown below." : "No complete room meets the distinct writer and publishing requirements. Try widening the brief."));
      return;
    }
    const tabs = node("div","room-tabs");
    rooms.forEach((room,i) => {
      const tab = button(Matching.labels[room.mode], () => {
        state.active = i;
        reportPanel.classList.add("hidden");
        drawBoard();
      }, "ghost room-tab");
      tab.setAttribute("aria-pressed",String(active === i));
      tabs.append(tab);
    });
    const room = rooms[active];
    const cards = node("div","room-grid");
    room.members.forEach((entry,i) => {
      const {writer} = entry;
      const card = node("article","room-member");
      const title = node("div","room-role",Matching.roleLabel(session.plan.slots[i]));
      if (writer.published) title.append(node("span","","Published"));
      card.append(title, node("h4","",writer.name), node("p","hint",[formatLocationLabel(writer.location), writer.roster].filter(Boolean).join(" · ")),
        node("p","room-reasons",entry.reasons.split(" · ").slice(1).join(" · ") || "Matches the requested role."));
      const status = node("p","room-availability",availabilityText(writer));
      Workshop.proofs(card,entry);
      CreativeUI.candidate(card,entry,history);
      const options = Matching.swaps(room,i,lists,session.plan,rooms.filter(r => r !== room));
      const swap = node("select","swap-writer");
      swap.setAttribute("aria-label","Swap " + writer.name);
      swap.add(new Option(options.length ? "Swap writer…" : "No eligible swap",""));
      swap.disabled = !options.length;
      options.forEach(option => swap.add(new Option(option.writer.name + (option.writer.published ? " · Published" : ""),option.writer.id)));
      swap.addEventListener("change", () => {
        const next = options.find(e => e.writer.id === swap.value);
        if (!next) return;
        room.members[i] = next;
        room.chosen = true;
        reportPanel.classList.add("hidden");
        drawBoard();
      });
      card.append(status,swap,pinButton(entry,i));
      cards.append(card);
    });
    const explanation = node("div","room-explanation");
    explanation.append(node("strong","","Why this room"),node("p","",Matching.describe(room.members)));
    const strategies = ["Prioritizes creative fit and documented connections.", "Favors different rosters and complementary strengths.",
      "Favors eligible writers outside the other suggestions."];
    explanation.append(node("small","",strategies[room.mode]));
    const outcomes=history().filter(r=>["Held","Demo","Hold","Cut","Released"].includes(r.outcome) &&
      r.ids.filter(id=>slotIds(room).includes(id)).length>=2);
    if (outcomes.length) explanation.append(node("p","", "Past sessions · "+outcomes.slice(0,3).map(r=>r.names.join(" + ")+" ("+r.outcome+")").join(" · ")));
    const actions = node("div","room-actions");
    const exists = history().some(r => r.sessionId === session.id && same(r.ids,slotIds(room)));
    const save = button(exists ? "Saved" : "Save room", () => {
      const record = {id:crypto.randomUUID(),sessionId:session.id,session,mode:room.mode,ids:slotIds(room),names:room.members.map(e=>e.writer.name)};
      localStorage.setItem(key(),JSON.stringify([record,...saved()]));
      room.chosen=true;
      renderSaved();
      byId("saved-rooms").open=true;
      drawBoard();
    },"mini-btn");
    save.disabled = exists;
    const alternative = button("Another room", () => {
      const other = rooms.filter(r => r !== room);
      state.history.push(Matching.signature(room.members));
      const next = Matching.propose(lists,session.plan,room.mode,other,state.history,Matching.memory(history()));
      if (!next) {
        state.history = [];
        state.notice = "No more unique rooms for these filters. Select again to cycle through earlier options.";
      } else {
        rooms[active] = {...next,chosen:true};
        state.notice = "";
        reportPanel.classList.add("hidden");
      }
      drawBoard();
    });
    actions.append(save, alternative,
      button("Room report", () => {
        showPairingReport(report(session,room.members,true));
        reportPanel.scrollIntoView({block:"nearest"});
      }));
    board.append(tabs, cards, explanation, actions,Workshop.schedulePanel(room.members,session,"Find shared availability"));
  }

  function pinButton(entry,i) {
    const current=state;
    const btn=button(entry.pinned?"Unpin":"Pin",()=>{
      const plan=Matching.plan(current.session.plan);
      plan.slots[i].pin=entry.pinned?"":entry.writer.id;
      try {revise(current,{...current.session,plan},(entry.pinned?"Unpinned ":"Pinned ")+entry.writer.name);}
      catch (e) {sessionStatus.textContent=e.message;}
    },"ghost mini-btn pin-writer");
    btn.setAttribute("aria-pressed",String(entry.pinned));
    btn.setAttribute("aria-label",btn.textContent+" "+entry.writer.name);
    return btn;
  }

  function availabilityText(writer) {
    const result = state.availability.get(writer.id);
    if (result) return result.summary;
    if (writer.published && writer.calendarId) return "Calendar not checked";
    return "Confirm with " + (writer.roster || writer.name);
  }

  async function checkAvailability(entries) {
    const current = state;
    const checks = entries.filter(({writer:w}) => w.published && w.calendarId);
    const studioIds = loadGoogleSettings().studioCalendarIds || [];
    for (const {writer} of checks) {
      current.availability.set(writer.id,{status:"checking",summary:"Checking calendar…"});
    }
    drawBoard();
    drawCandidates();
    await Promise.all(checks.map(async ({writer}) => {
      let result;
      try {
        result = await getAvailabilityForWriter(writer,current.session.schedule,studioIds);
      } catch {
        result = {status:"error"};
      }
      if (!["available","busy"].includes(result.status)) result = {status:"error",summary:"Calendar unavailable. Confirm with writer."};
      current.availability.set(writer.id,result);
    }));
    if (state !== current) return;
    current.notice = checks.length
      ? "Individual calendar checks only. Confirm a shared time with the room."
      : "No linked published calendars for this selection. Confirm availability directly.";
    drawBoard();
    drawCandidates();
  }

  function drawCandidates() {
    const {session, lists, all, slot} = state;
    const list = lists[slot];
    sessionsList.replaceChildren();
    const filters = node("div","candidate-filter-bar");
    lists.forEach((entries,i) => {
      const title = Matching.roleLabel(session.plan.slots[i]);
      const label = (lists.length > 1 ? (i+1) + " · " : "") + title + " (" + entries.length + ")";
      const tab = button(label, () => {
        state.slot = i;
        visiblePairingResultsCount = PAIRING_RESULTS_PAGE_SIZE;
        drawBoard();
        drawCandidates();
      },"ghost candidate-filter-btn" + (slot === i ? " active" : ""));
      tab.setAttribute("aria-pressed",String(slot === i));
      filters.append(tab);
    });
    const candidates = list.slice(0,visiblePairingResultsCount);
    latestRenderedCandidates = candidates;
    const hasCalendar = candidates.some(e => e.writer.published && e.writer.calendarId);
    if (hasCalendar) filters.append(button("Check visible calendars", () => checkAvailability(candidates)));
    sessionsList.append(filters);
    const task = session.plan.slots[slot];
    const unsupported=task.preferred.filter(term=>list.length && list.every(e=>e.unconfirmed.includes(term)));
    if (unsupported.length) sessionsList.append(node("p","hint",
      "No eligible profile shows evidence for "+unsupported.join(", ")+". Confirm this with the writer before booking."));
    if (task.role === "rapper" && !task.performerOnly) {
      sessionsList.append(node("p","hint","Includes rap performers and writers with hip-hop experience who sing or topline. Check the notes for vocal delivery. Use Edit filters to require rap performance."));
    }
    const section = node("div","candidate-list");
    if (!candidates.length) section.append(node("p","hint","No eligible writers for " + Matching.slotLabel(session.plan.slots[slot]) + ". Try widening the brief."));
    candidates.forEach((entry,index) => {
      const availability = state.availability.get(entry.writer.id) || {status:"unavailable-access",summary:availabilityText(entry.writer)};
      const card=buildCandidateNode(entry,index,new Map([[entry.writer.id,availability]]));
      const item=card.querySelector(".candidate-item");
      const gaps=entry.unconfirmed.filter(term=>!unsupported.includes(term));
      if (gaps.length) item.append(node("p","hint","Unconfirmed — "+gaps.join(", ")));
      item.querySelector(".candidate-top").append(pinButton(entry,slot));
      Workshop.proofs(item,entry);
      CreativeUI.candidate(item,entry,history,(e,value)=>feedback(e.feedbackKey,value,
        [e.writer.name,session.focus?.label,e.role,Creative.directions[session.direction]?.label||"Brief", session.plan.slots[slot].preferred.join(", ")].filter(Boolean).join(" · ")));
      if (lists.length===1 && entry.writer.published && entry.writer.calendarId) item.append(Workshop.schedulePanel([entry],session,"Find openings"));
      section.append(card);
    });
    sessionsList.append(section);
    generateReportButton.disabled = !all.length;
    updateReportLabel();
    seeMorePairingResultsButton.classList.toggle("hidden",candidates.length === list.length);
  }

  function updateReportLabel() {
    if (!state || state.session.id !== latestRenderedSessionId) return;
    generateReportButton.textContent = selectedPairingWriterIds.size ? "Report selected (" + selectedPairingWriterIds.size + ")" : "Report all matches (" + state.all.length + ")";
  }

  function report(session, entries, isRoom = false) {
    return [session.title,briefSummary(session),isRoom && Matching.describe(entries),
      ...entries.map((e,i) => [(i+1) + ". " + e.writer.name + " — " + Matching.roleLabel(e),
        [e.writer.location,e.writer.roster].filter(Boolean).join(" · "),e.reasons,availabilityText(e.writer),e.writer.bio].join("\n"))
    ].filter(Boolean).join("\n\n");
  }

  return { init, rank, setUser, analyze, attachProfile, setReviewList, updateReportLabel, render, report, syncProfiles,gaps };
})();
