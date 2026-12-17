// Work only from authenticated Supabase snapshots, never normalized browser copies.
const Enrichment = (() => {
  const M = typeof module !== "undefined" ? require("./matching") : Matching;
  const canonical = obj => JSON.stringify(obj, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);

  async function save(client, owner, row, aiProfile) {
    const next = { ...row.data, aiProfile };
    const { data, error } = await client.from("songwriters")
      .update({ data:next, updated_at:Math.max(Date.now(), Number(row.updated_at) + 1) })
      .eq("owner_id", owner).eq("id", row.id).eq("updated_at", row.updated_at).select("data");
    if (error) throw error;
    if (!data?.length) return false; // Deleted or edited while awaiting AI. Recheck on sync.
    if (data.length !== 1 || canonical(next) !== canonical(data[0].data)) {
      throw Object.assign(new Error("Profile verification failed"), { verification:true });
    }
    return true;
  }

  function create({analyze, write, status, ready, paused = false}) {
    const completed = new Map(), failures = new Map();
    let tasks = [], total = 0, missing = 0, current = 0, tagged = 0;
    let running = false, stopped = false, blocked = false, verified = false, errors = 0;
    const report = () => {
      if (!stopped) status({total, missing, current, tagged, failed:failures.size, paused, blocked, running});
    };
    async function process(task) {
      const {row, text, source} = task;
      try {
        const result = await analyze({mode:"profile", bio:text});
        if (stopped || blocked || !ready() || !Array.isArray(result.suggestions)) {
          if (!stopped && !blocked && ready()) throw new Error("Invalid suggestions");
          return;
        }
        // Keep duplicates of existing tags in storage so a later edit can be
        // evaluated without another request. The UI filters duplicates.
        const items = M.suggestions({bio:text}, result.suggestions);
        const saved = await write(row, {source, items, generatedAt:Date.now()});
        if (stopped || !saved) return;
        errors = 0;
        failures.delete(row.id);
        completed.set(row.id, {source, version:row.updated_at, tagged:M.suggestions(row.data, items).length > 0});
      } catch (err) {
        failures.set(row.id, (failures.get(row.id) || 0) + 1);
        if (err.verification || ++errors >= 3) blocked = true;
      }
    }
    async function work(lock) {
      if (!lock || !ready() || paused || stopped) return;
      // Verify the first three responses and round trips before increasing concurrency.
      const stream = async () => {
        while (!stopped && !paused && !blocked && ready() && tasks.length) {
          const task = tasks.shift();
          await process(task);
          if (!verified) return;
        }
      };
      await Promise.all(Array.from({length:verified ? 7 : 3}, stream));
      if (!blocked && completed.size) verified = true;
    }
    async function update(rows) {
      if (stopped) return;
      total = rows.length;
      current = tagged = missing = 0;
      const waiting = [];
      const ids = new Set();
      for (const row of rows) {
        const text = M.creativeText(row.data), source = M.sourceKey(text);
        const done = completed.get(row.id);
        if (done && (done.version !== row.updated_at || done.source !== source)) completed.delete(row.id);
        if (!text) { missing++; continue; }
        if (M.isCurrent(row.data, source)) {
          current++;
          if (M.suggestions(row.data, row.data.aiProfile.items).length) tagged++;
          continue;
        }
        if (completed.has(row.id)) {
          current++;
          if (done.tagged) tagged++;
          continue;
        }
        ids.add(row.id);
        if ((failures.get(row.id) || 0) < 2) waiting.push({row, text, source});
      }
      for (const id of failures.keys()) if (!ids.has(id)) failures.delete(id);
      report();
      if (running) {
        // Drop queued work completed or edited on another device since the last poll.
        const versions = new Map(waiting.map(t => [t.row.id, t.row.updated_at]));
        tasks = tasks.filter(t => versions.get(t.row.id) === t.row.updated_at);
        return;
      }
      if (paused || blocked || !waiting.length || !ready()) return;
      // Different team members start in different places. The row version
      // guard decides the winner if their work overlaps.
      const offset = Math.floor(Math.random() * waiting.length);
      tasks = waiting.slice(offset).concat(waiting.slice(0, offset));
      running = true;
      report();
      try {
        const locks = globalThis.navigator?.locks;
        if (locks) await locks.request("sessions-ai-profiles", {ifAvailable:true}, work);
        else await work(true);
      } catch {
        blocked = true;
      } finally {
        running = false;
        report();
      }
    }
    return {
      update,
      pause(value) {
        paused = value;
        if (!paused) { blocked = false; errors = 0; failures.clear(); }
        report();
      },
      stop() { stopped = true; tasks = []; },
    };
  }
  return { create, save };
})();
if (typeof module !== "undefined") module.exports = Enrichment;
