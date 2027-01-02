import {validReview} from './oge9-review.js';
import {validDistribution} from './rotation.js';
import {segment,planError,reached,skipTypes} from './lesson.js';
import {verifiedTiming} from './bank.js';
import {readClock} from './timer.js';

const nonempty=(x)=>typeof x==='string'&&x.trim()!=='';
export const natural=(x)=>Number.isSafeInteger(x)&&x>=0;
export const time=(x)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const between=(x,min,max)=>time(x)&&x>=min&&x<=max;
const grades=[2,3,4,5];
const waiting=['waiting','deferred'];
const statuses=[...waiting,'today','answering','graded','absent','left_ungraded','annulled','ungraded'];
const closed=['completed','cancelled'];
const states=['draft','active','calling','stopped','paused','unfinished',...closed];
const finished=['replaced','deferred','interrupted','graded_attempt','annulled_attempt'];
const callEvents=['call','call_recovery','skip','skip_undone'];
const pupilEvents=[...callEvents,'preset_today','issue','grade','replace','defer','order','arrive','leave','undo','replacement_withdrawn','result_annulled'];
const attemptEvents=['issue','grade','replace','defer','undo','extra','recovery','replacement_withdrawn','result_annulled'];
const sessionEvents=['stop','segment','round','start','complete','resume','pause','exhausted','unfinished','result_purged',...closed];
const eventTypes=new Set([...pupilEvents,...attemptEvents,...sessionEvents]);
const keySet=(items,key='id')=>new Set(items.map((item)=>item?.[key]));
export const indexed=(items,key='id')=>Array.isArray(items)&&items.every((item)=>nonempty(item?.[key]))&&keySet(items,key).size===items.length;
export function assertBackup(ok,detail) {if(!ok) throw new Error('Копия: '+detail+'.');}

export function validRoster(roster) {
  if (!nonempty(roster?.name)||!indexed(roster.students)||
    (roster.distribution!==undefined&&!validDistribution(roster.distribution))) return false;
  const assigned=roster.students.filter((p)=>p.number!==undefined);
  return roster.students.every((p)=>nonempty(p.fullName)&&typeof p.displayName==='string'&&typeof p.active==='boolean')&&
    assigned.every((p)=>natural(p.number)&&p.number>0)&&keySet(assigned,'number').size===assigned.length;
}

// 1.0.0 left a nullable pupil on boundary exhaustion and could leave an empty session paused.
export function normalizeLegacySession(session,bank) {
  const events=Array.isArray(session.events)?session.events:[];
  const unknownPupil=events.some((event)=>event?.type==='exhausted'&&event.studentId===null);
  const oldClosed=closed.includes(session.state)&&session.blocked===true&&bank&&
    session.usedTicketIds?.length===bank.tickets.length&&events.some((event)=>event?.type==='exhausted');
  const vacant=!session.stop&&!Object.values(session.attendance??{}).includes('today')&&['paused','unfinished'].includes(session.state)&&session.queue?.length===0&&
    session.currentStudentId===null&&session.currentAttemptId===null&&session.correction===null&&
    ['leave','unfinished'].includes(events.at(-1)?.type);
  const interrupted=(Array.isArray(session.attempts)?session.attempts:[]).filter((attempt)=>
    attempt?.status==='interrupted'&&attempt.pauseStartedAt!==null&&attempt.pauseStartedAt===attempt.endedAt&&
    events.some((event)=>event?.type==='leave'&&event.studentId===attempt.studentId&&event.timestamp===attempt.endedAt));
  if (!unknownPupil&&!oldClosed&&!vacant&&!interrupted.length) return session;
  const next=structuredClone(session);
  if (unknownPupil) for (const event of next.events) {
    if (event?.type==='exhausted'&&event.studentId===null) delete event.studentId;
  }
  const interruptedIds=keySet(interrupted);
  for (const attempt of next.attempts) if (interruptedIds.has(attempt.id)) attempt.pauseStartedAt=null;
  if (oldClosed||vacant) next.blocked=false;
  if (vacant) {
    next.state='completed';
    next.endedAt=next.updatedAt;
    next.events.push({id:'migration-complete:'+next.id,sessionId:next.id,timestamp:next.updatedAt,type:'complete'});
  }
  return next;
}

function checkAttempts(s,bank,ids) {
  const ticketIds=keySet(bank.tickets);
  assertBackup(indexed(s.events)&&indexed(s.attempts)&&Array.isArray(s.usedTicketIds)&&
    new Set(s.usedTicketIds).size===s.usedTicketIds.length&&s.usedTicketIds.every((id)=>ticketIds.has(id)),
    'повреждён список выдач');
  const removed=new Set();
  const used=new Set(s.usedTicketIds);
  for (const event of s.events.filter((item)=>item.type==='result_purged')) {
    assertBackup(Object.keys(event).every((key)=>['id','sessionId','type','timestamp','ticketIds'].includes(key))&&
      Array.isArray(event.ticketIds)&&event.ticketIds.length,'повреждена запись удаления');
    for (const ticketId of event.ticketIds) {
      assertBackup(used.has(ticketId)&&!removed.has(ticketId),'повреждена запись удаления');
      removed.add(ticketId);
    }
  }
  const retained=s.usedTicketIds.filter((id)=>!removed.has(id));
  assertBackup(retained.length===s.attempts.length,'повреждён список выдач');
  for (const [index,a] of s.attempts.entries()) {
    const clock=a.clock;
    const min=s.attempts[index-1]?.endedAt??s.createdAt;
    const max=s.endedAt??s.updatedAt;
    assertBackup(a.lastAnswer===undefined||a.lastAnswer===true,'неверный признак последнего ответа');
    assertBackup(a.ticketId===retained[index]&&ids.has(a.studentId)&&
      a.bankVersion===bank.version&&nonempty(a.reason)&&typeof a.accurate==='boolean'&&
      between(a.startedAt,min,max)&&clock&&clock.reading===s.settings.reading*1000&&
      clock.answer===s.settings.answer*1000&&time(clock.extra)&&time(clock.paused)&&
      between(clock.spent,0,clock.reading+clock.answer+clock.extra),'недопустимая попытка или время');
    if (a.status==='answering') {
      assertBackup(index===s.attempts.length-1&&a.id===s.currentAttemptId&&a.endedAt===null&&a.resultId===null&&
        (a.pauseStartedAt===null||(s.state!=='active'&&between(a.pauseStartedAt,a.startedAt,max))),
      'несогласованная активная попытка');
    } else {
      const reading=readClock(clock);
      assertBackup(finished.includes(a.status)&&between(a.endedAt,a.startedAt,max)&&a.pauseStartedAt===null&&
        ['readingMs','answerMs','remainingMs','phase'].every((key)=>a[key]===reading[key])&&a.pausedMs===clock.paused,
      'несогласованная завершённая попытка');
    }
  }
  return new Map(s.attempts.map((a)=>[a.id,a]));
}

function checkResults(s,ids,byAttempt) {
  assertBackup(indexed(s.results),'повторяется ID результата');
  const latest=new Map();
  const active=new Map(),transferred=new Set();
  for (const r of s.results) {
    if (Object.hasOwn(r,'inJournal')) {
      assertBackup(r.inJournal===true&&!transferred.has(r.studentId),'неверная или повторная отметка переноса в журнал');
      transferred.add(r.studentId);
    }
    const attempt=byAttempt.get(r.attemptId);
    const previous=latest.get(r.studentId);
    assertBackup(ids.has(r.studentId)&&r.sessionId===s.id&&attempt?.studentId===r.studentId&&
      (attempt.status==='graded_attempt'||(attempt.status==='annulled_attempt'&&r.supersededAt!==null))&&
      grades.includes(r.grade)&&between(r.recordedAt,attempt.endedAt,s.updatedAt)&&r.revision===(previous?.revision??0)+1&&
      (!previous||between(previous.supersededAt,previous.recordedAt,r.recordedAt))&&
      (r.supersededAt===null||between(r.supersededAt,r.recordedAt,s.updatedAt)),'недопустимая отметка или редакция');
    latest.set(r.studentId,r);
    if (r.supersededAt===null) active.set(r.studentId,r);
  }
  assertBackup([...ids].every((id)=>(s.attendance[id]==='graded')===active.has(id))&&
    [...active.values()].every((r)=>byAttempt.get(r.attemptId).resultId===r.id)&&
    s.attempts.every((a)=>a.resultId===null||(active.get(a.studentId)?.id===a.resultId&&active.get(a.studentId)?.attemptId===a.id)),
    'несогласованные действующие отметки');
  return latest;
}

function checkEvents(s,ids,byAttempt,latest) {
  const results=new Map(s.results.map((result)=>[result.id,result]));
  const issues=new Set(), marks=new Set(), annulled=new Set();
  assertBackup(indexed(s.events)&&s.events[0]?.type==='start'&&s.events[0].timestamp===s.createdAt,'повреждён журнал событий');
  for (const [index,e] of s.events.entries()) {
    const attempt=byAttempt.get(e.attemptId);
    assertBackup(e.sessionId===s.id&&between(e.timestamp,s.events[index-1]?.timestamp??s.createdAt,s.updatedAt)&&
      eventTypes.has(e.type)&&
      (e.studentId===undefined?!pupilEvents.includes(e.type):ids.has(e.studentId))&&
      (e.attemptId==null?!attemptEvents.includes(e.type):!!attempt)&&
      (!attempt||e.studentId===undefined||attempt.studentId===e.studentId)&&
      (e.resultId===undefined||results.has(e.resultId))&&
      (e.type!=='exhausted'||(e.studentId===undefined)===(e.attemptId==null)),'повреждён журнал событий');
    if (e.type==='issue') {
      assertBackup(!issues.has(e.attemptId)&&attempt.ticketId===e.ticketId&&attempt.startedAt===e.timestamp&&
        attempt.reason===e.reason,'повреждён журнал выдач');
      issues.add(e.attemptId);
    }
    if (e.type==='grade') {
      const result=results.get(e.resultId);
      assertBackup(issues.has(e.attemptId),'в журнале отсутствует выдача перед отметкой');
      assertBackup(!marks.has(e.resultId)&&result?.attemptId===e.attemptId&&
        result.studentId===e.studentId&&result.grade===e.value&&result.recordedAt===e.timestamp,'повреждён журнал отметок');
      marks.add(e.resultId);
    }
    if (e.type==='result_annulled') {
      const result=results.get(e.resultId);
      assertBackup(!annulled.has(e.attemptId)&&marks.has(e.resultId)&&attempt.status==='annulled_attempt'&&
        result.attemptId===e.attemptId&&result.studentId===e.studentId&&result.grade===e.prior&&
        result.supersededAt===e.timestamp&&latest.get(e.studentId)?.id===result.id&&
        s.attendance[e.studentId]==='annulled','повреждён журнал аннулирования');
      annulled.add(e.attemptId);
    }
  }
  assertBackup(issues.size===byAttempt.size&&marks.size===results.size&&
    annulled.size===s.attempts.filter((a)=>a.status==='annulled_attempt').length&&
    annulled.size===Object.values(s.attendance).filter((status)=>status==='annulled').length,
    'журнал должен содержать выдачу каждого сохранённого билета и запись каждой оценки и аннулирования');
}

function checkLesson(s,bank,ids) {
  const modern=s.segments!==undefined;
  const special=['calling','stopped'].includes(s.state);
  const specific=[...callEvents, 'preset_today','stop','segment','round'];
  if (!modern) {
    assertBackup(!special&&s.settings.delivery===undefined&&!Object.values(s.attendance).includes('today')&&
      ['candidateId','lastSkip','round','stop'].every(key=>s[key]===undefined)&&
      !s.events.some(e=>specific.includes(e.type)),'не заданы параметры отрезка');
    return;
  }
  const mode=s.settings.delivery;
  assertBackup(['call','auto'].includes(mode)&&Array.isArray(s.segments)&&s.segments.length,'неизвестный режим выдачи');
  for (const [i,p] of s.segments.entries()) {
    assertBackup(p&&(p.continuation===undefined||i>0&&p.continuation===true)&&
      (p.quick===undefined||p.quick===true&&p.continuation===true&&p.target===1&&p.minutes===null),
      'неверное продолжение опроса');
    assertBackup(p&&natural(p.capacity)&&p.capacity>0&&p.target!==undefined&&p.minutes!==undefined&&
      natural(p.first)&&between(p.first,s.segments[i-1]?.first??0,s.usedTicketIds.length)&&
      !planError(p,p.capacity,bank.tickets.length-p.first)&&between(p.spent,0,Number.MAX_SAFE_INTEGER)&&
      typeof p.accurate==='boolean','неверные границы или лимит отрезка');
  }
  const first=s.segments[0];
  assertBackup(!planError(s.settings,first.capacity,bank.tickets.length)&&
    (s.settings.target??null)===first.target&&(s.settings.minutes??null)===first.minutes,
    'некорректные исходные ограничения');
  const skips=new Map(),undone=new Set();
  const positions=new Map(s.usedTicketIds.map((id,i)=>[id,i+1]));
  const limits=s.events.filter(e=>e.type==='segment');
  const preset=new Set(),held=new Set();
  const migrated=limits[0]?.index===0;
  assertBackup(migrated?mode==='auto':first.first===0,'неверная начальная граница');
  let boundary=migrated?-1:0,issues=0,lastCall=null;
  for (const [index,e] of s.events.entries()) {
    if (e.type==='preset_today') {
      assertBackup(index===preset.size+1&&e.timestamp===s.createdAt&&ids.has(e.studentId)&&
        !preset.has(e.studentId)&&e.attemptId===undefined&&e.resultId===undefined&&e.ticketId===undefined,
      'некорректная предварительная отметка «Не сегодня»');
      preset.add(e.studentId);
      held.add(e.studentId);
      continue;
    }
    if (held.has(e.studentId)) {
      assertBackup(e.type==='arrive'&&e.prior==='today'&&e.value==='waiting','ученик не возвращён из «Не сегодня»');
      held.delete(e.studentId);
    }
    if (e.type==='issue') {
      const position=positions.get(e.ticketId);
      assertBackup(position>issues&&position>(s.segments[boundary]?.first??0),'нарушен порядок выдач');
      issues=position;
      lastCall=null;
    }
    if (!specific.includes(e.type)) continue;
    assertBackup(e.attemptId===undefined&&e.resultId===undefined&&e.ticketId===undefined&&
      (callEvents.includes(e.type)?mode==='call':e.studentId===undefined),'неверная ссылка события отрезка');
    if (e.type==='call') lastCall=e.studentId;
    if (e.type==='skip') {
      assertBackup(lastCall===e.studentId&&skipTypes.includes(e.reason)&&waiting.includes(e.prior),'неверный пропуск');
      skips.set(e.id,e);
      lastCall=null;
    }
    if (e.type==='skip_undone') {
      assertBackup(skips.get(e.skipId)?.studentId===e.studentId&&!undone.has(e.skipId),'неверная отмена пропуска');
      undone.add(e.skipId);
    }
    if (e.type==='segment') {
      boundary++;
      assertBackup(e.index===boundary&&s.segments[boundary]?.first===e.first&&e.first>=issues,'неверная граница отрезка');
    }
    if (e.type==='stop') assertBackup(['plan','time','round','empty'].includes(e.reason),'причина остановки неизвестна');
  }
  assertBackup(boundary===s.segments.length-1,'не хватает события начала отрезка');
  const candidate=s.candidateId;
  const stop=s.stop;
  assertBackup(Array.isArray(s.round)&&new Set(s.round).size===s.round.length&&
    s.round.every(id=>mode==='call'&&s.queue.includes(id)&&s.attendance[id]==='deferred')&&
    (candidate===null||mode==='call'&&ids.has(candidate)&&candidate===s.queue[0]&&lastCall===candidate)&&
    (s.state!=='calling'||candidate!==null&&!reached(s)&&s.usedTicketIds.length<bank.tickets.length)&&
    (s.state!=='stopped'||stop!==null)&&(!special||!s.currentStudentId&&!s.blocked)&&
    [...held].every(id=>s.attendance[id]==='today'),'несогласованная фаза вызова');
  for (const id of ids) if (s.attendance[id]==='today') {
    const event=s.events.findLast(e=>e.studentId===id&&['skip','arrive','skip_undone'].includes(e.type));
    assertBackup(held.has(id)||event?.type==='skip'&&event.reason==='today','пропуск без события');
  }
  if (s.lastSkip!==null) {
    const e=skips.get(s.lastSkip);
    assertBackup(e&&!undone.has(e.id)&&e===s.events.findLast(v=>['skip','issue','segment'].includes(v.type))&&
      s.attendance[e.studentId]===(e.reason==='postpone'?'deferred':e.reason),'невозможно вернуть предыдущего ученика');
  }
  if (stop!==null) assertBackup(['stopped','unfinished','paused'].includes(s.state)&&!s.currentStudentId&&!s.blocked&&
    (stop==='empty'?!s.queue.length:stop==='round'?s.queue.length&&s.queue.every(id=>s.round.includes(id)):
      ['plan','time'].includes(stop)&&reached(s)===stop),'неверная остановка');
  if (closed.includes(s.state)||s.state==='draft'||s.currentAttemptId||s.blocked)
    assertBackup(candidate===null&&s.lastSkip===null&&stop===null&&!s.round.length,'лишние данные вызова');
  if (s.state==='draft') assertBackup(s.segments.length===1&&!segment(s).spent&&!segment(s).first&&!s.events.some(e=>e.type!=='preset_today'&&specific.includes(e.type)),'в черновике уже идёт отсчёт');
}

export function checkSession(s,bank) {
  assertBackup(bank&&s.bankVersion===bank.version&&s.bankId===bank.id&&validRoster(s.classSnapshot)&&nonempty(s.classId)&&
    nonempty(s.title)&&/^\d{4}-\d{2}-\d{2}$/.test(s.date)&&natural(s.revision)&&states.includes(s.state)&&
    Array.isArray(s.topics)&&s.topics.length&&s.topics.every((t)=>bank.topics.includes(t))&&
    s.settings&&(s.settings.distribution===undefined||validDistribution(s.settings.distribution))&&verifiedTiming(s.settings.reading,s.settings.answer)&&['full','short','number'].includes(s.settings.nameMode)&&
    time(s.createdAt)&&between(s.updatedAt,s.createdAt,Infinity)&&
    (closed.includes(s.state)?between(s.endedAt,s.createdAt,s.updatedAt):s.endedAt===null)&&typeof s.blocked==='boolean',
    'неверный сеанс или ссылка на банк');

  const ids=keySet(s.classSnapshot.students);
  assertBackup(s.attendance&&Object.keys(s.attendance).length===ids.size&&[...ids].every((id)=>
    Object.hasOwn(s.attendance,id)&&statuses.includes(s.attendance[id]))&&Array.isArray(s.queue)&&
    new Set(s.queue).size===s.queue.length&&s.queue.every((id)=>ids.has(id)&&waiting.includes(s.attendance[id]))&&
    [...ids].every((id)=>!waiting.includes(s.attendance[id])||s.queue.includes(id)), 'несогласованная посещаемость или очередь');
  const byAttempt=checkAttempts(s,bank,ids);
  const latest=checkResults(s,ids,byAttempt);
  for (const a of s.attempts) {
    if (Object.hasOwn(a,'oge9')) assertBackup(validReview(s,bank,a),'повреждён разбор ответа ОГЭ № 9');
  }
  checkEvents(s,ids,byAttempt,latest);
  checkLesson(s,bank,ids);

  const current=byAttempt.get(s.currentAttemptId);
  const answering=[...ids].filter((id)=>s.attendance[id]==='answering');
  const prior=latest.get(s.currentStudentId);
  const hasCorrection=s.correction!==null;
  assertBackup(answering.length<2&&(answering[0]??null)===s.currentStudentId&&
    (s.currentAttemptId===null||current?.status==='answering'&&current.studentId===s.currentStudentId)&&
    (s.currentStudentId===null?(!current&&!hasCorrection):!!current!==hasCorrection)&&
    (!hasCorrection||(s.correction?.attemptId===prior?.attemptId&&prior?.supersededAt!=null&&
      s.correction.prior===prior.grade)), 'несогласованный текущий ответ или коррекция');

  if (s.state==='draft') assertBackup(!s.attempts.length&&!s.results.length&&!current&&!hasCorrection&&s.queue.length&&!s.blocked,'в черновике уже есть попытка');
  if (s.state==='active') assertBackup(current&&!s.blocked&&!hasCorrection,'активный сеанс без ответа');
  if (closed.includes(s.state)) assertBackup(!current&&!hasCorrection&&!s.blocked,'закрытый сеанс содержит текущий ответ или блокировку');
  if (['paused','unfinished'].includes(s.state)) assertBackup(current||hasCorrection||s.queue.length||s.stop||Object.values(s.attendance).includes('today'),'нет отвечающих или ожидающих');
  const lastExhaustion=s.events.findLast((event)=>['exhausted','replacement_withdrawn','complete',...closed].includes(event.type));
  assertBackup(s.blocked===(lastExhaustion?.type==='exhausted'),'несогласованный статус исчерпания');
  if (s.blocked) assertBackup(['paused','unfinished'].includes(s.state)&&s.usedTicketIds.length===bank.tickets.length&&
    (!current||lastExhaustion.attemptId===current.id),'несогласованное исчерпание банка');
}
