import {responseDate} from './rotation.js';
export {responseDate};
import {attendanceCounts,segment,countSegment,deliveryText,skipTypes} from './lesson.js';
import {causes,currentResult,isLive,recoverableGrade} from './session.js';
import {sortNames} from './roster.js';
import {labels} from './ui.js';
import {combineBanks,sealBank} from './bank.js';
import {chapterRange,sessionContext} from './bank-context.js';
import {numberStudents,studentLabels,studentMatch} from './student-names.js';
import {assertBackup,checkSession,indexed,natural,normalizeLegacySession,time,validRoster} from './session-validation.js';

// Объединяем переименованные классы по ID. Если список удалён, в истории
// остаётся последнее название из снимка, в том числе для одноимённых классов.
export function historyClasses(sessions,classes) {
  const current=new Map(classes.map(c=>[c.id,c]));
  const latest=new Map();
  for (const s of sessions) {
    const prev=latest.get(s.classId);
    if (!prev||s.createdAt>prev.createdAt) latest.set(s.classId,s);
  }
  const items=Array.from(latest,([id,s])=>{
    const group=current.get(id);
    const label=group?.name??s.classSnapshot.name;
    return [id,label+(group?.archived?' · архив':group?'':' · из истории')];
  }).sort(([a,x],[b,y])=>x.localeCompare(y,'ru',{numeric:true})||a.localeCompare(b));
  const counts=new Map();
  return items.map(([id,label],i)=>{
    const n=(counts.get(label)??0)+1;
    counts.set(label,n);
    return [id,n>1||label===items[i+1]?.[1]?label+' · № '+n:label];
  });
}

export function filterHistory(sessions,{classId,subject,from,to},subjectOf) {
  return sessions.filter(s=>(!classId||s.classId===classId)&&(!subject||subjectOf(s)===subject)&&
    (!from||s.date>=from)&&(!to||s.date<=to));
}

export function calculate(s) {
  const marks=s.results.filter((r)=>r.supersededAt===null);
  const statuses=Object.values(s.attendance);
  const distribution=Object.fromEntries([2,3,4,5].map((n)=>[n,marks.filter((r)=>r.grade===n).length]));
  const checked=marks.length;
  const {absent,present,left,waiting,today}=attendanceCounts(s);
  const issued=s.usedTicketIds.length;
  const replaced=s.events.filter((e)=>e.type==='replace');
  const times=marks.map((r)=>s.attempts.find((a)=>a.id===r.attemptId)).filter((a)=>a?.accurate && a.status==='graded_attempt');
  const undone=new Set(s.events.filter(e=>e.type==='skip_undone').map(e=>e.skipId));
  const skips=s.events.filter(e=>e.type==='skip'&&!undone.has(e.id));
  const part=segment(s);
  const fact=countSegment(s);
  const activeMs=part?.accurate?part.spent:null;
  return {left,waiting,today,interrupted:s.attempts.filter(a=>a.status==='interrupted').length,
    calls:s.events.filter(e=>e.type==='call').length,skips:skips.length,
    byAction:Object.fromEntries(skipTypes.map(t=>[t,skips.filter(e=>e.reason===t).length])),
    after:s.events.filter(e=>e.type==='defer').length,fact,activeMs,
    perMark:fact&&activeMs!==null?activeMs/fact:null,
    checked,absent,present,ungraded:present-checked,deferred:statuses.filter((n)=>n==='deferred').length,
    distribution,issued,replaced:replaced.length,ratio:issued?replaced.length/issued:null,
    replacementReasons:Object.fromEntries(Object.keys(causes).map((reason)=>[reason,replaced.filter((e)=>e.reason===reason).length])),
    mean:checked?marks.reduce((sum,r)=>sum+r.grade,0)/checked:null,
    success:checked?(checked-distribution[2])/checked:null,
    quality:checked?(distribution[4]+distribution[5])/checked:null,
    answerMean:times.length?times.reduce((sum,a)=>sum+a.answerMs,0)/times.length:null,
    answerCount:times.length};
}
function callPositions(session) {
  const pupilsByTicket=new Map(session.attempts.map((attempt)=>[attempt.ticketId,attempt.studentId]));
  // The ticket pool preserves issue order even when the pupil's records have been removed.
  const erasedByTicket=new Map(session.events.filter((event)=>event.type==='result_purged')
    .flatMap((event)=>event.ticketIds.map((ticketId)=>[ticketId,event.id])));
  const positions=new Map(), seenErased=new Set();
  let called=0;
  for (const ticketId of session.usedTicketIds) {
    const studentId=pupilsByTicket.get(ticketId);
    if (studentId!==undefined&&!positions.has(studentId)) positions.set(studentId,++called);
    const erased=erasedByTicket.get(ticketId);
    if (erased!==undefined&&!seenErased.has(erased)) {
      seenErased.add(erased);
      called++;
    }
  }
  return positions;
}
export function rowsFor(s,bank,order='name',query='',period='all') {
  const students=numberStudents(s.classSnapshot.students);
  const names=studentLabels(students,'full',{includeShortMatches:true});
  const positions=callPositions(s);
  return students.filter(studentMatch(query))
    .sort(order==='name'?sortNames:(a,b)=>(positions.get(a.id)??Infinity)-(positions.get(b.id)??Infinity)||sortNames(a,b))
    .map((student)=>{
      const attempts=s.attempts.filter((a)=>a.studentId===student.id);
      const result=currentResult(s,student.id);
      const last=attempts.find((a)=>a.id===result?.attemptId)??attempts.at(-1);
      const index=result?s.usedTicketIds.indexOf(last.ticketId):-1;
      const part=index<0?0:(s.segments?.findLastIndex(p=>p.first<=index)??-1)+1;
      const day=result?responseDate(last.endedAt):'';
      const revised=result&&s.results.some(r=>r.id!==result.id&&r.attemptId===last.id);
      return {student,name:names.get(student.id),attempts,result,part,day,corrected:revised?responseDate(result.recordedAt):'',status:(s.correction&&s.currentStudentId===student.id)||recoverableGrade(s,student.id)?'correction':
          s.state==='completed'&&s.attendance[student.id]==='waiting'?'unasked':s.attendance[student.id],position:positions.get(student.id),
        number:bank.tickets.find((t)=>t.id===last?.ticketId)?.number,
        seconds:last?.answerMs===undefined?null:Math.round(last.answerMs/1000),
        replacements:attempts.filter((a)=>a.status==='replaced').length};
    }).filter(r=>{
      if (period==='all') return true;
      if (!r.result) return false;
      if (period==='graded') return true;
      if (period==='latest') return r.part>0&&r.part===s.segments?.length;
      return !!period&&r.day===period;
    });
}
function bankExportFields(s,bank) {
  const {subject,topic,work,chapters,version,reading,answer,final}=sessionContext(s,bank);
  return [['Предмет',subject],['Тема банка',topic],['Произведение',work],['Главы',final?'I–XIV':chapterRange(chapters)],
    ['Версия банка',version],['Ознакомление, с',reading],['Лимит ответа, с',answer],
    ...(final?[['ID банка',bank.id],['SHA-256 банка',bank.hash]]:[])];
}

export function lessonFields(s,m=calculate(s)) {
  const p=segment(s);
  const seconds=ms=>ms===null?'—':Math.round(ms/1000);
  const distribution=s.settings.distribution;
  return [['Выдача',deliveryText(s)],['Распределение',distribution?.mode==='balanced'?'Равномерно':'Случайно'],
    ...(distribution?.mode==='balanced'?[['Учитывать с',distribution.since]]:[]),
    ['Не сегодня до начала',s.events.filter(e=>e.type==='preset_today').length],['План отрезка',p?p.target??'Весь класс':'—'],
    ['Лимит, мин',p?p.minutes??'Без лимита':'—'],['Оценено за отрезок',m.fact??'—'],
    ['Активное время отрезка, с',seconds(m.activeMs)],['Секунд на оценку',seconds(m.perMark)],
    ['Вызовы до показа',m.calls],['Пропуски до показа',m.skips],['Отложить (S)',m.byAction.postpone],
    ['Отсутствует (A)',m.byAction.absent],['Не сегодня (D / N)',m.byAction.today],
    ['Отложения после выдачи',m.after],['Прерванные попытки',m.interrupted],['Ушли без оценки',m.left]];
}
export function gradeSheet(rows) {
  return [['ФИ','Отметка','Статус','Билет','Порядок вызова','Ответ, с','Замены','Дата ответа','Отрезок','Дата исправления','№ в классе'],
    ...rows.map(r=>[r.student.fullName,r.result?.grade??null,labels[r.status],r.number??'',r.position??null,
      r.seconds,r.replacements,r.day||(r.result?'Нет даты':''),r.part||null,r.corrected,r.student.number])];
}
export function tables(s,bank,order) {
  const rows=rowsFor(s,bank,order);
  const data=calculate(s);
  return {
    'Ведомость':gradeSheet(rows),
    'Сводка':[['Показатель','Значение'],
      ['Класс',s.classSnapshot.name],['Тема',s.title],['Дата',s.date],...bankExportFields(s,bank),
      ['Присутствовали',data.present],['Оценены (знаменатель среднего и долей)',data.checked],['Отсутствовали',data.absent],
      ['Не оценены',data.ungraded],['Отложены',data.deferred],['Средняя отметка',data.mean],
      ['Доля 3–5',data.success],['Доля 4–5',data.quality],['Выдано',data.issued],['Замены',data.replaced],
      ['Доля замен',data.ratio],['Среднее активное время, с',data.answerMean===null?null:data.answerMean/1000],
      ['Достоверные попытки (знаменатель времени)',data.answerCount],
      ...Object.entries(data.distribution).map(([grade,count])=>['Отметка '+grade,count]),
      ...Object.entries(data.replacementReasons).map(([reason,count])=>[causes[reason],count]),
      ...lessonFields(s,data),...(s.segments??[]).map((part,i)=>['Отрезок '+(i+1),
        countSegment(s,part)+' из '+(part.target??part.capacity)+' · '+(part.accurate?Math.round(part.spent/1000)+' с':'—')])],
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
export function resultsCsv(s,bank,[head,...students]) {
  const m=calculate(s);
  const metadata=[...bankExportFields(s,bank),...lessonFields(s,m),['Всего выдач',m.issued],
    ['Всего замен',m.replaced],['Оценено всего',m.checked],['Средняя отметка',m.mean]];
  const fields=(row,columns)=>[...row.slice(0,-1),...columns,row.at(-1)];
  const data=students.length?students:[Array(head.length).fill(null)];
  return csv([fields(head,metadata.map(([label])=>label)),
    ...data.map((row)=>fields(row,metadata.map(([,value])=>value)))]);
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
// Прежний валидатор не знает событие предварительного пропуска.
const needsV6=sessions=>sessions.some(s=>Array.isArray(s?.attempts)&&s.attempts.some(a=>a&&Object.hasOwn(a,'oge9')));
const needsV5=sessions=>sessions.some(s=>Array.isArray(s.events)&&s.events.some(e=>e?.type==='preset_today'));
export async function backup(payload,format='oralis-backup') {
  const banks=combineBanks(await Promise.all(payload.banks.map((bank)=>sealBank(bank))));
  const byKey=new Map(banks.map((bank)=>[bank.key,bank]));
  const sessions=payload.sessions.map((session)=>normalizeLegacySession(session,byKey.get(session.bankKey)));
  const context=format==='oralis-session'&&sessions.length===1?
    sessionContext(sessions[0],byKey.get(sessions[0].bankKey)):undefined;
  return {format,version:needsV6(sessions)?6:needsV5(sessions)?5:4,exportedAt:new Date().toISOString(),classes:payload.classes,sessions,banks,
    ...(context?{context,summary:calculate(sessions[0])}:{})};
}

export async function parseBackup(text,knownBanks=[]) {
  const data=JSON.parse(text);
  assertBackup(['oralis-backup','oralis-session'].includes(data?.format)&&[1,2,3,4,5,6].includes(data.version)&&
    typeof data.exportedAt==='string'&&Number.isFinite(Date.parse(data.exportedAt)), 'неподдерживаемая версия резервной копии');
  assertBackup(indexed(data.classes)&&data.classes.every((r)=>validRoster(r)&&typeof r.archived==='boolean'&&
    natural(r.revision)&&time(r.updatedAt))&&indexed(data.banks,'key')&&indexed(data.sessions), 'повреждены разделы или повторяются ID');
  assertBackup(data.version===6||!needsV6(data.sessions),'для разбора ответа требуется формат 6');
  assertBackup(data.version>=5||!needsV5(data.sessions),'для предварительных пропусков требуется формат 5');
  const legacy=data.version===1;
  const banks=await Promise.all(data.banks.map((bank)=>sealBank(bank,{allowLegacy:legacy})));
  combineBanks(knownBanks,banks);
  const byKey=new Map(banks.map((b)=>[b.key,b]));
  const sessions=legacy?data.sessions.map((session)=>normalizeLegacySession(session,byKey.get(session.bankKey))):data.sessions;
  for (const s of sessions) checkSession(s,byKey.get(s.bankKey));
  assertBackup(sessions.filter(isLive).length<=1,'найдено несколько активных сеансов');
  assertBackup(data.format!=='oralis-session'||sessions.length===1,'ожидался один сеанс');
  return {format:data.format,version:data.version,exportedAt:data.exportedAt,classes:data.classes,sessions,banks};
}
