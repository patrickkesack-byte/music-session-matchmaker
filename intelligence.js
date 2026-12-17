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

  function init() {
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
    document.querySelectorAll(".brief-examples button").forEach(btn => {
      btn.addEventListener("click", () => {
        pairingPromptInput.value = btn.textContent;
        pairingPromptInput.focus();
      });
    });
  }

  function setUser(id) {
    if (id === userId) return;
    userId = id;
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
    if (!response.ok || !result) throw new Error(result?.error || "The AI service is unavailable. Try again shortly.");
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
    const stored = Matching.isCurrent(writer);
    const tags = Matching.aiItems(writer);
    if (tags.length) details.querySelector("summary").textContent = "Credits & AI suggestions · " + tags.map(s => s.value).join(" · ");
    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.ready) return;
      details.dataset.ready = "true";
      const panel = details.querySelector(".profile-review");
      const p = Matching.profile(writer);
      const examples = p.evidence.filter(e => e.kind === "Credit");
      if (examples.length) {
        const works = node("ul", "profile-credits");
        examples.forEach(e => works.append(node("li", "", e.text)));
        panel.append(works);
      }
      if (p.people.length) panel.append(node("p", "hint", "Collaborators · " + p.people.join(", ")));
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

  async function applyUpdates(writer, source, updates, removed) {
    if (!canUseSupabase() || inlineEditingWriterId || supabasePushTimeout || supabaseWriting) throw new Error("Finish editing and let the roster sync first.");
    const current = loadSongwriters().find(w => w.id === writer.id);
    if (!current || current.updatedAt !== writer.updatedAt || Matching.creativeText(current) !== source) throw new Error("Profile changed. Reopen it for a fresh review.");
    const next = { ...current, roles:normalizeRoles([...(current.roles || []), ...updates.filter(s => s.kind === "role").map(s => s.value)]),
      tags:normalizeTagsArray([...current.tags, ...updates.filter(s => s.kind !== "role").map(s => s.value)]),
      updatedAt:Math.max(Date.now(), current.updatedAt + 1) };
    if (removed.length) next.aiProfile = {...current.aiProfile, items:current.aiProfile.items.filter(s => !removed.includes(s.value))};
    // Approvals update just this row, only when the reviewed version still exists.
    const {data,error} = await supabaseClient.from("songwriters").update({data:next, updated_at:next.updatedAt})
      .eq("owner_id", SHARED_OWNER_ID).eq("id",writer.id).eq("updated_at",current.updatedAt).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("Profile changed. Wait for sync and reopen it.");
    saveSongwriters(loadSongwriters().map(w => w.id === next.id ? next : w), {skipRemote:true,skipSupabase:true});
  }

  function renderSaved() {
    const list = byId("saved-rooms-list");
    const rooms = userId ? saved() : [];
    byId("saved-rooms").classList.toggle("hidden", !rooms.length);
    list.replaceChildren();
    rooms.forEach(record => {
      const row = node("div", "saved-room");
      row.append(button(record.names.join(" + "), () => {
        const session = loadSessions().find(s => s.id === record.sessionId);
        if (!session) {
          sessionStatus.textContent = "The original search is no longer on this device.";
          return;
        }
        state = null;
        latestRenderedSessionId = session.id;
        showLatestPairingResults = true;
        pairingPromptInput.value = session.promptText;
        sessionStatus.textContent = "";
        selectedPairingWriterIds.clear();
        reportPanel.classList.add("hidden");
        byId("saved-rooms").open = false;
        render(session,loadSongwriters(),record);
      }),button("Remove", () => {
        localStorage.setItem(key(),JSON.stringify(saved().filter(r => r.id !== record.id)));
        renderSaved();
        if (state) drawBoard();
      }));
      list.append(row);
    });
  }

  function resolve(ids, lists) {
    return ids.map((id,i) => lists[i]?.find(entry => entry.writer.id === id));
  }

  function render(session, writers, record) {
    const previous = state?.session.id === session.id ? state : null;
    const {lists,all} = Matching.rank(session, writers, writerMatchesSessionLocation);
    const rooms = [];
    const plan = session.plan;
    let notice = "";
    if (lists.length > 1) {
      for (let mode = 0; mode < Matching.labels.length; mode++) {
        const prior = previous?.rooms.find(room => room.mode === mode);
        const ids = record?.mode === mode ? record.ids : prior && slotIds(prior);
        const members = ids && resolve(ids, lists);
        if (members?.every(Boolean) && Matching.valid(members,plan) &&
            !rooms.some(r => Matching.signature(r.members) === Matching.signature(members))) {
          rooms.push({mode,members});
        } else {
          if (record?.mode === mode) notice = "Saved writers no longer meet this brief. Showing current suggestions.";
          const room = Matching.propose(lists,plan,mode,rooms);
          if (room) rooms.push(room);
        }
      }
    }
    state = {session, lists, all, rooms, notice, history:previous?.history || [],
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
        s.references.length && "References — " + s.references.join(", ")].filter(Boolean).join(" · ")));
    });
    board.append(details);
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
      const title = node("div","room-role",entry.role);
      if (writer.published) title.append(node("span","","Published"));
      card.append(title, node("h4","",writer.name), node("p","hint",[formatLocationLabel(writer.location), writer.roster].filter(Boolean).join(" · ")),
        node("p","room-reasons",entry.reasons.split(" · ").slice(1).join(" · ") || "Matches the requested role."));
      const status = node("p","room-availability",availabilityText(writer));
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
        reportPanel.classList.add("hidden");
        drawBoard();
      });
      card.append(status,swap);
      cards.append(card);
    });
    const explanation = node("div","room-explanation");
    explanation.append(node("strong","","Why this room"),node("p","",Matching.describe(room.members)));
    const strategies = ["Prioritizes creative fit and documented connections.", "Favors different rosters and complementary strengths.",
      "Favors eligible writers outside the other suggestions."];
    explanation.append(node("small","",strategies[room.mode]));
    const actions = node("div","room-actions");
    const exists = saved().some(r => r.sessionId === session.id && same(r.ids,slotIds(room)));
    const save = button(exists ? "Saved" : "Save room", () => {
      const record = {id:crypto.randomUUID(),sessionId:session.id,mode:room.mode,ids:slotIds(room),names:room.members.map(e=>e.writer.name)};
      localStorage.setItem(key(),JSON.stringify([record,...saved()]));
      renderSaved();
      drawBoard();
    },"mini-btn");
    save.disabled = exists;
    const alternative = button("Another room", () => {
      const other = rooms.filter(r => r !== room);
      state.history.push(Matching.signature(room.members));
      const next = Matching.propose(lists,session.plan,room.mode,other,state.history);
      if (!next) {
        state.history = [];
        state.notice = "No more unique rooms for these filters. Select again to cycle through earlier options.";
      } else {
        rooms[active] = next;
        state.notice = "";
        reportPanel.classList.add("hidden");
      }
      drawBoard();
    });
    actions.append(save, alternative, button("Check availability", () => checkAvailability(room.members)),
      button("Room report", () => {
        showPairingReport(report(session,room.members,true));
        reportPanel.scrollIntoView({block:"nearest"});
      }));
    board.append(tabs, cards, explanation, actions);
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
      const title = session.plan.slots[i].role;
      const label = (lists.length > 1 ? (i+1) + " · " : "") + title + " (" + entries.length + ")";
      const tab = button(label, () => {
        state.slot = i;
        visiblePairingResultsCount = PAIRING_RESULTS_PAGE_SIZE;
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
    const section = node("div","candidate-list");
    if (!candidates.length) section.append(node("p","hint","No eligible writers for " + Matching.slotLabel(session.plan.slots[slot]) + ". Try widening the brief."));
    candidates.forEach((entry,index) => {
      const availability = state.availability.get(entry.writer.id) || {status:"unavailable-access",summary:availabilityText(entry.writer)};
      section.append(buildCandidateNode(entry,index,new Map([[entry.writer.id,availability]])));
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
      ...entries.map((e,i) => [(i+1) + ". " + e.writer.name + " — " + e.role,
        [e.writer.location,e.writer.roster].filter(Boolean).join(" · "),e.reasons,availabilityText(e.writer),e.writer.bio].join("\n"))
    ].filter(Boolean).join("\n\n");
  }

  return { init, setUser, analyze, attachProfile, setReviewList, updateReportLabel, render, report,
    syncProfiles:rows => enrichment?.update(rows) };
})();
