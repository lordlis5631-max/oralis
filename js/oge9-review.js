// Рубрика 1 действует только для проверенного снимка ОГЭ № 9 v1.0.0.
// Строка — позиция в билете. Столбцы — независимые критерии по 1 баллу.
const snapshot='ca4785c3733b11b9c7eee9ce2b143916cb443f2d4aaf130090ec84437ee2e45e';
export const skills=['Исходный вид связи','Преобразование'];
export const emptyMarks=()=>Array.from({length:3},()=>[null,null]);

function ticketFor(s,bank,a) {
  if (!a||bank?.id!=='ru-8-oge-9'||bank.snapshotHash!==snapshot||bank.version!=='1.0.0'||
      s.bankKey!==bank.key||s.bankId!==bank.id||s.bankVersion!==bank.version||a.bankVersion!==bank.version) return;
  const ticket=bank.tickets.find(t=>t.id===a.ticketId);
  if (ticket?.blocks[0].items?.length===3) return ticket;
}

function validMarks(marks) {
  const tuple=(values,n,test)=>Array.isArray(values)&&values.length===n&&Object.keys(values).length===n&&
    Array.from(values).every(test);
  return tuple(marks,3,pair=>tuple(pair,2,n=>n===null||n===0||n===1));
}

export function scoreMarks(marks) {
  const checked=marks.flat().filter(n=>n!==null);
  const points=checked.reduce((a,b)=>a+b,0);
  return {checked:checked.length,points,grade:checked.length===6?Math.max(2,Math.min(5,points)):null};
}

// После изменения оценки сохраняем прежний разбор до явной сверки.
export function validReview(s,bank,a) {
  const v=a.oge9;
  return !!v&&Object.keys(v).length===5&&v.version===1&&v.attemptId===a.id&&v.ticketId===a.ticketId&&
    ['graded_attempt','annulled_attempt'].includes(a.status)&&!!ticketFor(s,bank,a)&&
    s.results.some(r=>r.id===v.resultId&&r.attemptId===a.id&&r.studentId===a.studentId)&&
    validMarks(v.marks)&&scoreMarks(v.marks).checked>0;
}

export function reviewTarget(s,bank,r) {
  if (bank?.id!=='ru-8-oge-9'||!r||r.supersededAt!==null||s.correction||!['completed','unfinished'].includes(s.state)) return;
  const a=s.attempts.find(x=>x.id===r.attemptId&&x.studentId===r.studentId&&x.resultId===r.id);
  if (a?.status!=='graded_attempt') return;
  const ticket=ticketFor(s,bank,a);
  if (ticket) return {ticket,review:a.oge9,pending:!!a.oge9&&a.oge9.resultId!==r.id};
}

export function setReview(s,bank,resultId,marks) {
  const r=s.results.find(x=>x.id===resultId);
  const target=reviewTarget(s,bank,r);
  if (!target) throw new Error('Ответ недоступен для разбора. Обновите ведомость.');
  if (!validMarks(marks)) throw new Error('Проверьте значения критериев.');
  const checked=scoreMarks(marks).checked;
  if (!checked&&!target.review) throw new Error('Отметьте хотя бы один критерий.');
  const next=structuredClone(s);
  const a=next.attempts.find(x=>x.id===r.attemptId);
  if (checked) a.oge9={version:1,resultId,attemptId:a.id,ticketId:a.ticketId,marks:structuredClone(marks)};
  else delete a.oge9;
  next.revision++;
  delete next.lastOperation;
  return next;
}

// Входные строки уже отфильтрованы по ученику, теме и периоду, новые сверху.
export function skillSummary(rows) {
  const reviewed=rows.filter(r=>r.marks);
  const pending=rows.filter(r=>r.pending);
  return {count:reviewed.length,pending,items:skills.map((name,i)=>{
    const works=[];
    let correct=0,total=0;
    for (const r of reviewed) {
      const values=r.marks.map(pair=>pair[i]).filter(x=>x!==null);
      if (!values.length) continue;
      const hits=values.filter(x=>x===1).length;
      works.push({work:r.work,day:r.day,ticket:r.ticket,correct:hits,total:values.length});
      correct+=hits;
      total+=values.length;
    }
    return {name,correct,total,works};
  })};
}
