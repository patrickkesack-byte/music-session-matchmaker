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
      less:list(s.less), freshWith:list(s.freshWith), pin:clean(s.pin), sound:list(s.sound),
      published: s.published === true,
      preferBeyondDance: s.preferBeyondDance === true,
      performerOnly: s.role === "rapper" && s.performerOnly === true,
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
    if (!/\b(?:published|publishing|our|signed|in house|roster|staff)\b/.test(prompt)) {
      result.minPublished=0;
      result.publishedScope="all";
      for (const slot of result.slots) slot.published=false;
    }
    const literal = value => has(prompt, norm(value));
    const multiProducer = /\bmulti instrumentalist producers?\b|\bproducers? (?:who (?:is|are) (?:a )?)?multi instrumentalists?\b/.test(prompt);
    if (multiProducer) {
      for (const slot of result.slots) if (slot.role === "multi-instrumentalist") slot.role = "producer";
    }
    let requested = explicitRoles(prompt);
    // Normalize alternate parses of a single vocal brief before counting people.
    // A producer for a rapper, or a rapper AND a singer, is a different brief.
    const rapVoice = /\b(?:rap|hiphop)(?: music)? (?:and |with )?(?:does |can do )?(?:vocals?|singers?)\b|\b(?:vocals?|singers?) (?:for|in|who (?:does|do|works? in)) (?:rap|hiphop)\b/.test(prompt);
    const oneRapRole = requested.length === 1 && (requested[0] === "rapper" || (rapVoice && requested[0] === "singer"))
      && !/\b(?:or|prefer|preferably|ideally|like|similar to|references?|worked with|produced for) (?:a |an )?(?:rappers?|rap|hiphop)\b/.test(prompt)
      && !/\b(?:rap|hiphop) or\b/.test(prompt);
    if (oneRapRole && !/\b(?:no|avoid|without|exclude|not|non) (?:a )?(?:rappers?|rap|hiphop)\b/.test(prompt)) {
      const candidates = result.slots.filter(s=>s.role === "rapper");
      if (candidates.length) result.slots = candidates;
      else if (result.slots.length) {
        const slot = result.slots.find(s=>["singer","topliner"].includes(s.role)) || result.slots[0];
        slot.role = "rapper";
        result.slots = [slot];
      }
      requested = ["rapper"];
    }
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
      const mentions = [...prompt.matchAll(new RegExp("\\b(?:(two|three|four|five|six|[2-6]) (?!weeks?\\b|months?\\b|days?\\b|hours?\\b)(?:\\w+ ){0,3}?)?" + role + "s?\\b","g"))];
      const limit = mentions.reduce((n,m) => n + (multiple[m[1]] || Number(m[1]) || 1), 0) || 1;
      count.set(role,(count.get(role) || 0) + 1);
      return count.get(role) <= limit;
    });
    if (genericPublished && parsed.publishedScope !== "only") {
      result.minPublished = Math.max(1,result.minPublished);
    }
    const genres = "deep house|tech house|latin house|progressive house|drum and bass|dance pop|hiphop|kpop|rnb|house|techno|pop|country|trap|rap|electronic|indie|trance|afrobeat|dance";
    const negative = [...prompt.matchAll(new RegExp("\\b(?:no|without|avoid|exclude|nothing too|not too) (" + genres + "|commercial)\\b","g"))].map(m=>m[1]);
    const crossover = /\b(?:non ?dance|outside (?:of )?dance|beyond dance)\b/.test(prompt) && !negative.includes("dance") &&
      !/\b(?:never|zero|no|without|exclude)\b.{0,25}\bdance (?:credits?|experience|background|releases?|history)\b/.test(prompt);
    const focusRoles = new Set();
    if (crossover) {
      for (const m of prompt.matchAll(/\bnon ?dance\b(?: [a-z]+){0,2}? (singers?|vocals?|top ?liners?|producers?|artists?|co writers?|songwriters?|writers?|rappers?)\b/g)) {
        explicitRoles(m[1]).forEach(r=>focusRoles.add(r));
      }
    }
    const reference = text.match(/\b(?:between|somewhere between)\s+([^,.\n]+?)\s+and\s+([^,.\n]+)(?=[,.\n]|$)/i);
    const like = text.match(/\b(?:like|similar to|in the vein of|inspired by)\s+([^,;!?\n]+?)(?=\s+(?:in|but|for|with|who)\s|[,;!?\n]|$)/i);
    const avoidPrior = /\b(?:never|not|hasnt|havent|hadnt|no prior|without prior|yet to)\b.{0,22}\b(?:work|worked|written|collaborat\w*)\b/.test(prompt);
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
      if (like && !slot.references.length && result.slots.length===1 && !/^(?:a |an |to )/i.test(like[1])) {
        slot.references=list([like[1].replace(/\.$/,"")]);
      }
      if (reference && !slot.references.length && !/\b(?:producer|topliner|writer|singer)s?\b/i.test(reference[0])) {
        slot.references = list(reference.slice(1));
      }
      slot.freshWith = avoidPrior || /\b(?:new to|fresh (?:pairings?|collaborators?)|no prior|first time)\b/.test(prompt) ? slot.freshWith.filter(literal) : [];
      if (avoidPrior) {
        if (worked && !slot.freshWith.length && !/^(?:them|him|her|each other)\b/i.test(worked[1])) slot.freshWith = [worked[1].replace(/ before$/i,"")];
        slot.credits = slot.credits.filter(g=>!g.some(t=>slot.freshWith.some(n=>norm(n)===norm(t)) || /^(?:them|him|her|each other)\b/i.test(t)));
      }
      if (result.slots.length === 1 && !avoidPrior && worked && !slot.credits.length) {
        slot.credits = worked[1].split(/\s+and\s+/i).map(part => list(part.split(/\s+or\s+/i)));
      }
      const rolePattern = slot.role==="co-writer" ? "(?:co ?writer|writer|songwriter|lyricist)" : role;
      const genreRole = new RegExp("\\b(" + genres + ")(?: or (" + genres + "))? " + rolePattern + "s?\\b").exec(prompt);
      const afterRole = result.slots.length === 1 && new RegExp("\\b" + rolePattern + "s? for (" + genres + ")(?: or (" + genres + "))?\\b").exec(prompt);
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
      slot.less = slot.less.filter(t=>literal(t) && (literal("less "+t) || literal("less of "+t) || literal("not too "+t) || literal("less emphasis on "+t)));
      if (result.slots.length===1) {
        for (const [,direction,term] of prompt.matchAll(/\b(more|less) (?:of )?(alt rnb|alternative pop|rnb|intimate|soulful|dark|commercial|minimal|sparse|pop|rock|indie|lyrical|hiphop|country)\b/g)) {
          const field=direction==="more"?"preferred":"less";
          if (!slot[field].some(t=>norm(t)===term)) slot[field].push(term);
        }
      }
      if (focus && crossover) {
        for (const term of ["alternative pop","alt pop","lyrical","storytelling","intimate","soulful","rnb","indie pop"]) {
          if (literal(term) && !negated(term) && !slot.less.map(norm).includes(term)) slot.preferred.push(term);
        }
      }
      slot.preferred=unique(slot.preferred);
      const artists=[...slot.credits.flat(),...slot.freshWith,...slot.references].map(norm);
      const softOnly=t=>artists.includes(norm(t)) || literal("more "+t) || slot.less.some(x=>norm(x)===norm(t));
      slot.required=slot.required.map(g=>g.filter(t=>!softOnly(t))).filter(g=>g.length);
      slot.exclude=slot.exclude.filter(t=>!softOnly(t) || negated(t));
      slot.sound = slot.references.length ? slot.sound.slice(0,5) : [];
      slot.preferred = slot.preferred.filter(t => !slot.exclude.includes(t) && !slot.required.flat().includes(t) && !slot.less.includes(t) && !slot.sound.includes(t));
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
      if (slot.role === "rapper") {
        slot.performerOnly = /\b(?:only rappers?|rappers? only|(?:must|can|actually|personally) (?:be able to |actually |personally )?rap|must be (?:a )?rapper)\b/.test(prompt);
        // The vocal task already covers these terms. Keep independent filters,
        // e.g. "female singer", specific subgenres, and past collaborations.
        const extra = t => !/^(?:rappers?|rap|hiphop|rap music|hiphop music|vocals?|singers?|(?:rap|hiphop) (?:vocals?|singers?))$/.test(norm(t));
        slot.required = slot.required.filter(g=>g.some(extra));
        slot.preferred = slot.preferred.filter(extra);
        slot.credits = slot.credits.map(g=>g.filter(t=>!/^((?:a |an )?rapper|rappers)$/.test(norm(t)))).filter(g=>g.length);
      }
    }
    return result;
  }

  // Parse only affirmative statements. Keep evidence local and distinguish
  // inferred relationships from decisions made by the publishing team.
  const speculative = /\b(?:no|never|not|without|hasn['’]t|haven['’]t|didn['’]t|isn['’]t|would|hopes?|hoping|wants?|wish(?:es|list)?|dreams?|plans?|planned|upcoming|future plans|looking to|aims?|rumou?red|inspired by|influenced by|support from|shared (?:a )?stages? with)\b/i;
  const artistKey = value => norm(value);
  const peopleIn = value => value.split(/,|\s+and\s+|\s+x\s+|\s+feat\.?\s+/i)
    .map(s=>s.replace(/^(?:and |including |with |frequent collaborator )/i,"").replace(/\s+(?:\+|& more|and more|on their|on the|to name|who |which |through |from |helped |has |have |reached |became |earned |topped |for |alongside |appears |charted\b).*$/i,"").replace(/[.?!\s]+$/,"").trim())
    .filter(n=>n && n.length<70 && n.split(/\s+/).length<=7 && !/["“”@]|https?:|^(?:more|others|many more|and|various artists|including|plus more|among others)$/i.test(n));

  function creditEvidence(writer) {
    const rows = [], seen = new Set();
    const decisions = new Map((writer.creditReviews || []).map(r=>[artistKey(r.artist),r]));
    function add(person, kind, text, quote="", reviewed=false) {
      const key = artistKey(person);
      if (!key || seen.has(key) || (!reviewed && decisions.has(key))) return;
      seen.add(key);
      rows.push({key, person, kind, text, quote, reviewed});
    }
    for (const r of decisions.values()) {
      if (r.type !== "Dismissed") add(r.artist,"Team " + r.type, [r.artist,r.work].filter(Boolean).join(" — "),r.quote || "",true);
    }
    const sentences = str => clean(str).replace(/(?:\b(?:Dr|Mr|Ms|DJ|feat)|\b[A-Z])\.(?=\s+\w)/g,m=>m.slice(0,-1)+"∯")
      .split(/(?<=[.!?])\s+|[;\n]/).map(t=>t.replaceAll("∯",".").trim()).filter(Boolean);
    for (const [source,notes] of [[writer.bio,false],[writer.notes,true]]) {
      for (const sentence of sentences(source)) {
        const visible = sentence.replace(/["“][^"”]+["”]/g,"“…”");
        if (speculative.test(visible)) continue;
        const label = sentence.match(/\b(?:selected credits|additional credits|notable works|cuts|credits)(?:\s*[:—–-]\s*|\s+include\s+)(.+)/i);
        if (label) {
          for (const record of label[1].split("•").map(clean)) {
            const [artists,...titles] = record.split(/\s+[-—–]\s*|[-—–]\s+(?=["“])/);
            const featured = titles.join(" ").match(/\bfeat\.?\s+([^)"”]+)/i)?.[1] || "";
            for (const name of [...peopleIn(artists),...peopleIn(featured)]) add(name,"Credit",record,record);
          }
        }
        // Only labeled work lists are extracted from private notes.
        if (notes && !/^(?:(?:recent )?collaborators?|collabs?)\s*(?:[:—–-]|include\b)/i.test(sentence)) continue;
        const quote = notes ? "" : sentence;
        const patterns = [
          /\b(?:recent collab(?:orator|oration)?s?|collaborators|worked with|collaborated with|wrote (?:with|for)|written (?:with|for)|produced for|collaborations? with|(?:records|releases|cuts) with(?: artists including)?)(?:\s*[:—–-]\s*|\s+includ(?:e|ing)\s+|\s+)([^•;“”"]+)/gi,
          /["”]\s+with\s+(?!music\b|releases\b|support\b|records\b|a\b|over\b)(?:frequent collaborator\s+)?([^•;“”"]+)/gi,
          /\b(?:remix|remixed)\b[^•;]*?\balongside\s+([^•;“”"]+)/gi,
          /\b(?:their|his|her|our|the)\s+([^•;“”",]{1,60}?)\s+collaboration\s+["“]/gi,
        ];
        for (const pattern of patterns) {
          for (const m of sentence.matchAll(pattern)) {
            if ((sentence.slice(0,m.index).match(/["“”]/g)||[]).length%2 && !/^["”]/.test(m[0])) continue;
            const part = m[1].split(/,\s*(?:with |while |including releases|as well |followed |and (?:his|her|their) )|\s+(?:helped |on (?:their |the )?[\w -]+ Records\b)/i)[0];
            for (const person of peopleIn(part)) add(person, /remix/i.test(m[0]) ? "Remix" : "Collaborator",person,quote);
          }
        }
      }
    }
    return rows;
  }

  function profile(writer) {
    const bio = clean(writer.bio);
    const evidence = creditEvidence(writer);
    const tags = unique([...(writer.tags || []), ...(writer.roles || [])].map(norm));
    const context = norm(bio.split(/(?:selected credits|recent collaborators|credits\s*:|cuts\s*:)/i)[0]);
    const inferred = aiItems(writer).filter(item => item.kind !== "role").map(item => norm(item.value));
    return { writer, tags, inferred, context, evidence, people:evidence.map(e=>e.key), name:norm(writer.name), roster:norm(writer.roster) };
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

  const roleLabel = s => s.role !== "rapper" ? s.role : s.performerOnly ? "Rap performers only" : "Rap / hip-hop vocals";
  const slotLabel = s => [s.published && "Published", roleLabel(s), s.preferBeyondDance && "Prefer other genres · Dance experience welcome", ...s.required.map(g => g.join(" or ")),
    ...s.credits.map(g => "worked with " + g.join(" or ")), ...s.exclude.map(t => "no " + t),
    ...(s.less || []).map(t=>"Less "+t), ...(s.freshWith || []).map(t=>"Prefer new to "+t)].filter(Boolean).join(" · ");
  const exactCredit = (p, term) => p.evidence.find(e => e.key === artistKey(term));

  // Match the work someone can do in a session without editing their profile.
  // Keep job descriptions separate from song titles, wish lists and other people's roles.
  function descriptions(bio) {
    return clean(bio).replace(/["“][^"”]*["”]|https?:\/\/\S+|\bChance the Rapper\b/gi, " ")
      .split(/[.!?;\n•]/).map(line=>line.split(/\b(?:(?:selected )?credits\s*[:—–-]|cuts\s*:|(?:recent collaborators|worked with|collaborated with|produced for|featuring|feat)\b)/i)[0])
      .filter(line=>!speculative.test(line) && !/\b(?:doesn['’]?t|can['’]?t|cannot|looking for|seeking|influences?)\b/i.test(line))
      .map(norm).filter(Boolean);
  }
  const rapGenre = /\b(?:rap|hiphop|drill|boom bap|grime|trap(?! (?:edm|dance|electronic)))\b/;
  const rapWriting = /\b(?:writes?|writing|wrote|written|sings?|sang|toplines?) (?:\w+ ){0,4}(?:for|with) (?:\w+ ){0,2}(?:rappers?|emcees?)\b/;
  const rapInBio = bio => descriptions(bio).some(t=>rapGenre.test(t));
  const rapArtists = new Set([
    "2 Chainz","Drake","Migos","Lil Yachty","Travis Scott","Future","Megan Thee Stallion",
    "Kendrick Lamar","Lil Baby","Lil Wayne","J Cole","21 Savage","Cardi B","Nicki Minaj",
    "Latto","Flo Milli","Gunna","GloRilla","Lil Durk","Polo G","Don Toliver","Jack Harlow","Lil Uzi Vert",
  ].map(norm));
  const vocalSignals = [
    ["Rap performance", /^(?:(?:melodic|female|male) )?(?:rapper|mc|emcee|rapping|rap vocals)$/,
      /\b(?:rapper|emcee|mc|(?<!writes )raps|can rap|performs rap|delivers rap vocals|known for (?:\w+ )?rapping)\b/],
    ["Vocals", /^(?:(?:male|female|lead|guest|demo|backing|background|session) )?(?:singer(?: songwriter)?|vocals?|singing)$/,
      /\b(?:singer|sings|can sing|(?:does|provides?|records?|sang|performs?|delivers?|recorded|provided) (?:lead |demo |backing |guest |her own |his own |their own )?vocals|on (?:lead )?vocals|(?:his|her|their|known for) (?:\w+ ){0,2}vocals)\b/],
    ["Topline", /^(?:top ?liner|toplining|topline writer)$/,
      /\b(?:top ?liner|toplines|toplining|writes (?:vocal )?toplines)\b/],
  ];
  function vocalEvidence(p, singingOnly=false) {
    const own = descriptions(p.writer.bio).map(line=>line.replace(/\b(?:for|with|by|behind|of|other|coaches|produces|producing|features|includes|mentors|alongside) (?:[a-z]+ ){0,4}?(?:rappers?|singers?|mcs?|emcees?|top ?liners?)\b/g," "));
    for (const [label,tag,phrase] of vocalSignals) {
      if (singingOnly && label === "Rap performance") continue;
      const match = p.tags.find(t=>tag.test(t));
      if (match) return {label, source:match+((p.writer.roles || []).some(r=>norm(r)===match) ? " role" : " tag")};
      if (own.some(line=>phrase.test(line))) return {label, source:"bio"};
    }
    return null;
  }
  function rapExperience(p) {
    const lines = descriptions(p.writer.bio);
    if (lines.some(t=>rapGenre.test(t))) return "Rap / hip-hop (bio)";
    if (lines.some(t=>rapWriting.test(t))) return "Work with rappers (bio)";
    const tag = p.tags.find(t=>rapGenre.test(t));
    if (tag) return "Rap / hip-hop (" + tag + " tag)";
    return "";
  }
  function rapFit(p, s) {
    const voice = vocalEvidence(p);
    if (!voice) return null;
    if (voice.label === "Rap performance") return {reason:"Rap performance ("+voice.source+")", penalty:0};
    if (s.performerOnly) return null;
    const genre = rapExperience(p);
    const proof = p.evidence.find(e=>rapArtists.has(e.key) && !/remix|production/i.test(e.kind));
    if (!genre && !proof) return null;
    const topline = voice.label === "Topline";
    return {
      reason:[genre || "Hip-hop connection", proof && "Listed work with " + proof.person,
        voice.label+" ("+voice.source+")", topline ? "Confirm vocal delivery" : "Confirm rap delivery"].filter(Boolean).join(" · "),
      proof, penalty:(topline ? 20 : 10) + (genre ? 0 : 5),
    };
  }
  function skill(p, term) {
    const key = norm(term);
    if (p.tags.includes(key)) return "tag";
    if (key === "rap" || key === "hiphop") {
      if (p.tags.some(t=>/\b(?:rap|hiphop|rapper)\b/.test(t))) return "tag";
      return descriptions(p.writer.bio).some(t=>/\b(?:rap|hiphop)\b/.test(t) || rapWriting.test(t)) ||
        vocalEvidence(p)?.label==="Rap performance" ? "bio" : "";
    }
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
    const research = (p.research || []).map(strip);
    const tags = p.tags.map(strip);
    const inferred = aiItems(p.writer).filter(i => i.kind === "genre").map(i => strip(norm(i.value)));
    const hits = [];
    for (const [label,...terms] of otherGenres) {
      const matches = text => terms.some(term => has(text,term));
      // The older importer also creates a separate pop tag for dance-pop alone.
      if (label === "pop" && !matches(context) && !research.some(matches) && (p.tags.includes("dance pop") || has(p.context,"dance pop"))) continue;
      if (matches(context)) hits.push({label,source:"bio",weight:1});
      else if (research.some(matches)) hits.push({label,source:"research",weight:0.9});
      else if (tags.some(matches)) hits.push({label,source:"tag",weight:0.8});
      else if (inferred.some(matches)) hits.push({label,source:"AI suggestion",weight:0.4});
    }
    return hits.sort((a,b)=>b.weight-a.weight).slice(0,3);
  }

  // Related sounds can help with taste, never with hard filters.
  const sounds = [
    ["hushed","whispery","whispered","intimate","breathy","soft vocals","delicate"],
    ["minimal","sparse","stripped back","minimalist","understated"],
    ["anthemic","big hooks","soaring","big choruses","arena"],
    ["angular","edgy","gritty","raw","distorted"], ["cinematic","atmospheric","ambient","ethereal"],
    ["lyrical","storytelling","narrative","lyric driven","concept driven"],
    ["soulful","soul","neo soul"], ["syncopated","groovy","groove driven","rhythmic"],
    ["alt rnb","alternative rnb","indie rnb"], ["alt pop","alternative pop","indie pop"],
    ["dark","moody","brooding","haunting"], ["uptempo","upbeat","high energy","energetic"],
  ];
  function soundMatch(p, term) {
    const key=norm(term);
    const direct=skill(p,term);
    if (direct) return {weight:direct==="tag"?1:0.9,reason:term+" ("+direct+")"};
    if (p.research?.some(tag=>has(tag,key))) return {weight:0.85,reason:term+" (research)"};
    if (p.inferred.some(tag=>has(tag,key))) return {weight:0.5,reason:term+" (AI suggestion)"};
    const family=sounds.find(f=>f.includes(key));
    const nearby=family?.find(t=>skill(p,t));
    if (nearby) return {weight:0.65,reason:term+" via "+nearby+" ("+skill(p,nearby)+")"};
    return null;
  }
  function rate(p, s) {
    const {writer} = p;
    const primary = (writer.roles || []).includes(s.role);
    const qualified = (equivalents[s.role] || [s.role]).some(role => (writer.roles || []).includes(role));
    const specialist = ["multi-instrumentalist", "spoken-word"].includes(s.role) && p.tags.includes(norm(s.role));
    const rap = s.role === "rapper" ? rapFit(p,s) : null;
    const voice = !qualified && ["singer","topliner"].includes(s.role) ? vocalEvidence(p,s.role==="singer") : null;
    const vocalMatch = !!voice;
    if ((!qualified && !specialist && !rap && !vocalMatch) || (s.published && !writer.published)) return null;
    if (s.exclude.some(t => skill(p, t) || p.name === norm(t))) return null;
    const reasons = [], covered = [], proofs=[];
    if (rap) {
      reasons.push(rap.reason);
      covered.push("rap / hip-hop vocals");
      if (rap.proof) proofs.push(rap.proof);
    } else if (vocalMatch) {
      reasons.push(voice.label+" ("+voice.source+")");
      covered.push(voice.label);
    }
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
      if (!proofs.includes(proof)) proofs.push(proof);
      covered.push(proof.key);
    }
    let earned = 0;
    const preferences=unique([...s.preferred,...(s.sound || [])]);
    const possible = s.references.length + preferences.length + (s.preferBeyondDance ? 2 : 0);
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
        earned += 1;
        proofs.push(proof);
        reasons.push(proof.kind + " — " + proof.text);
      } else if (has(norm(writer.bio), norm(term)) || p.tags.includes(norm(term))) {
        earned += 0.35;
        reasons.push("Profile mentions " + term);
      } else if (p.inferred.includes(norm(term))) {
        earned += 0.5;
        reasons.push(term + " (AI stylistic fit)");
      } else continue;
      covered.push(term);
    }
    for (const term of preferences) {
      const match=soundMatch(p,term);
      if (!match) continue;
      earned += match.weight;
      reasons.push(match.reason);
      covered.push(term);
    }
    let penalty=0;
    for (const term of s.less || []) {
      const match=soundMatch(p,term);
      if (match) { penalty+=16*match.weight; reasons.push("Lower priority · "+match.reason); }
    }
    for (const artist of s.freshWith || []) {
      const prior=exactCredit(p,artist);
      if (prior) { penalty+=22; proofs.push(prior); reasons.push("Prior work listed with "+artist); }
      else reasons.push("No listed work with "+artist+" · confirm directly");
    }
    const base = rap ? 50 - rap.penalty : primary ? 50 : 45;
    const score = Math.max(0,Math.round(base + (possible ? 50 * earned / possible : 50) - penalty));
    const role = rap ? (writer.roles || []).filter(r=>r!=="rapper" && r!=="artist").join(", ") || "Vocal fit" :
      vocalMatch || primary ? roleLabel(s) : s.role + " via " + (specialist ? "specialty" : writer.roles.join(", "));
    return { writer, score, profile: p, role: s.role, covered, proofs, pinned:s.pin===writer.id, reasons: [role, ...unique(reasons),
      possible && !earned && !s.preferBeyondDance ? "No preference evidence" : ""].filter(Boolean).join(" · ") };
  }

  function rank(session, writers, locationMatches, options = {}) {
    const {slots, rosters, excludedRosters} = session.plan;
    const pool = writers.filter(w => (!options.artistId || w.id !== options.artistId) && (!session.publishedOnly || w.published) && locationMatches(w, session.location))
      .map(profile).filter(p => {
        p.research = options.traits?.(p.writer) || [];
        const matches = roster => has(p.roster, norm(roster));
        return (!rosters.length || rosters.some(matches)) && !excludedRosters.some(matches);
      });
    const lists = slots.map(s => pool.map(p => {
      const entry = rate(p, s);
      if (entry) options.adjust?.(entry, s);
      return entry;
    }).filter(Boolean)
      .sort((a,b) => Number(b.pinned)-Number(a.pinned) || b.score - a.score || (session.includePublished && Number(b.writer.published) - Number(a.writer.published)) ||
        a.writer.name.localeCompare(b.writer.name)));
    const all = [...new Map(lists.flat().sort((a,b) => a.score - b.score).map(e => [e.writer.id, e])).values()]
      .sort((a,b) => Number(b.pinned)-Number(a.pinned) || b.score - a.score);
    return { lists, all };
  }

  const ids = members => members.map(e => e.writer.id);
  const signature = members => ids(members).sort().join("|");
  const publishedCount = members => members.filter(e => e.writer.published).length;
  function valid(members, plan) {
    return members.length === plan.slots.length && new Set(ids(members)).size === members.length &&
      publishedCount(members) >= plan.minPublished && members.every((m,i) => m.role === plan.slots[i].role &&
        (!plan.slots[i].pin || plan.slots[i].pin===m.writer.id) && (!plan.slots[i].published || m.writer.published));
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
  function propose(lists, plan, mode, previous = [], skip = [], memory = new Map()) {
    lists=lists.map((list,i)=>plan.slots[i].pin ? list.filter(e=>e.writer.id===plan.slots[i].pin) : list);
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
          const history = members.reduce((total,m)=>total+(memory.get(signature([m,e]))||0),0);
          const bonus = mode === 1 ? (sameRoster ? 0 : 10) + fresh * 4 - (reused ? 10 : 0)
            : mode === 2 ? (reused ? -36 : 0) + (direct ? 0 : 5) : (direct ? 8 : 0) + fresh * 2;
          const key = Math.min(count,plan.minPublished);
          if (!buckets.has(key)) buckets.set(key, []);
          const learned=mode===0 ? Math.min(history,12) : mode===2 && history ? -5 : 0;
          buckets.get(key).push({members:next, value:group.value + e.score + bonus + learned});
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
  function refine(original, changes, active, lists, prompt) {
    const next=plan(original);
    if (!changes?.length) throw new Error("Try “more soulful”, “less pop” or “keep” followed by a writer’s name.");
    for (const {action,value,slot} of changes) {
      let i=slot ? slot-1 : active;
      let s=next.slots[i];
      if (!s) throw new Error("Choose a role in this search.");
      if (action==="unpin") { s.pin=""; continue; }
      const key=norm(value);
      if (!key || !has(norm(prompt),key)) throw new Error("I couldn't verify that edit. Try one short change or edit the filters.");
      if (action==="pin") {
        const pool=lists[i];
        const exact=pool.filter(e=>e.profile.name===key);
        const matches=exact.length ? exact : pool.filter(e=>has(e.profile.name,key));
        if (matches.length!==1) throw new Error(matches.length ? "More than one match. Pin the writer on their card." : "No eligible match for "+value+" in this role.");
        s.pin=matches[0].writer.id;
        continue;
      }
      const field={more:"preferred",less:"less",reference:"references",fresh:"freshWith",exclude:"exclude",require:"required",remove:"remove"}[action];
      if (!field) throw new Error("Use Edit filters for this change.");
      if ((s.exclude.some(t=>norm(t)===key) && field!=="exclude") ||
          (s.required.flat().some(t=>norm(t)===key) && ["less","exclude","remove"].includes(field))) {
        throw new Error("This conflicts with a required or excluded field. Change it in Edit filters.");
      }
      const fields=field==="remove" ? ["preferred","less","references","freshWith","sound"] : ["preferred","less","sound"];
      for(const f of fields) s[f]=s[f].filter(t=>norm(t)!==key);
      if (field==="required") {
        if (!s.required.flat().some(t=>norm(t)===key)) s.required.push([value]);
      } else if (field!=="remove") s[field]=unique([...s[field],value]);
      if (!s.references.length) s.sound=[];
    }
    return plan(next);
  }

  function memory(records) {
    const pairs=new Map();
    const counted=new Set();
    for (const r of records) {
      if (counted.has(r.id)) continue;
      counted.add(r.id);
      const weight=({Held:1,Demo:3,Hold:4,Cut:5,Released:6})[r.outcome]||0;
      if (!weight || r.again==="No") continue;
      r.ids.forEach((id,i)=>r.ids.slice(0,i).forEach(other=>{
        const key=[id,other].sort().join("|");
        pairs.set(key,Math.min(10,(pairs.get(key)||0)+weight+(r.again==="Yes"?3:0)));
      }));
    }
    return pairs;
  }

  return { roles, labels, norm, plan, ground, profile, soundMatch, outsideDance, refine, memory, creativeText, sourceKey, isCurrent, aiItems, suggestions, roleLabel, slotLabel, rapInBio, rank, valid, ids, signature, describe, propose, swaps };
})();
if (typeof module !== "undefined") module.exports = Matching;
