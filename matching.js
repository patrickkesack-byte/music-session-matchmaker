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
    const roleWords = role => ({"co-writer":"(?:co ?writer|writer|songwriter|lyricist)",singer:"(?:singer|vocal)",topliner:"top ?liner",producer:"(?:producer|beat ?maker)"}[role] || norm(role));
    const genres = [...styleNames,"rap","alt pop","dnb"].join("|");
    if (requested.length===1 && result.slots.length===1 && requested[0]===result.slots[0].role) {
      const role=roleWords(requested[0]);
      const explicit=prompt.match(new RegExp("\\b(two|three|four|five|six|[2-6]) (?:(?:"+genres+") )?"+role+"s?\\b"));
      if (explicit) {
        const size=multiple[explicit[1]] || Number(explicit[1]);
        const template=result.slots[0];
        result.slots=plan({slots:Array(size).fill(template)}).slots;
        if (parsed.publishedScope==="include") result.slots.forEach(s=>s.published=false);
      }
    }
    result.slots = result.slots.filter(s => {
      const role = roleWords(s.role);
      const mentions = [...prompt.matchAll(new RegExp("\\b(?:(two|three|four|five|six|[2-6]) (?!weeks?\\b|months?\\b|days?\\b|hours?\\b)(?:\\w+ ){0,3}?)?" + role + "s?\\b","g"))];
      const limit = mentions.reduce((n,m) => n + (multiple[m[1]] || Number(m[1]) || 1), 0) || 1;
      count.set(role,(count.get(role) || 0) + 1);
      return count.get(role) <= limit;
    });
    if (genericPublished && parsed.publishedScope !== "only") {
      result.minPublished = Math.max(1,result.minPublished);
    }
    const negative = [...prompt.matchAll(new RegExp("\\b(?:no|without|avoid|exclude|nothing too) (" + genres + "|commercial)\\b","g"))].map(m=>m[1]);
    const less = [...prompt.matchAll(new RegExp("\\bnot too (" + genres + "|commercial)\\b","g"))].map(m=>m[1]);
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
      const rolePattern = roleWords(slot.role);
      const repeated = result.slots.filter(s=>s.role===slot.role);
      const scoped = [...prompt.matchAll(new RegExp("\\b(" + genres + ")(?: or (" + genres + "))? " + rolePattern + "s?\\b","g"))];
      // Assign explicit genre/role pairs in order. A single plural phrase can
      // apply to both seats, but "a jazz producer and a producer" cannot.
      const separate = repeated.length>1 && scoped.length===repeated.length;
      const shared = repeated.length===1 || scoped[0]?.[0].endsWith("s");
      const genreRole = separate ? scoped[repeated.indexOf(slot)] : shared ? scoped[0] : null;
      const afterRole = result.slots.length === 1 && new RegExp("\\b" + rolePattern + "s? for (" + genres + ")(?: or (" + genres + "))?\\b").exec(prompt);
      const genre = genreRole || afterRole;
      if (genre && !/\b(?:prefer|preferably|ideally)\b/.test(prompt)) {
        const required = genre.slice(1).filter(t => t && allowed(t));
        if (required.length) {
          if (separate) {
            const localGenres=scoped.flatMap(m=>m.slice(1)).filter(Boolean);
            slot.required=slot.required.map(g=>g.filter(t=>!localGenres.includes(norm(t)))).filter(g=>g.length);
          }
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
      slot.less = unique([...slot.less,...less]);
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
      if (result.slots.length===1) {
        const second = prompt.match(/\bwho (?:can |also |can also |also can |must |must also )?(sing|sings|produce|produces|topline|toplines|write|writes|play guitar|plays guitar|play piano|plays piano)\b/);
        if (second && !/\b(?:preferably|ideally|or|optional)\b/.test(prompt)) {
          const task=second[1].replace(/^plays? /,"").replace(/s$/,"");
          if (taskRole(task)!==slot.role && !slot.required.flat().some(t=>norm(t)===task || norm(t)===second[1])) {
            slot.required.push([task]);
          }
        }
        if (slot.role==="producer" && /\bvocal producers?\b/.test(prompt) && !slot.required.flat().includes("vocal production")) {
          slot.required.push(["vocal production"]);
        }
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
    // Keep only labelled list segments, including the legacy "Roster • Credits" format.
    const notesLists=clean(writer.notes).split(/[;\n]/).map(part=>{
      const label=part.match(/(?:^|•)\s*((?:(?:selected |additional )?credits|notable works|cuts|(?:recent )?collaborators?|collabs?)\s*(?:[:—–-]|include\b).*)/i);
      return label?.[1].split(/\s+(?:contact|notes?|manager|private|phone|email)\s*[:—–-]|\s+•\s+(?:private|notes?|contact)\b/i)[0]
        .replace(/(?:https?:\/\/|webcal:\/\/|www\.)\S+|\S+@\S+|(?:\+?\d[\s().-]*){8,}/gi,"") || "";
    }).join("\n");
    for (const [source,notes] of [[writer.bio,false],[notesLists,true]]) {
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
    const analysis=readBio(bio);
    const tags = unique([...(writer.tags || []), ...(writer.roles || [])].map(norm))
      .filter(t=>!unreliableGenre(t,bio,analysis));
    const context = analysis.statements.map(s=>s.text).join(" ");
    const suggested = aiItems(writer).filter(item => item.kind !== "role");
    const inferred = suggested.map(item=>norm(item.value));
    return { writer, bio:analysis, suggested, tags, inferred, context, evidence, people:evidence.map(e=>e.key), name:norm(writer.name), roster:norm(writer.roster) };
  }

  const hasBio = writer => !/^(?:tbd|n a|unknown|not provided|bio pending update|pending|none)?$/.test(norm(writer.bio));
  function creativeText(writer) {
    const bio = clean(writer.bio).replace(/^bio pending update\.?$/i, "");
    // Only explicitly labeled work lists can leave the notes field.
    const extras = clean(writer.notes).split(/[;\n]/).map(clean)
      .filter(line => /^(?:(?:selected |additional )?credits|notable works|cuts|(?:recent )?collaborators?)\s*(?:[:—–-]|include\b)/i.test(line))
      .map(line => line.split(/\.\s+|\s+(?:contact|notes?|manager|private|phone|email)\s*:/i)[0])
      .filter(line => !bio.includes(line));
    // Preserve the fingerprint of valid credit lists already analyzed with a placeholder.
    if (!hasBio(writer) && !extras.length) return "";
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

  // Interpret what the subject does, keeping the clause where each skill came
  // from. A track title, collaborator or influence isn't the subject's job.
  const roleCues = {
    producer: /\b(?:producer|produces|produced|producing|co produces|co produced|beat ?maker|(?:builds|makes|creates|programs) (?:the )?(?:tracks|beats)|track production|music production)\b/,
    "co-writer": /\b(?:song ?writer|co writer|writer|lyricist|songwriting|co writes|writes|wrote|written|pens|writing (?:songs|lyrics|for))\b/,
    topliner: /\b(?:top ?liner|top ?lines|top ?lining|melody writer|(?:writes?|writing|wrote|crafts|pens|creates) (?:\w+ ){0,2}vocal melodies)\b/,
    singer: /\b(?:singer|sings|can sing|(?:does|provides?|records?|sang|performs?|delivers?|recorded|provided) (?:lead |demo |backing |guest |her own |his own |their own )?vocals|on (?:lead )?vocals|(?:his|her|their|known for) (?:\w+ ){0,2}vocals|lead vocalist)\b/,
    rapper: /\b(?:rapper|emcee|mc|can rap|performs rap|delivers rap vocals|known for (?:\w+ )?rapping)\b|(?:^|\b(?:who|he|she|also|and|both)) raps\b|^raps (?:on|and|over|in)\b/,
    "spoken-word": /\bspoken word (?:artist|performer|poet|vocalist)\b/,
    "multi-instrumentalist": /\bmulti ?instrumentalist\b/,
    artist: /\b(?:(?:solo|recording|independent|performing|touring|pop|dance|indie|country|hiphop) artist|artist (?:and |based |from |writer|songwriter|producer)|(?:is an?|as an?) artist|releases (?:his|her|their) own music)\b/,
  };
  const strengthCues = {
    "hooks": /\b(?:hooks?|choruses|earworms?)\b/,
    "melody": /\b(?:melody|melodies|melodic writing|melodic instincts)\b/,
    "lyrics": /\b(?:lyrics?|lyricist|lyrical|pen game)\b/,
    "storytelling": /\b(?:storytelling|storyteller|narrative|story driven)\b/,
    "vocal production": /\bvocal (?:production|producer|arranger|arranging|engineering)\b/,
    "harmonies": /\b(?:harmony|harmonies|harmonizes)\b/,
    "beatmaking": /\b(?:beat ?mak\w+|(?:makes|builds|programs|creates) (?:\w+ ){0,2}beats|drum programming)\b/,
    "sound design": /\bsound design(?:er)?\b/,
    "guitar": /\bguitar(?:ist)?\b/, "piano": /\b(?:piano|pianist)\b/,
    "keys": /\b(?:keyboard(?:ist|s)?|plays keys)\b/, "drums": /\b(?:drummer|plays drums|live drums)\b/,
    "strings": /\b(?:string arrangements|violinist|cellist|strings)\b/,
    "bass": /\b(?:bassist|bass guitar|plays bass)\b/,
    "mixing": /\b(?:mix engineer|mixer|mixes|mixed|mixing)\b/,
    "sync": /\b(?:sync|film scoring|film scores|music for film)\b/,
  };
  const styleNames = [
    "drum and bass","progressive house","deep house","tech house","melodic house","afro house","latin house",
    "dance pop","electropop","alternative pop","indie pop","alt rnb","neo soul",
    "hiphop","rnb","kpop","pop","soul","trap","drill","grime","house","techno","trance","dubstep",
    "garage","electronic","dance","americana","country","folk","indie","rock","punk","metal","alternative",
    "reggaeton","latin","afrobeats","afrobeat","jazz","blues","reggae","gospel","classical","funk","disco",
  ];
  const genreTokens = new RegExp("\\b("+styleNames.join("|")+")\\b","g");
  const displayTerm = key => ({rnb:"R&B",hiphop:"hip-hop",kpop:"K-pop","alt rnb":"alt-R&B","co-writer":"songwriting",
    singer:"vocals",rapper:"rap performance",topliner:"toplining",producer:"production"}[key] || key);
  const genreKey = t => ({rap:"hiphop","boom bap":"hiphop",dnb:"drum and bass","alt pop":"alternative pop",
    "alternative rnb":"alt rnb","rhythm and blues":"rnb"}[t] || t);
  const strengthKey = t => ({hook:"hooks",chorus:"hooks",melodies:"melody",lyric:"lyrics",lyrical:"lyrics",
    "hook writing":"hooks","writing hooks":"hooks","melody writing":"melody","lyric writing":"lyrics",
    "play guitar":"guitar","plays guitar":"guitar","play piano":"piano","plays piano":"piano",
    "vocal producer":"vocal production","sound designer":"sound design",guitarist:"guitar",pianist:"piano",
    "beat maker":"beatmaking",beatmaker:"beatmaking"}[t] || t);
  const rapWriting = /\b(?:writes?|writing|wrote|written|sings?|sang|toplines?) (?:\w+ ){0,4}(?:for|with) (?:\w+ ){0,2}(?:rappers?|emcees?)\b/;
  const focusCue = /\b(?:primary|primarily|mainly|speciali[sz]\w*|best known|known for|renowned for|focus\w*|predominantly|strongest|strengths?|excels?|signature|go to|expertise|core|at heart|most of)\b/;
  const secondaryCue = /\b(?:also|sometimes|occasional\w*|secondary|previously|formerly|dabbl\w*|dips? into|experiment\w* with|once|has also|outside of|branched into|started out)\b/;
  const roleQualifiers = /\b(for|with|by|behind|of|other|coaches|produces|producing|features|includes|mentors|alongside|supporting|joins|helped|touring with) (?:[a-z]+ ){0,4}?(?:rappers?|singers?|mcs?|emcees?|top ?liners?|producers?|songwriters?|writers?|artists?|musicians?)\b/g;
  const taskRole = t => ({sing:"singer",sings:"singer",singing:"singer",vocals:"singer",produce:"producer",
    produces:"producer",production:"producer",write:"co-writer",writes:"co-writer",writer:"co-writer",
    songwriter:"co-writer",topline:"topliner",toplines:"topliner",toplining:"topliner"}[t] || roles.find(r=>norm(r)===t));
  function readBio(bio) {
    const roles=[], genres=[], strengths=[], statements=[];
    function add(list,key,clause,level=clause.level) {
      const previous=list.find(t=>t.key===key);
      if (!previous) list.push({key,label:displayTerm(key),level,clause});
      else if (previous.level<level) Object.assign(previous,{level,clause});
      else if (previous.level===2 && level===2 && previous.clause.text!==clause.text) previous.level=3;
    }
    const lines=clean(bio).replace(/https?:\/\/\S+|\S+@\S+|(?:\+?\d[\s().-]*){8,}/gi,"")
      .replace(/\b(?:credits|cuts|notable works)\s*[:—–-][^\n;]*?(?=[.!?]\s|[;\n]|$)/gi,"")
      .split(/(?<=[.!?])\s+|[;\n•]/).filter(Boolean);
    for (const [i,line] of lines.entries()) {
      const content=line.replace(/["“][^"”]*["”]|‘[^’]*’|\bChance the Rapper\b/gi," ")
        .split(/\b(?:recent collaborators|(?:selected |additional )?credits\s*[:—–-]|cuts\s*:|(?:cuts|credits|songs|releases) (?:for|include|with)|worked with|collaborat(?:ed|ing|ions?) with|featuring|feat\.|alongside|inspired by|influenced by|drawing inspiration|support from|playlists?\b|playlisted|developed a connection with)/i)[0];
      // A switch from main work to a side activity can happen mid-sentence.
      for (const part of content.split(/\s*(?:,?\s+(?:but|while|though|however)\s+|(?=\b(?:also|sometimes|occasionally|previously|formerly|primarily|mainly|speciali[sz]ing|focusing on)\b))/i)) {
        if (speculative.test(part) || /\b(?:doesn['’]?t|can['’]?t|cannot|looking for|seeking|influences?|aspires?|no longer)\b/i.test(part)) continue;
        const text=norm(part)
          .replace(/\brhythm and blues\b/g,"rnb").replace(/\balt pop\b/g,"alternative pop")
          .replace(/\balternative rnb\b/g,"alt rnb").replace(/\bdnb\b/g,"drum and bass");
        if (!text) continue;
        const own=text.replace(/\b(?:co )?(?:written|produced|mixed|performed|sung) by\b.*$/,"")
          .replace(roleQualifiers,(_,verb)=>["produces","producing"].includes(verb)?verb:" ").replace(/\b(?:vocal|executive|film|video|tv|event) producer\b/g," ");
        const identity=i===0 && /\b(?:producer|writer|songwriter|singer|rapper|topliner|artist|beatmaker|multi instrumentalist|lyricist|musician|produces|writes|sings|makes beats)\b/.test(own);
        const level=secondaryCue.test(text)?1:focusCue.test(text)||identity?3:2;
        const clause={text,level,quote:line.trim()};
        statements.push(clause);
        for (const [role,pattern] of Object.entries(roleCues)) {
          if (pattern.test(own)) add(roles,role,clause);
        }
        for (const [skill,pattern] of Object.entries(strengthCues)) if (pattern.test(text)) add(strengths,skill,clause);
        const instruments=strengths.filter(s=>s.clause===clause && ["guitar","keys","piano","bass","drums","strings"].includes(s.key));
        if (instruments.length>=2 && /\bplays\b/.test(own)) add(roles,"multi-instrumentalist",clause);
        const genreText=text.replace(/\b(?:rap music|rap|boom bap)\b/g,"hiphop").replace(/\b(?:in the country|home country|across the country|country of|latin grammy\w*|house of blues|house of|in house|social house|pop up|rock and roll hall of fame)\b/g," ");
        for (const [key] of genreText.matchAll(genreTokens)) add(genres,key,clause);
        if (rapWriting.test(text) || roles.some(r=>r.key==="rapper" && r.clause===clause)) add(genres,"hiphop",clause);
      }
    }
    for (const entries of [roles,genres,strengths]) entries.sort((a,b)=>b.level-a.level);
    return {roles,genres,strengths,statements};
  }
  function bioFact(p, key) {
    if (!key) return null;
    const genre=genreKey(key), strength=strengthKey(key);
    const role=taskRole(key);
    return p.bio.genres.find(g=>g.key===genre || has(g.key,genre)) ||
      p.bio.strengths.find(s=>s.key===strength) || p.bio.roles.find(r=>r.key===role);
  }
  const rapInBio = bio => /\b(?:hip[\s-]?hop|rap|drill|trap)\b/i.test(bio) && readBio(bio).genres.some(g=>["hiphop","drill","trap"].includes(g.key));
  const rapArtists = new Set([
    "2 Chainz","Drake","Migos","Lil Yachty","Travis Scott","Future","Megan Thee Stallion",
    "Kendrick Lamar","Lil Baby","Lil Wayne","J Cole","21 Savage","Cardi B","Nicki Minaj",
    "Latto","Flo Milli","Gunna","GloRilla","Lil Durk","Polo G","Don Toliver","Jack Harlow","Lil Uzi Vert",
  ].map(norm));
  function roleFit(p,role,task=role) {
    const direct = p.bio.roles.find(r=>r.key===role);
    const melodyOnly=role==="topliner" && ["singer","rapper"].includes(task) && direct && !/\btop ?lin(?:er|es|ing)\b/.test(direct.clause.text);
    if (direct && !melodyOnly) return {key:role,source:"bio",fact:direct};
    if ((p.writer.roles || []).includes(role)) return {key:role,source:role+" role"};
    const tag = {
      singer:/^(?:(?:male|female|lead|guest|demo|backing|background|session) )?(?:singer(?: songwriter)?|vocals?|singing)$/,
      rapper:/^(?:(?:melodic|female|male) )?(?:rapper|mc|emcee|rapping|rap vocals)$/,
      topliner:/^(?:top ?liner|toplining|topline writer)$/,
      "multi-instrumentalist":/^multi instrumentalist$/, "spoken-word":/^spoken word$/,
    }[role];
    const match = tag && p.tags.find(t=>tag.test(t));
    return match ? {key:role,source:match+" tag"} : null;
  }
  function rapExperience(p) {
    const fact = p.bio.genres.find(g=>["hiphop","drill","grime","trap"].includes(g.key));
    if (fact) return {reason:rapWriting.test(fact.clause.text) ? "Work with rappers (bio)" : "Rap / hip-hop (bio)",fact};
    const tag = p.tags.find(t=>/\b(?:rap|hiphop|drill|trap|grime)\b/.test(t));
    return tag ? {reason:"Rap / hip-hop (" + tag + " tag)"} : null;
  }
  function rapFit(p, s) {
    const voice = roleFit(p,"rapper") || roleFit(p,"singer") || roleFit(p,"topliner","rapper");
    if (!voice) return null;
    if (voice.key === "rapper") return {reason:"Rap performance ("+voice.source+")", penalty:0,voice};
    if (s.performerOnly) return null;
    const genre = rapExperience(p);
    const proof = p.evidence.find(e=>rapArtists.has(e.key) && !/remix|production/i.test(e.kind));
    if (!genre && !proof) return null;
    const topline = voice.key === "topliner";
    return {
      reason:[genre?.reason || "Hip-hop connection", proof && "Listed work with " + proof.person,
        (topline?"Topline":"Vocals")+" ("+voice.source+")", topline ? "Confirm vocal delivery" : "Confirm rap delivery"].filter(Boolean).join(" · "),
      proof, voice, genre, penalty:(topline ? 20 : 10) + (genre?.fact ? 0 : genre ? 5 : 7),
    };
  }
  // Older imports copied keywords from credits, affiliations and song titles into
  // tags. Discount those collisions in memory only. Leave the shared tags intact.
  function unreliableGenre(key,bio,analysis) {
    const genre=genreKey(key);
    if (!styleNames.includes(genre) || analysis.genres.some(g=>has(g.key,genre))) return false;
    if (genre==="hiphop" && /\b(?:future|drake|lil yachty|migos|2 chainz|travis scott|megan thee stallion)\b/i.test(bio)) return true;
    // Reject identifiable artifacts of the old substring and artist-name importer.
    // Never delete the stored tag, which may have been manually entered.
    if (genre==="house" && /house/i.test(bio)) return true;
    if (genre==="rnb" && /\b(?:soul\w*|beyonc[eé]|rihanna)\b/i.test(bio)) return true;
    if (["pop","dance pop"].includes(genre) && /\b(?:dua lipa|charli xcx|beyonc[eé]|rihanna|gryffin)\b/i.test(bio)) return true;
    if (["dance","electronic","house"].includes(genre) && /\b(?:meduza|kaskade|ti[eë]sto|martin garrix|gryffin)\b/i.test(bio)) return true;
    return has(norm(bio),key) || (genre==="hiphop" && /\b(?:rap|hip[ -]?hop)\b/i.test(bio));
  }
  function skill(p, term) {
    const key = norm(term);
    if (bioFact(p,key)) return "bio";
    const role=taskRole(key);
    if (role) return roleFit(p,role) ? "tag" : "";
    if (p.tags.includes(key)) return "tag";
    if (key === "rap" || key === "hiphop") return p.tags.some(t=>/\b(?:rap|hiphop|rapper)\b/.test(t)) ? "tag" : "";
    if (["male singer","female singer","rapper","spoken word","multi instrumentalist"].includes(key)) {
      return ["male singer","female singer"].includes(key) && has(p.context,key) ? "bio" : "";
    }
    if (p.tags.some(tag => has(tag, key))) return "tag";
    if (styleNames.includes(genreKey(key))) return "";
    return has(p.context, key) ? "bio" : "";
  }

  // Group synonyms so a single rap tag expanded into hip-hop can't earn two bonuses.
  const otherGenres = [
    ["R&B", "rnb", "rhythm and blues"], ["soul", "soul", "neo soul"], ["pop", "pop"],
    ["hip-hop", "hiphop", "rap", "drill"], ["K-pop", "kpop"], ["rock", "rock", "punk", "metal", "grunge"],
    ["country", "country", "americana"], ["folk", "folk"], ["indie", "indie", "alternative"],
    ["Latin", "reggaeton", "bachata", "salsa", "latin pop"], ["Afrobeats", "afrobeats", "afrobeat"],
    ["jazz", "jazz"], ["blues", "blues"], ["reggae", "reggae"], ["gospel", "gospel"],
    ["classical", "classical"], ["funk", "funk"],
  ];
  function outsideDance(p) {
    const strip = text => text.replace(/\b(?:dance pop|electro pop|indie dance|pop house|rhythm and blues)\b/g,
      t => t === "rhythm and blues" ? "rnb" : " ");
    const genres = p.bio.genres.filter(g=>strip(g.key).trim());
    const research = (p.research || []).map(strip);
    const tags = p.tags.map(strip);
    const inferred = aiItems(p.writer).filter(i => i.kind === "genre").map(i => strip(norm(i.value)));
    const hits = [];
    for (const [label,...terms] of otherGenres) {
      const matches = text => terms.some(term => has(text,term));
      // The older importer also creates a separate pop tag for dance-pop alone.
      const fact=genres.find(g=>matches(g.key));
      if (label === "pop" && !fact && !research.some(matches) && (p.tags.includes("dance pop") || has(p.context,"dance pop"))) continue;
      if (fact && fact.level===3) hits.push({label,source:"bio",weight:1,fact});
      else if (research.some(matches)) hits.push({label,source:"research",weight:0.9});
      else if (fact) hits.push({label,source:"bio",weight:fact.level===2?0.85:0.55,fact});
      else if (tags.some(matches)) hits.push({label,source:"tag",weight:0.8});
      else if (inferred.some(matches)) hits.push({label,source:"AI suggestion",weight:0.4});
    }
    return hits.sort((a,b)=>b.weight-a.weight)
      .filter((hit,i,all)=>!hit.fact || all.findIndex(h=>h.fact===hit.fact)===i).slice(0,3);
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
    const matches=[];
    const direct=skill(p,term);
    if (direct) {
      const fact = bioFact(p,key);
      const weight = fact ? [0,0.65,0.9,1][fact.level] : direct==="bio" ? 0.9 : 0.72;
      matches.push({weight,reason:term+" ("+direct+")",fact});
    }
    if (p.research?.some(tag=>has(tag,key))) matches.push({weight:0.85,reason:term+" (research)"});
    const suggestion=p.suggested.find(item=>!["influence","artist fit"].includes(item.kind) && has(norm(item.value),key));
    if (suggestion) {
      const quote=suggestion.evidence;
      const fact=p.writer.bio?.includes(quote) ? {label:"AI suggestion · "+suggestion.value,clause:{quote}} : null;
      matches.push({weight:0.5,reason:term+" (AI suggestion)",fact});
    }
    const family=sounds.find(f=>f.includes(key));
    for (const t of family || []) {
      if (t===key) continue;
      const source=skill(p,t);
      if (source) matches.push({weight:source==="bio"?0.65:0.55,reason:term+" via "+t+" ("+source+")",fact:bioFact(p,t)});
      if (p.research?.some(tag=>has(tag,t))) matches.push({weight:0.6,reason:term+" via "+t+" (research)"});
    }
    const best=matches.sort((a,b)=>b.weight-a.weight)[0];
    if (suggestion && best.weight>0.5) best.reason+=" · AI suggestion also matches "+term;
    return best || null;
  }
  const factLabel = f => ["","Also does","Bio mentions","Main focus"][f.level]+" — "+f.label;
  const sessionSkills = {
    producer:["beatmaking","sound design","vocal production","mixing"],
    "co-writer":["lyrics","melody","hooks","storytelling"],
    topliner:["hooks","melody","lyrics","harmonies"],
    singer:["harmonies","hooks"], rapper:["lyrics","storytelling","hooks"],
    "multi-instrumentalist":["guitar","piano","keys","bass","strings","drums"],
  };
  function fitPoints(p,fact,fit) {
    if (!fact) return 0;
    // "Produces house, also sings on pop records" supports a house production
    // brief more strongly than a pop production brief.
    const sameWork=fit.fact?.clause===fact.clause;
    const differentJob=fit.fact && !sameWork && p.bio.roles.some(r=>r.clause===fact.clause && r.key!==fit.key);
    if (differentJob) return 1;
    return [0,2,5,10][fact.level] + (sameWork ? 5 : 0);
  }
  function rate(p, s) {
    const {writer} = p;
    if (s.published && !writer.published) return null;
    const rap = s.role === "rapper" ? rapFit(p,s) : null;
    const vocalProduction = s.role==="producer" && s.required.flat().some(t=>strengthKey(norm(t))==="vocal production")
      && bioFact(p,"vocal production");
    const fit = s.role === "rapper" ? rap?.voice :
      (equivalents[s.role] || [s.role]).map(key=>roleFit(p,key,s.role)).find(Boolean) ||
      (vocalProduction && {key:"producer",source:"bio",fact:vocalProduction});
    if (!fit || s.exclude.some(t => skill(p,t) || p.name===norm(t))) return null;

    const reasons=[], covered=[], proofs=[], facts=[];
    const cite = fact => {
      if (fact && !facts.includes(fact)) facts.push(fact);
    };
    cite(fit.fact);
    if (rap) {
      reasons.push(rap.reason);
      covered.push("rap / hip-hop vocals");
      cite(rap.genre?.fact);
      if (rap.proof) proofs.push(rap.proof);
    } else if (fit.fact) {
      reasons.push(factLabel(fit.fact));
      covered.push(fit.fact.label);
    } else if (fit.key!==s.role || fit.source.endsWith(" tag")) {
      reasons.push("Via "+fit.source);
    }
    if (s.role==="singer" && fit.key==="topliner") reasons.push("Confirm vocal delivery");
    if (s.role==="co-writer" && fit.key==="singer") reasons.push("Confirm songwriting");
    if (s.role==="topliner" && fit.key!=="topliner") reasons.push("Confirm toplining");
    let skillPoints = 0;
    for (const or of s.required) {
      const matches=or.filter(term=>skill(p,term)).map(term=>({term,fact:bioFact(p,norm(term))}));
      if (!matches.length) return null;
      const {term,fact} = matches.sort((a,b)=>fitPoints(p,b.fact,fit)-fitPoints(p,a.fact,fit))[0];
      reasons.push(fact ? factLabel(fact) : term+" ("+skill(p,term)+")");
      cite(fact);
      covered.push(term);
      const points=fitPoints(p,fact,fit);
      if (points===1) reasons.push("Confirm experience combining these skills");
      // Only corroborate an already eligible skill. Public sources can never
      // supply a missing requirement, job or credit.
      const supported=p.research.some(t=>has(t,norm(term)));
      if (supported) reasons.push("Research also supports "+term);
      skillPoints += (points + (supported ? 3 : 0)) / s.required.length;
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
    const unconfirmed=[];
    const possible = s.references.length + preferences.length + (s.preferBeyondDance ? 2 : 0);
    if (s.preferBeyondDance) {
      const hits = outsideDance(p);
      if (hits.length) {
        earned += 1.6 * hits[0].weight + 0.4 * (hits[1]?.weight || 0);
        reasons.push("Beyond dance — " + hits.map(h => h.label + " (" + h.source + ")").join(", "));
        covered.push(...hits.map(h=>h.label));
        hits.forEach(h=>cite(h.fact));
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
      if (!match) {
        unconfirmed.push(term);
        continue;
      }
      cite(match.fact);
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
    // Give the short list a concrete session contribution, even on a bare
    // role request. Keep this a small tie-breaker and never relax a filter.
    const strengths = p.bio.strengths.filter(f=>f.level===3 && sessionSkills[s.role]?.includes(f.key)
      && !s.less.some(t=>strengthKey(norm(t))===f.key)).slice(0,2);
    const extra=strengths.filter(f=>!facts.includes(f));
    if (extra.length) {
      reasons.push("Strengths — "+extra.map(f=>f.label).join(", "));
      extra.forEach(cite);
    }
    const rolePoints = s.preferBeyondDance && !earned ? 0 : [0,1,3,6][fit.fact?.level] || 0;
    const base = rap ? 50 - rap.penalty + (rap.genre?.fact?.level===3 ? 5 : 0) :
      (fit.key===s.role ? 50 : 45) + rolePoints + skillPoints;
    const confirmedCredit=proofs.some(proof=>proof.reviewed);
    const score = Math.max(0,Math.round(base + (confirmedCredit ? 3 : 0) + strengths.length * 2 + (possible ? 50 * earned / possible : 50) - penalty));
    const role = rap ? (writer.roles || []).filter(r=>r!=="rapper" && r!=="artist").join(", ") || "Vocal fit" : roleLabel(s);
    const missingStyle=possible>0 && !earned;
    const gap=missingStyle && !s.preferBeyondDance ? "No preference evidence" : "";
    return { writer, score, profile:p, role:s.role, covered, proofs, facts, missingStyle, unconfirmed,
      pinned:s.pin===writer.id, reasons:[role,...unique(reasons),gap].filter(Boolean).join(" · ") };
  }

  function rank(session, writers, locationMatches, options = {}) {
    const {slots, rosters, excludedRosters} = session.plan;
    const pool = writers.filter(w => (!options.artistId || w.id !== options.artistId) && (!session.publishedOnly || w.published) && locationMatches(w, session.location))
      .map(w=>options.profiles?.has(w) ? {...options.profiles.get(w)} : profile(w)).filter(p => {
        p.research = options.traits?.(p.writer) || [];
        const matches = roster => has(p.roster, norm(roster));
        return (!rosters.length || rosters.some(matches)) && !excludedRosters.some(matches);
      });
    const order=(a,b)=>Number(b.pinned)-Number(a.pinned) || b.score-a.score ||
      (session.includePublished && Number(b.writer.published)-Number(a.writer.published)) ||
      a.writer.name.localeCompare(b.writer.name);
    const lists = slots.map(s => pool.map(p => {
      const entry = rate(p, s);
      if (entry) options.adjust?.(entry, s);
      return entry;
    }).filter(Boolean).sort(order));
    const seen=new Set();
    const all=lists.flat().sort(order).filter(e=>{
      if (seen.has(e.writer.id)) return false;
      seen.add(e.writer.id);
      return true;
    });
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

  const sessionOutcomes=["Held","Demo","Hold","Cut","Released"];
  function loggedSession(date,people,outcome,again,today,existing) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10)!==date || date>today) throw Error("Choose a real date through today.");
    if (!sessionOutcomes.includes(outcome) || !["Yes","No","Undecided"].includes(again)) throw Error("Choose an outcome.");
    if (people.length<2 || people.length>6 || people.some(w=>!w?.id || !w.name) ||
      new Set(people.map(w=>w.id)).size!==people.length) throw Error("Select two to six distinct roster writers.");
    const ids=people.map(w=>w.id);
    if(existing.some(r=>r.sessionDate===date && r.ids.length===ids.length && ids.every(id=>r.ids.includes(id))))
      throw Error("Already logged. Update the saved outcome below.");
    return {sessionDate:date,ids,names:people.map(w=>w.name),outcome,again};
  }
  function memory(records) {
    const pairs=new Map();
    const counted=new Set();
    for (const r of records) {
      const event=r.sessionDate ? JSON.stringify([r.sessionDate,...r.ids.slice().sort()]) : r.id;
      if (counted.has(event)) continue;
      counted.add(event);
      const weight=({Held:1,Demo:3,Hold:4,Cut:5,Released:6})[r.outcome]||0;
      if (!weight || r.again==="No") continue;
      r.ids.forEach((id,i)=>r.ids.slice(0,i).forEach(other=>{
        const key=[id,other].sort().join("|");
        pairs.set(key,Math.min(10,(pairs.get(key)||0)+weight+(r.again==="Yes"?3:0)));
      }));
    }
    return pairs;
  }

  return { roles, labels, norm, plan, ground, profile, soundMatch, outsideDance, refine, memory, loggedSession, sessionOutcomes, hasBio, creativeText, sourceKey, isCurrent, aiItems, suggestions, roleLabel, slotLabel, readBio, rapInBio, rank, valid, ids, signature, describe, propose, swaps };
})();
if (typeof module !== "undefined") module.exports = Matching;
