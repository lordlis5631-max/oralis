import {causes,currentResult,isLive} from './session.js';
import {sortNames} from './roster.js';
import {labels} from './ui.js';
import {validateBank,verifiedTiming} from './bank.js';
import {schema} from './storage.js';

export function calculate(s) {
  const marks=s.results.filter((r)=>r.supersededAt===null);
  const statuses=Object.values(s.attendance);
  const distribution=Object.fromEntries([2,3,4,5].map((n)=>[n,marks.filter((r)=>r.grade===n).length]));
  const checked=marks.length;
  const absent=statuses.filter((n)=>n==='absent').length;
  const present=statuses.length-absent;
  const issued=s.attempts.length;
  const replaced=s.events.filter((e)=>e.type==='replace');
  const times=marks.map((r)=>s.attempts.find((a)=>a.id===r.attemptId)).filter((a)=>a?.accurate && a.status==='graded_attempt');
  return {checked,absent,present,ungraded:present-checked,deferred:statuses.filter((n)=>n==='deferred').length,
    distribution,issued,replaced:replaced.length,ratio:issued?replaced.length/issued:null,
    replacementReasons:Object.fromEntries(Object.keys(causes).map((reason)=>[reason,replaced.filter((e)=>e.reason===reason).length])),
    mean:checked?marks.reduce((sum,r)=>sum+r.grade,0)/checked:null,
    success:checked?(checked-distribution[2])/checked:null,
    quality:checked?(distribution[4]+distribution[5])/checked:null,
    answerMean:times.length?times.reduce((sum,a)=>sum+a.answerMs,0)/times.length:null,
    answerCount:times.length};
}
export function rowsFor(s,bank,order='name',query='') {
  const positions=new Map();
  for (const a of s.attempts) if (!positions.has(a.studentId)) positions.set(a.studentId,positions.size+1);
  const needle=query.trim().toLocaleLowerCase('ru');
  return s.classSnapshot.students.filter((p)=>p.fullName.toLocaleLowerCase('ru').includes(needle))
    .sort(order==='name'?sortNames:(a,b)=>(positions.get(a.id)??Infinity)-(positions.get(b.id)??Infinity)||sortNames(a,b))
    .map((student)=>{
      const attempts=s.attempts.filter((a)=>a.studentId===student.id);
      const result=currentResult(s,student.id);
      const last=attempts.find((a)=>a.id===result?.attemptId)??attempts.at(-1);
      return {student,attempts,result,status:s.attendance[student.id],position:positions.get(student.id),
        number:bank.tickets.find((t)=>t.id===last?.ticketId)?.number,
        seconds:last?.answerMs===undefined?null:Math.round(last.answerMs/1000),
        replacements:attempts.filter((a)=>a.status==='replaced').length};
    });
}
export function tables(s,bank,order) {
  const rows=rowsFor(s,bank,order);
  const data=calculate(s);
  return {
    'Ведомость':[['ФИ','Отметка','Статус','Билет','Порядок вызова','Ответ, с','Замены'],
      ...rows.map((r)=>[r.student.fullName,r.result?.grade??null,labels[r.status],r.number??'',r.position??null,r.seconds,r.replacements])],
    'Сводка':[['Показатель','Значение'],
      ['Класс',s.classSnapshot.name],['Тема',s.title],['Дата',s.date],['Версия банка',bank.version],
      ['Присутствовали',data.present],['Оценены (знаменатель среднего и долей)',data.checked],['Отсутствовали',data.absent],
      ['Не оценены',data.ungraded],['Отложены',data.deferred],['Средняя отметка',data.mean],
      ['Доля 3–5',data.success],['Доля 4–5',data.quality],['Выдано',data.issued],['Замены',data.replaced],
      ['Доля замен',data.ratio],['Среднее активное время, с',data.answerMean===null?null:data.answerMean/1000],
      ['Достоверные попытки (знаменатель времени)',data.answerCount],
      ...Object.entries(data.distribution).map(([grade,count])=>['Отметка '+grade,count]),
      ...Object.entries(data.replacementReasons).map(([reason,count])=>[causes[reason],count])],
    'Попытки':[['ФИ','Билет','Состояние','Причина выдачи','Ознакомление, мс','Ответ, мс','Пауза, мс'],
      ...s.attempts.map((a)=>[s.classSnapshot.students.find((p)=>p.id===a.studentId)?.fullName??'',
        bank.tickets.find((t)=>t.id===a.ticketId)?.number??'',labels[a.status]??a.status,causes[a.reason]??a.reason,
        a.readingMs??null,a.answerMs??null,a.pausedMs??null])]
  };
}
export function csv(rows) {
  return '\uFEFF'+rows.map((cells)=>cells.map((cell)=>{
    let value=String(cell??'');
    if (typeof cell==='string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(value)) value="'"+value;
    return '"'+value.replaceAll('"','""')+'"';
  }).join(';')).join('\r\n')+'\r\n';
}
export function download(data,name,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
export function backup(payload,format='oralis-backup') {
  return {format,version:schema,exportedAt:new Date().toISOString(),...payload};
}
const nonempty=(x)=>typeof x==='string'&&x.trim()!=='';
const natural=(x)=>Number.isInteger(x)&&x>=0;
const time=(x)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const grades=[2,3,4,5];
const statuses=['waiting','deferred','answering','graded','absent','left_ungraded'];
const states=['draft','active','paused','unfinished','completed','cancelled'];
const attempts=['answering','replaced','deferred','interrupted','graded_attempt'];
const keySet=(items,key='id')=>new Set(items.map((item)=>item?.[key]));
const indexed=(items,key='id')=>Array.isArray(items)&&items.every((item)=>nonempty(item?.[key]))&&keySet(items,key).size===items.length;
function assert(ok,detail) {if(!ok) throw new Error('Копия: '+detail+'.');}
function person(p) {return nonempty(p.fullName)&&typeof p.displayName==='string'&&typeof p.active==='boolean';}
function roster(s) {return nonempty(s.name)&&indexed(s.students)&&s.students.every(person);}
function checkClock(c) {
  return c && ['reading','answer','spent','paused','extra'].every((key)=>time(c[key]))&&
    c.spent<=c.reading+c.answer+c.extra&&verifiedTiming(c.reading/1000,c.answer/1000);
}
function checkSession(s,banks) {
  const bank=banks.get(s.bankKey);
  assert(bank&&s.bankVersion===bank.version&&s.bankId===bank.id&&roster(s.classSnapshot)&&nonempty(s.classId)&&
    nonempty(s.title)&&/^\d{4}-\d{2}-\d{2}$/.test(s.date)&&natural(s.revision)&&states.includes(s.state)&&
    Array.isArray(s.topics)&&s.topics.length&&s.topics.every((t)=>bank.topics.includes(t))&&
    s.settings&&verifiedTiming(s.settings.reading,s.settings.answer)&&['full','short','number'].includes(s.settings.nameMode)&&
    time(s.createdAt)&&time(s.updatedAt)&&(s.endedAt===null||time(s.endedAt))&&typeof s.blocked==='boolean', 'неверный сеанс или ссылка на банк');
  const ids=keySet(s.classSnapshot.students);
  assert(s.attendance&&Object.keys(s.attendance).length===ids.size&&[...ids].every((id)=>Object.hasOwn(s.attendance,id)&&statuses.includes(s.attendance[id]))&&
    Array.isArray(s.queue)&&new Set(s.queue).size===s.queue.length&&s.queue.every((id)=>ids.has(id)&&['waiting','deferred'].includes(s.attendance[id]))&&
    [...ids].every((id)=>!['waiting','deferred'].includes(s.attendance[id])||s.queue.includes(id)), 'несогласованная посещаемость или очередь');
  const tickets=keySet(bank.tickets);
  assert(indexed(s.attempts)&&Array.isArray(s.usedTicketIds)&&new Set(s.usedTicketIds).size===s.usedTicketIds.length&&
    s.usedTicketIds.length===s.attempts.length&&s.attempts.every((a,i)=>a.ticketId===s.usedTicketIds[i]&&tickets.has(a.ticketId)&&
      ids.has(a.studentId)&&a.bankVersion===bank.version&&attempts.includes(a.status)&&checkClock(a.clock)&&time(a.startedAt)&&
      (a.endedAt===null||time(a.endedAt))&&(a.pauseStartedAt===null||time(a.pauseStartedAt))&&typeof a.accurate==='boolean'&&
      (a.status==='answering'?a.endedAt===null:time(a.endedAt)&&['readingMs','answerMs','pausedMs','remainingMs'].every((key)=>time(a[key])))&&
      nonempty(a.reason)), 'недопустимые или повторные попытки');
  const byAttempt=new Map(s.attempts.map((a)=>[a.id,a]));
  assert(indexed(s.results)&&s.results.every((r)=>ids.has(r.studentId)&&r.sessionId===s.id&&
    byAttempt.get(r.attemptId)?.studentId===r.studentId&&grades.includes(r.grade)&&time(r.recordedAt)&&
    (r.supersededAt===null||time(r.supersededAt))&&natural(r.revision)&&r.revision>0), 'недопустимая отметка');
  const active=s.results.filter((r)=>r.supersededAt===null);
  const grading=keySet(active,'studentId');
  assert(grading.size===active.length&&[...ids].every((id)=>(s.attendance[id]==='graded')===grading.has(id))&&
    active.every((r)=>byAttempt.get(r.attemptId).resultId===r.id)&&s.attempts.every((a)=>
      a.resultId===null||active.some((r)=>r.id===a.resultId&&r.attemptId===a.id)), 'несогласованные действующие отметки');
  const answering=[...ids].filter((id)=>s.attendance[id]==='answering');
  assert(answering.length<2&&(answering[0]??null)===s.currentStudentId&&
    (s.currentAttemptId===null||byAttempt.get(s.currentAttemptId)?.studentId===s.currentStudentId)&&
    s.attempts.filter((a)=>a.status==='answering').every((a)=>a.id===s.currentAttemptId)&&
    (!s.currentAttemptId||byAttempt.get(s.currentAttemptId).status==='answering')&&
    (!s.correction||(s.currentAttemptId===null&&byAttempt.get(s.correction.attemptId)?.studentId===s.currentStudentId&&grades.includes(s.correction.prior)))&&
    (s.currentStudentId===null||s.currentAttemptId!==null||s.correction), 'несогласованный текущий ответ');
  assert(indexed(s.events)&&s.events.every((e)=>e.sessionId===s.id && time(e.timestamp)&&nonempty(e.type)&&
    (e.studentId===undefined||ids.has(e.studentId))&&(e.attemptId==null||byAttempt.has(e.attemptId))), 'повреждён журнал событий');
}
export function parseBackup(text) {
  const data=JSON.parse(text);
  assert(['oralis-backup','oralis-session'].includes(data?.format)&&data.version===schema&&
    typeof data.exportedAt==='string'&&Number.isFinite(Date.parse(data.exportedAt)),'неподдерживаемая версия резервной копии');
  assert(indexed(data.classes)&&data.classes.every((r)=>roster(r)&&typeof r.archived==='boolean'&&natural(r.revision)&&time(r.updatedAt))&&
    indexed(data.banks,'key')&&indexed(data.sessions), 'повреждены разделы или повторяются ID');
  for (const b of data.banks) {
    validateBank(b);
    assert(typeof b.hash==='string'&&/^[a-f0-9]{64}$/.test(b.hash)&&b.key===b.id+'@'+b.version+'#'+b.hash, 'недопустимый идентификатор банка');
  }
  const byKey=new Map(data.banks.map((b)=>[b.key,b]));
  for (const s of data.sessions) checkSession(s,byKey);
  assert(data.sessions.filter(isLive).length<=1,'найдено несколько активных сеансов');
  assert(data.format!=='oralis-session'||data.sessions.length===1,'ожидался один сеанс');
  return data;
}

