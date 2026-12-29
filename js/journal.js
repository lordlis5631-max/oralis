import {isLive} from './session.js';
import {responseDate} from './rotation.js';
import {sortNames} from './roster.js';
import {numberStudents,studentLabels} from './student-names.js';

// Флажок относится к конкретной редакции в конкретной проверочной.
// При возврате исходной оценки в той же попытке расхождения уже нет.
export function journalStatus(result,previous) {
  if (!previous) return 'pending';
  return previous.grade===result.grade&&previous.attemptId===result.attemptId?'done':'changed';
}

function records(session) {
  if (session.state==='cancelled'||session.state==='draft'||!session.results.length) return [];
  const attempts=new Map(session.attempts.map(a=>[a.id,a]));
  const confirmed=new Map(session.results.filter(r=>r.inJournal).map(r=>[r.studentId,r]));
  const entries=[];
  for (const result of session.results) {
    if (result.supersededAt!==null) continue;
    const attempt=attempts.get(result.attemptId);
    if (!attempt||attempt.resultId!==result.id) continue;
    const day=responseDate(attempt.endedAt);
    const previous=confirmed.get(result.studentId);
    entries.push({session,result,day,previous,status:journalStatus(result,previous),locked:isLive(session)});
  }
  return entries;
}

export function journalEntries(session) {
  const entries=records(session);
  if (!entries.length) return entries;
  const students=numberStudents(session.classSnapshot.students);
  const names=studentLabels(students,'full',{includeShortMatches:true});
  const byId=new Map(students.map(s=>[s.id,s]));
  for (const entry of entries) {
    entry.student=byId.get(entry.result.studentId);
    entry.name=names.get(entry.result.studentId);
  }
  return entries.sort((a,b)=>sortNames(a.student,b.student)||a.student.number-b.student.number);
}

export function validDay(day) {
  return typeof day==='string'&&/^[1-9]\d{3}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&
    new Date(day).toISOString().slice(0,10)===day;
}

export function daySummary(sessions,day,since) {
  const works=new Set(),classes=new Set();
  let total=0,done=0,earlier=0;
  for (const session of sessions) {
    for (const entry of records(session)) {
      if (!entry.day) continue;
      if (entry.day===day) {
        works.add(session.id);
        classes.add(session.classId);
        total++;
        if (entry.status==='done') done++;
      } else if (entry.day<day&&entry.day>=since&&entry.status!=='done') earlier++;
    }
  }
  return {works:works.size,classes:classes.size,total,done,earlier};
}

export function adjacentDays(entries,day,classId) {
  let before='',after='';
  for (const e of entries) {
    if (!e.day||!day||(classId&&e.session.classId!==classId)) continue;
    if (e.day<day&&e.day>before) before=e.day;
    if (e.day>day&&(!after||e.day<after)) after=e.day;
  }
  return {before,after};
}

export function journalSelection(entries,{day,classId,mode,from,to}) {
  const corrections=entries.filter(e=>e.status==='changed');
  const period=mode==='period';
  const invalid=period&&(!validDay(from)||!validDay(to)||from>to);
  const base=mode==='changed'?corrections:period?
    (invalid?[]:entries.filter(e=>e.day>=from&&e.day<=to)):entries.filter(e=>day&&e.day===day);
  const available=new Set(base.map(e=>e.session.classId));
  const selected=classId?base.filter(e=>e.session.classId===classId):base;
  const pending=selected.filter(e=>e.status!=='done');
  return {available,total:selected.length,done:selected.length-pending.length,invalid,
    changes:corrections.length,rows:mode==='pending'||period?pending:selected};
}

function checkedEntry(session,expected) {
  const stale='Ведомость изменилась. Обновите страницу и сверьте отметку.';
  if (!session||session.id!==expected.session.id||session.revision!==expected.session.revision) throw new Error(stale);
  if (isLive(session)) throw new Error('Сначала сохраните или завершите проверочную.');
  const entry=journalEntries(session).find(e=>e.result.id===expected.result.id);
  if (!entry||entry.result.grade!==expected.result.grade||entry.student.id!==expected.student.id||
      entry.previous?.id!==expected.previous?.id||entry.day!==expected.day) throw new Error(stale);
  return entry;
}

export function setTransferred(session,expected,checked) {
  const entry=checkedEntry(session,expected);
  if (typeof checked!=='boolean') throw new Error('Выберите состояние переноса.');
  if ((entry.status==='done')===checked) return session;
  const next=structuredClone(session);
  for (const result of next.results) {
    if (result.studentId!==entry.student.id) continue;
    delete result.inJournal;
    if (checked&&result.id===entry.result.id) result.inJournal=true;
  }
  // Не меняем время урока, сортировку истории и журнал событий опроса.
  next.revision++;
  delete next.lastOperation;
  return next;
}

// Возвращаем ровно тот флажок, который стоял до подтверждения, включая
// старую редакцию исправленной оценки. Остальные данные берём из текущей БД.
export function undoTransfer(session,expected,priorId) {
  const entry=checkedEntry(session,expected);
  const next=setTransferred(session,entry,false);
  if (next===session) throw new Error('Перенос уже отменён.');
  if (priorId!==undefined) {
    const prior=next.results.find(r=>r.id===priorId&&r.studentId===entry.student.id&&r.supersededAt!==null);
    if (!prior) throw new Error('Не найдена прежняя отметка в журнале.');
    prior.inJournal=true;
  }
  return next;
}
