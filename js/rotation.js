// Дата относится к исходному ответу, даже если его исправили позже.
// Используем местный календарный день, как в форме начала проверочной.
export function responseDate(ms) {
  if (!Number.isFinite(ms)||ms<=0) return '';
  const d=new Date(ms);
  if (!Number.isFinite(d.getTime())) return '';
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}

export function validDistribution(value) {
  const since=value?.since;
  return ['random','balanced'].includes(value?.mode)&&typeof since==='string'&&
    /^[1-9]\d{3}-\d\d-\d\d$/.test(since)&&Number.isFinite(Date.parse(since))&&
    new Date(since).toISOString().slice(0,10)===since;
}

// Последний фактически проведённый отрезок. Поздняя правка ведомости,
// открытие меню и продление без вызовов не делают работу последней.
function lastCalls(session,from,until,attempts,recordCall) {
  const undone=new Set(session.events.filter(e=>e.type==='skip_undone').map(e=>e.skipId));
  let part=0,latest=null,pending=null;
  function include(id,at,segment=part,calledAt=at) {
    if (calledAt>=from&&calledAt<=until) recordCall(id,calledAt);
    if (at<from||at>until) return;
    if (latest?.segment!==segment) latest={ids:new Set(),at,segment};
    latest.ids.add(id);
    latest.at=Math.max(latest.at,at);
  }
  function flush() {
    if (pending) include(pending.studentId,pending.timestamp,pending.part);
    pending=null;
  }
  for (const e of session.events) {
    switch (e.type) {
      // Продление с тем же кандидатом не создаёт второго события call.
      // Ждём исхода, чтобы A не давало паузу, а S/D относились к нужному уроку.
      case 'segment': part++;break;
      case 'call': flush();pending={...e,part};break;
      case 'skip':
        pending=null;
        if (e.reason!=='absent'&&!undone.has(e.id)) include(e.studentId,e.timestamp);
        break;
      case 'skip_undone': pending=null;break;
      case 'issue': {
        flush();
        const a=attempts.get(e.attemptId);
        // Учитываем и ответ, начатый до границы периода и законченный после неё.
        include(e.studentId,a?.endedAt??e.timestamp,part,e.timestamp);
        break;
      }
    }
  }
  flush();
  return latest;
}

export function rotationHistory(classId,bank,since,{sessions,banks},now=Date.now()) {
  const byKey=new Map(banks.map(b=>[b.key,b]));
  const from=new Date(since+'T00:00:00').getTime();
  if (!validDistribution({mode:'balanced',since})) throw new Error('Проверьте дату начала учёта.');
  if (!Number.isFinite(from)||from>now) throw new Error('Проверьте дату начала учёта.');
  const counts=new Map();
  const dates={subject:new Map(),bank:new Map()};
  let recent=null;
  for (const s of sessions) {
    if (s.classId!==classId||s.state==='cancelled'||s.state==='draft'||s.updatedAt<from) continue;
    // Сплошные работы без лимита остаются отдельными, если явно не выбран равномерный режим.
    if (s.settings.distribution?.mode!=='balanced'&&!s.segments?.some(p=>p.target||p.minutes)) continue;
    const previous=byKey.get(s.bankKey);
    if (!previous?.subject) continue;
    const attempts=new Map(s.attempts.map(a=>[a.id,a]));
    // Даты для сводки отделены от ранжирования. Продолжение ответа на
    // другом уроке не сдвигает дату вызова на день выставления отметки.
    function record(id,field,at) {
      if (previous.subject!==bank.subject) return;
      function latest(map) {
        const pair=map.get(id)??{call:0,answer:0};
        pair[field]=Math.max(pair[field],at);
        map.set(id,pair);
      }
      latest(dates.subject);
      if (previous.id===bank.id) latest(dates.bank);
    }
    const calls=lastCalls(s,from,now,attempts,(id,at)=>record(id,'call',at));
    if (calls&&(!recent||calls.at>recent.at||calls.at===recent.at&&s.id>recent.id)) {
      recent={...calls,id:s.id,subject:previous.subject};
    }
    for (const r of s.results) {
      if (r.supersededAt!==null) continue;
      const a=attempts.get(r.attemptId);
      if (!a?.endedAt||a.endedAt<from||a.endedAt>now||a.resultId!==r.id) continue;
      const n=counts.get(r.studentId)??{subject:0,bank:0,total:0};
      record(r.studentId,'answer',a.endedAt);
      n.total++;
      if (previous.subject===bank.subject) {
        n.subject++;
        if (previous.id===bank.id) n.bank++;
      }
      counts.set(r.studentId,n);
    }
  }
  return {counts,recent,dates};
}

// Нулевой момент означает отсутствие события в заданном периоде.
// Сортируется новая выборка. Очередь и исходный порядок класса не меняются.
export function coverageRows(students,present,stats,scope,view) {
  const rows=[];
  for (const student of students) {
    const id=student.id;
    if (!student.active||view!=='class'&&!present.has(id)) continue;
    const count=stats.counts.get(id)?.[scope]??0;
    if (view==='missing'&&count) continue;
    const {call=0,answer=0}=stats.dates[scope].get(id)??{};
    rows.push({student,count,call,answer});
  }
  return rows.sort((a,b)=>a.call-b.call||a.count-b.count||a.student.number-b.student.number);
}

// Стабильная сортировка сохраняет жребий внутри равных групп. Никаких
// весов, зависимости от величины отметки или исключения из очереди.
export function balancedQueue(shuffled,bank,{counts,recent}) {
  const same=recent?.subject===bank.subject;
  const ranks=new Map(shuffled.map(id=>{
    const {subject=0,bank:topic=0,total=0}=counts.get(id)??{};
    const called=recent?.ids.has(id)?1:0;
    return [id,same?[called,subject,topic,total]:[subject,called,topic,total]];
  }));
  return [...shuffled].sort((left,right)=>{
    const a=ranks.get(left),b=ranks.get(right);
    return a[0]-b[0]||a[1]-b[1]||a[2]-b[2]||a[3]-b[3];
  });
}
