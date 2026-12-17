// Pure matching logic shared by the browser and the structured-output API.
const Matching = (() => {
  const roles = ["producer", "topliner", "artist", "co-writer", "singer", "rapper", "spoken-word", "multi-instrumentalist"];
  const equivalents = {
    topliner: ["topliner", "singer", "rapper", "spoken-word"],
    singer: ["singer", "topliner"],
    "co-writer": ["co-writer", "topliner", "singer", "writer", "songwriter"],
  };
  const unique = values => [...new Set(values.filter(Boolean))];
  const clean = value => String(value || "").trim();
  const norm = value => clean(value).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[’']/g, "").replace(/[^a-z0-9\p{L}]+/gu, " ").trim()
    .replace(/\br (?:and )?b\b/g, "rnb").replace(/\bk pop\b/g, "kpop")
    .replace(/\bhip hop\b/g, "hiphop").replace(/\bedm\b/g, "electronic")
    .replace(/\b(?:vocalist|vocalists)\b/g, "singer");
  const has = (text, phrase) => phrase && (" " + text + " ").includes(" " + phrase + " ");
  const list = values => unique((Array.isArray(values) ? values : [])
    .filter(value => typeof value === "string").map(value => value.trim().toLowerCase().slice(0, 90)));
  const groups = items => (Array.isArray(items) ? items : []).map(item => list(item.anyOf || item)).filter(g => g.length);

  function plan(parsed) {
    const slots = (parsed.slots || []).filter(s => roles.includes(s.role)).map(s => ({
      role: s.role, required: groups(s.required), credits: groups(s.credits),
      preferred: list(s.preferred), references: list(s.references), exclude: list(s.exclude),
      published: s.published === true,
      preferBeyondDance: s.preferBeyondDance === true,
    }));
    const minPublished = Math.max(parsed.publishedScope === "include" ? 1 : 0, Number(parsed.minPublished) || 0);
    if (slots.length === 1 && minPublished) slots[0].published = true;
    return { slots, rosters: list(parsed.rosters), excludedRosters: list(parsed.excludedRosters), minPublished };
  }

  // Publishership is a condition on the room. References and earlier collaborators
  // are not extra people being requested for this session.
  function explicitRoles(prompt) {
    const request = prompt
      .replace(/\b(?:our|published|in house) writers?\b/g,"")
      .replace(/\bmulti instrumentalist (producers?)\b/g,"$1")
      .replace(/\b(?:producer|artist) references?\b/g,"");
    const cues = {
      producer: /\b(?:producers?|beat ?makers?|production)\b/,
      topliner: /\b(?:top ?liners?|top ?lines?|toplining|melody writers?)\b/,
      artist: /\bartists?\b/,
      "co-writer": /\b(?:writers?|songwriters?|lyricists?|co ?writers?)\b/,
      singer: /\b(?:singers?|vocals?)\b/,
      rapper: /\brappers?\b/,
      "spoken-word": /\bspoken word\b/,
      "multi-instrumentalist": /\bmulti instrumentalists?\b/,
    };
    return roles.filter(role => cues[role].test(request));
  }

  // Enforce literal constraints after parsing. A style analogy may add preferences,
  // but cannot invent a genre requirement, past collaboration or extra seat.
  function ground(text, parsed) {
    const prompt = norm(text);
    const result = plan(parsed);
    const literal = value => has(prompt, norm(value));
    const multiProducer = /\bmulti instrumentalist producers?\b|\bproducers? (?:who (?:is|are) (?:a )?)?multi instrumentalists?\b/.test(prompt);
    if (multiProducer) {
      for (const slot of result.slots) if (slot.role === "multi-instrumentalist") slot.role = "producer";
    }
    const requested = explicitRoles(prompt);
    // A vocalist search should include singers and topliners, not every rapper.
    if (requested.length === 1 && requested[0] === "singer" && /\bvocalists?\b/i.test(text)) {
      for (const slot of result.slots) if (slot.role === "topliner") slot.role = "singer";
    }
    if (requested.length === 1 && !/\b(?:full room|build a room|pair (?:me |them )?with|another person|someone (?:to|who)|plus someone|also need)\b/.test(prompt)) {
      const matching = result.slots.filter(s => s.role === requested[0]);
      if (matching.length) result.slots = matching;
    }
    const genericPublished = /\b(?:our|published|in house) writers?\b/.test(prompt);
    const count = new Map();
    const multiple = {two:2, three:3, four:4, five:5, six:6};
    result.slots = result.slots.filter(s => {
      const role = norm(s.role);
      const mentions = [...prompt.matchAll(new RegExp("\\b(?:(two|three|four|five|six|[2-6]) (?:\\w+ ){0,3}?)?" + role + "s?\\b","g"))];
      const limit = mentions.reduce((n,m) => n + (multiple[m[1]] || Number(m[1]) || 1), 0) || 1;
      count.set(role,(count.get(role) || 0) + 1);
      return count.get(role) <= limit;
    });
    if (genericPublished && parsed.publishedScope !== "only") {
      result.minPublished = Math.max(1,result.minPublished);
    }
    const genres = "deep house|tech house|latin house|progressive house|drum and bass|dance pop|hiphop|kpop|rnb|house|techno|pop|country|trap|rap|electronic|indie|trance|afrobeat|dance";
    const negative = [...prompt.matchAll(new RegExp("\\b(?:no|without|avoid|exclude|nothing too|not too) (" + genres + "|commercial)\\b","g"))].map(m=>m[1]);
    const crossover = /\bnon ?dance\b/.test(prompt) && !negative.includes("dance") &&
      !/\b(?:never|zero|no|without|exclude)\b.{0,25}\bdance (?:credits?|experience|background|releases?|history)\b/.test(prompt);
    const focusRoles = new Set();
    if (crossover) {
      for (const m of prompt.matchAll(/\bnon ?dance\b(?: [a-z]+){0,2}? (singers?|vocals?|top ?liners?|producers?|artists?|co writers?|songwriters?|writers?|rappers?)\b/g)) {
        explicitRoles(m[1]).forEach(r=>focusRoles.add(r));
      }
    }
    const reference = text.match(/\b(?:between|somewhere between)\s+([^,.\n]+?)\s+and\s+([^,.\n]+)(?=[,.\n]|$)/i);
    const worked = text.match(/\b(?:worked with|collaborated with|produced for|written for|written with)\s+(.+?)(?=[,;.!?]?\s+(?:in|for|on|next|this|but|no|without|who|with)\s|[,;.!?]?$)/i);
    for (const slot of result.slots) {
      const role = norm(slot.role);
      if (genericPublished && result.slots.length > 1 && !literal("published " + role) && !literal("our " + role)) {
        slot.published = false;
      }
      const negated = term => ["no ", "not ", "without ", "avoid ", "exclude ", "nothing too "].some(prefix => literal(prefix + term));
      const focus = result.slots.length === 1 || !focusRoles.size || focusRoles.has(slot.role) ||
        (slot.role === "topliner" && focusRoles.has("singer") && !requested.includes("topliner"));
      slot.preferBeyondDance = crossover && focus;
      const terms = unique([...slot.required.flat(), ...slot.preferred, ...slot.exclude]);
      slot.exclude = unique([...slot.exclude.filter(literal).map(t=>t.replace(/^too /,"")), ...terms.filter(negated), ...negative]);
      const allowed = term => literal(term) && !slot.exclude.includes(term);
      slot.required = slot.required.map(g => g.filter(allowed)).filter(g => g.length);
      slot.credits = slot.credits.map(g => g.filter(literal)).filter(g => g.length);
      slot.references = slot.references.filter(literal);
      if (reference && !slot.references.length && !/\b(?:producer|topliner|writer|singer)s?\b/i.test(reference[0])) {
        slot.references = list(reference.slice(1));
      }
      if (result.slots.length === 1 && worked && !slot.credits.length) {
        slot.credits = worked[1].split(/\s+and\s+/i).map(part => list(part.split(/\s+or\s+/i)));
      }
      const genreRole = new RegExp("\\b(" + genres + ")(?: or (" + genres + "))? " + role + "s?\\b").exec(prompt);
      const afterRole = result.slots.length === 1 && new RegExp("\\b" + role + "s? for (" + genres + ")(?: or (" + genres + "))?\\b").exec(prompt);
      const genre = genreRole || afterRole;
      if (genre && !/\b(?:prefer|preferably|ideally)\b/.test(prompt)) {
        const required = genre.slice(1).filter(t => t && allowed(t));
        if (required.length) {
          slot.required = slot.required.filter(g => !g.some(t => required.includes(norm(t))));
          slot.required.push(required);
        }
      }
      if (crossover) {
        // "non dance" can be parsed as a positive genre, a ban, or both.
        // Clean up after adjacent genre/role inference, keeping other roles scoped.
        const isDance = t => /^(?:non ?)?dance(?: music)?$/.test(norm(t));
        slot.exclude = slot.exclude.filter(t => !isDance(t));
        if (slot.preferBeyondDance) {
          slot.required = slot.required.map(g => g.filter(t => !isDance(t))).filter(g => g.length);
          slot.preferred = slot.preferred.filter(t => !isDance(t) && literal(t));
          slot.references = slot.references.filter(t => !isDance(t));
        }
      }
      slot.preferred = slot.preferred.filter(t => !slot.exclude.includes(t) && !slot.required.flat().includes(t));
      if (slot.role === "producer" && literal("multi instrumentalist") && !negated("multi instrumentalist") &&
          !slot.required.flat().some(t => norm(t) === "multi instrumentalist") && !result.slots.some(s=>s.role === "multi-instrumentalist")) {
        slot.required.push(["multi-instrumentalist"]);
      }
      for (const key of ["required","credits"]) {
        const merged = [];
        for (const g of slot[key]) {
          const prev = merged.at(-1);
          if (prev && literal(prev.at(-1) + " or " + g[0])) prev.push(...g);
          else merged.push(g);
        }
        slot[key] = merged;
      }
    }
    return result;
  }

  // Parse labeled credit lists independently of ordinary comments and private notes.
  function profile(writer) {
    const bio = clean(writer.bio);
    const credits = [], collaborators = [];
    const extract = (value, pattern, target) => {
      for (const match of clean(value).matchAll(pattern)) {
        target.push(...match[1].split(/[•;\n]/).map(clean).filter(Boolean));
      }
    };
    for (const value of [bio, writer.notes]) {
      extract(value, /\b(?:selected credits|additional credits|notable works|cuts|credits)(?:\s*[:—–-]\s*|\s+include\s+)([^;\n]+)/gi, credits);
      extract(value, /\b(?:recent collab(?:orator)?s?|collaborators|worked with|collaborated with|written (?:with|for)|produced for)(?:\s*[:—–-]\s*|\s+include\s+|\s+)(.+?)(?=(?<!\bdr|\bmr|\bms|\bdj|\bfeat|\b[a-z])\.(?:\s+|\s*$)|[•;\n]|$)/gi, collaborators);
    }
    const people = unique(collaborators.flatMap(line => line.split(/,|\s+and\s+/i)).map(clean));
    const tags = unique([...(writer.tags || []), ...(writer.roles || [])].map(norm));
    const context = norm(bio.split(/(?:selected credits|recent collaborators|credits\s*:|cuts\s*:)/i)[0]);
    const evidence = [...unique(credits).map(text => ({ kind: "Credit", text, key: norm(text) })),
      ...people.map(text => ({ kind: "Collaborator", text, key: norm(text) }))];
    const inferred = aiItems(writer).filter(item => item.kind !== "role").map(item => norm(item.value));
    return { writer, tags, inferred, context, evidence, people: people.map(norm), name: norm(writer.name), roster: norm(writer.roster) };
  }

  function creativeText(writer) {
    const bio = clean(writer.bio).replace(/^bio pending update\.?$/i, "");
    // Only explicitly labeled work lists can leave the notes field.
    const extras = clean(writer.notes).split(/[;\n]/).map(clean)
      .filter(line => /^(?:(?:selected |additional )?credits|notable works|cuts|(?:recent )?collaborators?)\s*(?:[:—–-]|include\b)/i.test(line))
      .map(line => line.split(/\.\s+|\s+(?:contact|notes?|manager|private|phone|email)\s*:/i)[0])
      .filter(line => !bio.includes(line));
    const text = [bio, ...extras].filter(Boolean).join("\n")
      .replace(/(?:https?:\/\/|webcal:\/\/|www\.)\S+|\S+@\S+|(?:\+?\d[\s().-]*){8,}/gi, "[removed]").slice(0, 5000);
    return /\p{L}/u.test(text.replaceAll("[removed]", "")) ? text : "";
  }

  // Versioned change detector for the exact input. Never used for authentication.
  function sourceKey(text) {
    let a = 2166136261, b = 5381;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b, 33) ^ text.charCodeAt(i);
    }
    return text && ["v1", text.length, a >>> 0, b >>> 0].join("-");
  }

  function isCurrent(writer, key = sourceKey(creativeText(writer))) {
    return Boolean(key && writer.aiProfile?.source === key && Array.isArray(writer.aiProfile.items));
  }

  function aiItems(writer) {
    return writer.aiProfile && isCurrent(writer) ? suggestions(writer, writer.aiProfile.items) : [];
  }

  function suggestions(writer, items) {
    const source = creativeText(writer);
    const seen = new Set([...(writer.tags || []), ...(writer.roles || [])].map(norm));
    // A quote proves the words exist, not that a song title is a writing skill.
    // Apply these checks when reading saved results as well as on generation.
    const titles = new Set([...source.matchAll(/["“]([^"”\n]+)["”]/g)].map(m => norm(m[1].split(/\s*\(feat/i)[0])));
    return (Array.isArray(items) ? items : []).filter(item => {
      if (typeof item?.value !== "string" || typeof item.evidence !== "string" || item.evidence.length > 240) return false;
      const key = norm(item.value);
      if (!key || key.length > 55 || seen.has(key) || /[|,\n@"“”]/.test(item.value)) return false;
      if (titles.has(key) || /\b(?:feat|featuring|collaborat\w*|credits?|based|worked with|synergy|commercially viable)\b/.test(key)) return false;
      if (item.kind !== "role" && /^(?:writer|songwriter|artist|producer|creative|music|versatile|singer)$/.test(key)) return false;
      if (item.kind === "influence" && !/\b(?:influenc\w*|inspir\w*|draws? from)\b/i.test(item.evidence)) return false;
      if (item.kind !== "artist fit" && item.kind !== "role" && item.kind !== "influence" &&
          item.evidence.split(/\s+[-–—]\s+|[•\n]/).some((part,i,parts) => parts.length > 1 && norm(part) === key)) return false;
      if (item.kind === "role" && !roles.includes(item.value)) return false;
      if (!item.evidence || item.evidence.length < 3 || !source.includes(item.evidence)) return false;
      seen.add(key);
      return true;
    }).slice(0, 10);
  }

  const slotLabel = s => [s.published && "Published", s.role, s.preferBeyondDance && "Prefer other genres · Dance experience welcome", ...s.required.map(g => g.join(" or ")),
    ...s.credits.map(g => "worked with " + g.join(" or ")), ...s.exclude.map(t => "no " + t)].filter(Boolean).join(" · ");
  const exactCredit = (p, term) => p.evidence.find(e => {
    const key = norm(term);
    if (e.kind === "Collaborator") return e.key === key;
    const [performers, ...song] = e.text.split(/\s+[-—–]\s*|[-—–]\s+(?=["“])/);
    return has(norm(performers), key) || song.some(t => has(norm(t.match(/\bfeat\.?\s+([^)]+)/i)?.[1]), key));
  });
  function skill(p, term) {
    const key = norm(term);
    if (p.tags.includes(key)) return "tag";
    if (["male singer","female singer","rapper","spoken word","multi instrumentalist"].includes(key)) {
      return has(p.context, key) ? "bio" : "";
    }
    if (p.tags.some(tag => has(tag, key))) return "tag";
    return has(p.context, key) ? "bio" : "";
  }

  // Group synonyms so a single rap tag expanded into hip-hop can't earn two bonuses.
  const otherGenres = [
    ["R&B", "rnb", "rhythm and blues"], ["soul", "soul", "neo soul"], ["pop", "pop"],
    ["hip-hop", "hiphop", "rap", "drill"], ["K-pop", "kpop"], ["rock", "rock", "punk", "metal", "grunge"],
    ["country", "country", "americana"], ["folk", "folk"], ["indie", "indie", "alternative"],
    ["Latin", "reggaeton", "bachata", "salsa", "latin pop"], ["Afrobeats", "afrobeats", "afrobeat"],
    ["jazz", "jazz"], ["blues", "blues"], ["reggae", "reggae"], ["gospel", "gospel"],
    ["classical", "classical"], ["funk", "funk"], ["singer-songwriter", "singer songwriter"],
  ];
  function outsideDance(p) {
    const strip = text => text.replace(/\b(?:dance pop|electro pop|indie dance|pop house|rhythm and blues)\b/g,
      t => t === "rhythm and blues" ? "rnb" : " ");
    const context = strip(p.context);
    const tags = p.tags.map(strip);
    const inferred = aiItems(p.writer).filter(i => i.kind === "genre").map(i => strip(norm(i.value)));
    const hits = [];
    for (const [label,...terms] of otherGenres) {
      const matches = text => terms.some(term => has(text,term));
      // The older importer also creates a separate pop tag for dance-pop alone.
      if (label === "pop" && !matches(context) && (p.tags.includes("dance pop") || has(p.context,"dance pop"))) continue;
      if (matches(context)) hits.push({label,source:"bio",weight:1});
      else if (tags.some(matches)) hits.push({label,source:"tag",weight:0.8});
      else if (inferred.some(matches)) hits.push({label,source:"AI suggestion",weight:0.4});
    }
    return hits.sort((a,b)=>b.weight-a.weight).slice(0,3);
  }

  function rate(p, s) {
    const {writer} = p;
    const primary = (writer.roles || []).includes(s.role);
    const qualified = (equivalents[s.role] || [s.role]).some(role => (writer.roles || []).includes(role));
    const specialist = ["multi-instrumentalist", "rapper", "spoken-word"].includes(s.role) && p.tags.includes(norm(s.role));
    if ((!qualified && !specialist) || (s.published && !writer.published)) return null;
    if (s.exclude.some(t => skill(p, t) || p.name === norm(t))) return null;
    const reasons = [], covered = [];
    for (const or of s.required) {
      const found = or.find(term => skill(p, term));
      if (!found) return null;
      reasons.push(found + " (" + skill(p, found) + ")");
      covered.push(found);
    }
    for (const or of s.credits) {
      const proof = or.map(term => exactCredit(p, term)).find(Boolean);
      if (!proof) return null;
      reasons.push(proof.kind + " — " + proof.text);
      covered.push(proof.key);
    }
    let earned = 0;
    const possible = s.references.length * 2 + s.preferred.length + (s.preferBeyondDance ? 2 : 0);
    if (s.preferBeyondDance) {
      const hits = outsideDance(p);
      if (hits.length) {
        earned += 1.6 * hits[0].weight + 0.4 * (hits[1]?.weight || 0);
        reasons.push("Beyond dance — " + hits.map(h => h.label + " (" + h.source + ")").join(", "));
        covered.push(...hits.map(h=>h.label));
      } else reasons.push("Other genres unconfirmed");
    }
    for (const term of s.references) {
      const proof = exactCredit(p, term);
      if (proof) {
        earned += 2;
        reasons.push(proof.kind + " — " + proof.text);
      } else if (has(norm(writer.bio), norm(term)) || p.tags.includes(norm(term))) {
        earned += 1;
        reasons.push("Profile mentions " + term);
      } else if (p.inferred.includes(norm(term))) {
        earned += 0.5;
        reasons.push(term + " (AI stylistic fit)");
      } else continue;
      covered.push(term);
    }
    for (const term of s.preferred) {
      const match = skill(p, term);
      if (!match) {
        if (p.inferred.some(tag => has(tag, norm(term)))) {
          earned += 0.5;
          reasons.push(term + " (AI suggestion)");
          covered.push(term);
        }
        continue;
      }
      earned += match === "tag" ? 1 : 0.85;
      reasons.push(term + " (" + match + ")");
      covered.push(term);
    }
    const score = Math.round((primary ? 50 : 45) + (possible ? 50 * earned / possible : 50));
    const role = primary ? s.role : s.role + " via " + (specialist ? "specialty" : writer.roles.join(", "));
    return { writer, score, profile: p, role: s.role, covered, reasons: [role, ...unique(reasons),
      possible && !earned && !s.preferBeyondDance ? "No preference evidence" : ""].filter(Boolean).join(" · ") };
  }

  function rank(session, writers, locationMatches) {
    const {slots, rosters, excludedRosters} = session.plan;
    const pool = writers.filter(w => (!session.publishedOnly || w.published) && locationMatches(w, session.location))
      .map(profile).filter(p => {
        const matches = roster => has(p.roster, norm(roster));
        return (!rosters.length || rosters.some(matches)) && !excludedRosters.some(matches);
      });
    const lists = slots.map(s => pool.map(p => rate(p, s)).filter(Boolean)
      .sort((a,b) => b.score - a.score || (session.includePublished && Number(b.writer.published) - Number(a.writer.published)) ||
        a.writer.name.localeCompare(b.writer.name)));
    const all = [...new Map(lists.flat().sort((a,b) => a.score - b.score).map(e => [e.writer.id, e])).values()]
      .sort((a,b) => b.score - a.score);
    return { lists, all };
  }

  const ids = members => members.map(e => e.writer.id);
  const signature = members => ids(members).sort().join("|");
  const publishedCount = members => members.filter(e => e.writer.published).length;
  function valid(members, plan) {
    return members.length === plan.slots.length && new Set(ids(members)).size === members.length &&
      publishedCount(members) >= plan.minPublished && members.every((m,i) => m.role === plan.slots[i].role &&
        (!plan.slots[i].published || m.writer.published));
  }

  function connection(a, b) {
    for (const [first, second] of [[a,b],[b,a]]) {
      if (first.profile.people.includes(second.profile.name)) {
        return first.writer.name + " lists " + second.writer.name + " as a collaborator.";
      }
    }
    const shared = a.profile.people.find(person => b.profile.people.includes(person) && person.length > 3);
    const label = shared && a.profile.evidence.find(e => e.key === shared)?.text;
    return label ? a.writer.name + " and " + b.writer.name + " both list " + label + "." : "";
  }

  function describe(members) {
    const links = [];
    members.forEach((a,i) => members.slice(0,i).forEach(b => {
      const link = connection(a,b);
      if (link) links.push(link);
    }));
    const strengths = unique(members.flatMap(e => e.covered)).filter(t => t.length < 42);
    return links[0] || (strengths.length ? "Together they cover " + strengths.slice(0,5).join(", ") + "." :
      "Covers the requested roles. No shared collaborator found in the profiles.");
  }
  const labels = ["Best fit", "Wildcard", "Discovery"];

  // Keep separate beams by published count so an otherwise lower-ranked writer can satisfy a room minimum.
  function propose(lists, plan, mode, previous = [], skip = []) {
    if (lists.length < 2 || lists.some(l => !l.length)) return null;
    const used = new Set(previous.flatMap(r => ids(r.members)));
    const blocked = new Set([...previous.map(r => signature(r.members)), ...skip]);
    const order = lists.map((_,i) => i).sort((a,b) => lists[a].length - lists[b].length);
    let beam = [{ members: [], value: 0 }];
    for (const [step,i] of order.entries()) {
      const buckets = new Map();
      for (const group of beam) {
        const members = group.members.filter(Boolean);
        for (const e of lists[i]) {
          if (members.some(m => m.writer.id === e.writer.id)) continue;
          const next = group.members.slice();
          next[i] = e;
          const count = publishedCount(members) + Number(Boolean(e.writer.published));
          if (count + lists.length - step - 1 < plan.minPublished) continue;
          if (step === lists.length - 1 && blocked.has(signature(next))) continue;
          const reused = used.has(e.writer.id);
          const sameRoster = e.profile.roster && members.some(m => m.profile.roster === e.profile.roster);
          const direct = members.some(m => m.profile.people.includes(e.profile.name) || e.profile.people.includes(m.profile.name));
          const fresh = e.covered.filter(t => !members.some(m => m.covered.includes(t))).length;
          const bonus = mode === 1 ? (sameRoster ? 0 : 10) + fresh * 4 - (reused ? 10 : 0)
            : mode === 2 ? (reused ? -36 : 0) + (direct ? 0 : 5) : (direct ? 8 : 0) + fresh * 2;
          const key = Math.min(count,plan.minPublished);
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push({members:next, value:group.value + e.score + bonus});
        }
      }
      beam = [...buckets.values()].flatMap(items => items.sort((a,b) => b.value - a.value).slice(0,24));
    }
    const best = beam.find(g => valid(g.members, plan));
    return best ? {mode, members:best.members} : null;
  }

  function swaps(room, index, lists, plan, otherRooms) {
    return lists[index].filter(e => {
      if (room.members[index].writer.id === e.writer.id) return false;
      const next = room.members.slice();
      next[index] = e;
      return valid(next,plan) && !otherRooms.some(r => signature(r.members) === signature(next));
    });
  }
  return { roles, labels, norm, plan, ground, profile, creativeText, sourceKey, isCurrent, aiItems, suggestions, slotLabel, rank, valid, ids, signature, describe, propose, swaps };
})();
if (typeof module !== "undefined") module.exports = Matching;
