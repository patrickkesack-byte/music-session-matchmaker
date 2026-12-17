// Shared scheduling logic. All comparisons are instants, displayed in the session's zone.
const Studio = (() => {
  const formatters = new Map();
  function wall(at, zone) {
    if (!formatters.has(zone)) formatters.set(zone,new Intl.DateTimeFormat("en-CA", {
      timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
    }));
    const parts = Object.fromEntries(formatters.get(zone).formatToParts(at).map(p=>[p.type,p.value]));
    return parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":"+parts.minute;
  }
  function instant(day, minute, zone) {
    const goal = Date.parse(day+"T00:00:00Z")+minute*60000;
    let at = goal;
    for (let i=0;i<4;i++) {
      const shift = goal-Date.parse(wall(at,zone)+"Z");
      if (!shift) return at;
      at += shift;
    }
    return NaN; // A skipped local hour at a clock change.
  }
  function windows(schedule,zone,now=Date.now()) {
    const today = wall(now,zone).slice(0,10);
    const start = schedule.mode==="specific" ? schedule.specificDate : schedule.mode==="range" ? schedule.startDate : today;
    const end = schedule.mode==="specific" ? start : schedule.mode==="range" ? schedule.endDate : "";
    const times = schedule.requestedTimeWindow || {startMinute:660,endMinute:1380};
    const days = [];
    for(let i=0;i<31;i++){
      const date = new Date(Date.parse((start<today ? today : start)+"T00:00Z")+86400000*i);
      const day = date.toISOString().slice(0,10);
      if (end && day>end) break;
      if (!schedule.allowWeekends && [0,6].includes(date.getUTCDay())) continue;
      const begin=instant(day,times.startMinute,zone), finish=instant(day,times.endMinute,zone);
      if (finish>Math.max(now,begin)) days.push({start:Math.max(now,begin),end:finish});
    }
    return days;
  }

  function openings(days, writers, studios, minutes, limit=3) {
    if (!writers.length || writers.some(w=>!Array.isArray(w.busy)) || !(minutes>0)) return [];
    const choices = studios.length ? studios.filter(s=>Array.isArray(s.busy)) : [{name:"",busy:[]}];
    const blocks = writers.flatMap(w=>w.busy);
    const duration=minutes*60000;
    const results=[];
    for(const day of days){
      const candidates=[];
      for(const studio of choices) {
        const conflicts=blocks.concat(studio.busy).filter(b=>b.end>day.start && b.start<day.end).sort((a,b)=>a.start-b.start);
        const round=at=>Math.ceil(at/900000)*900000;
        let next=round(day.start);
        for(const b of [...conflicts,{start:day.end,end:day.end}]) {
          while(next+duration<=b.start && candidates.filter(c=>c.studio===studio.name).length<limit) {
            candidates.push({start:next,end:next+duration,studio:studio.name});
            next=round(next+duration);
          }
          next=round(Math.max(next,b.end));
        }
      }
      candidates.sort((a,b)=>a.start-b.start);
      for (const c of candidates) {
        if (results.at(-1)?.end>c.start) continue;
        results.push(c);
        if (results.length===limit) return results;
      }
    }
    return results;
  }

  function intervals(busy) {
    if (!Array.isArray(busy)) return null;
    const ranges=busy.map(b=>({start:+new Date(b.start),end:+new Date(b.end)}));
    return ranges.every(b=>Number.isFinite(b.start)&&Number.isFinite(b.end)&&b.end>b.start) ? ranges : null;
  }
  async function check(writers,schedule,zone,minutes,studios,services) {
    const days=windows(schedule,zone,services.now);
    if (!days.length) throw new Error("Choose a future date with an eligible time window.");
    if (!days.some(d=>d.end-d.start>=minutes*60000)) throw new Error("Choose a shorter duration or widen the session window.");
    const start=new Date(days[0].start), end=new Date(days.at(-1).end);
    const linked = w=>w.published && w.calendarId;
    const google = w=>linked(w) && w.calendarProvider==="google" && !services.isIcs(w.calendarId);
    const ids = [...new Set([...writers.filter(google).map(w=>w.calendarId),...studios])];
    let calendars={};
    if (ids.length && services.authorized()) {
      try { calendars=(await services.google(ids,start.toISOString(),end.toISOString())).calendars || {}; }
      catch { /* No blocked calendar is assumed free. */ }
    }
    const get=id=>calendars[id]?.errors?.length ? null : intervals(calendars[id]?.busy);
    const team=await Promise.all(writers.map(async w=>{
      let busy=null;
      if (google(w)) busy=get(w.calendarId);
      else if (linked(w)) {
        try {
          const text=await services.fetchIcs(w.calendarId);
          if (/BEGIN:VCALENDAR/i.test(text)&&/END:VCALENDAR/i.test(text)) busy=intervals(services.parse(text,start,end));
        } catch { /* Check directly. */ }
      }
      return {id:w.id,name:w.name,busy};
    }));
    const rooms=studios.map((id,i)=>({name:"Studio "+(i+1),busy:get(id)}));
    return {team,rooms,slots:openings(days,team,rooms,minutes),days};
  }
  return {wall,instant,windows,openings,check};
})();
if (typeof module !== "undefined") module.exports=Studio;
