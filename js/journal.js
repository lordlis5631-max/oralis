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

export function journalEntries(session) {
  if (session.state==='cancelled'||session.state==='draft'||!session.results.length) return [];
  const attempts=new Map(session.attempts.map(a=>[a.id,a]));
  const confirmed=new Map(session.results.filter(r=>r.inJournal).map(r=>[r.studentId,r]));
  const students=numberStudents(session.classSnapshot.students);
  const names=studentLabels(students,'full',{includeShortMatches:true});
  const byId=new Map(students.map(s=>[s.id,s]));
  const entries=[];
  for (const result of session.results) {
    if (result.supersededAt!==null) continue;
    const attempt=attempts.get(result.attemptId);
    if (!attempt||attempt.resultId!==result.id) continue;
    const day=responseDate(attempt.endedAt);
    const student=byId.get(result.studentId);
    const previous=confirmed.get(result.studentId);
    entries.push({session,result,student,name:names.get(student.id),day,previous,
      status:journalStatus(result,previous),locked:isLive(session)});
  }
  return entries.sort((a,b)=>sortNames(a.student,b.student)||a.student.number-b.student.number);
}

export function journalSelection(entries,{day,classId,mode}) {
  const corrections=entries.filter(e=>e.status==='changed');
  const base=mode==='changed'?corrections:entries.filter(e=>day&&e.day===day);
  const available=new Set(base.map(e=>e.session.classId));
  const selected=classId?base.filter(e=>e.session.classId===classId):base;
  const pending=selected.filter(e=>e.status!=='done');
  return {available,total:selected.length,done:selected.length-pending.length,
    changes:corrections.length,rows:mode==='pending'?pending:selected};
}

export function setTransferred(session,expected,checked) {
  const stale='Ведомость изменилась. Обновите страницу и сверьте отметку.';
  if (!session||session.id!==expected.session.id||session.revision!==expected.session.revision||
      typeof checked!=='boolean') throw new Error(stale);
  if (isLive(session)) throw new Error('Сначала сохраните или завершите проверочную.');
  const entry=journalEntries(session).find(e=>e.result.id===expected.result.id);
  if (!entry||entry.result.grade!==expected.result.grade||entry.student.id!==expected.student.id||
      entry.previous?.id!==expected.previous?.id||entry.day!==expected.day) throw new Error(stale);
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
