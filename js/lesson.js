import {responseDate} from './rotation.js';

// Границы отрезков привязаны к неизменяемому порядку расхода билетов.
// Редактирование оценки и удаление попыток не сдвигают границы.
export const segment=s=>s.segments?.at(-1);
export const runningClock=s=>s.state==='active'||s.state==='calling';
export const delivery=s=>s.settings.delivery??'auto';
export const deliveryText=s=>delivery(s)==='call'?'Сначала вызвать':'Сразу открыть билет';
export const skipTypes=['postpone','absent','today'];
export function planError({target=null,minutes=null,delivery='call'},count,remaining) {
  if (!['call','auto'].includes(delivery)) return 'Выберите, как открыть билет.';
  if (!count) return 'Отметьте хотя бы одного присутствующего ученика.';
  if (target!==null&&(!Number.isSafeInteger(target)||target<1||target>count))
    return 'Укажите целое число учеников от 1 до '+count+'.';
  if (minutes!==null&&(!Number.isInteger(minutes)||minutes<1||minutes>120))
    return 'Укажите целое число минут от 1 до 120.';
  if ((target??count)>remaining) return 'Уникальных билетов меньше, чем участников.';
  return '';
}
export function newSegment({target=null,minutes=null},capacity,first=0) {
  return {target,minutes,capacity,first,spent:0,accurate:true};
}
// Открытие вкладки, восстановление таймера и правки в ведомости не меняют день урока.
export function lessonDay(s) {
  const event=s.events.findLast(e=>['call','resume','issue','skip','segment','stop','pause','unfinished','defer',
    'replace','round','grade'].includes(e.type));
  return responseDate(event?.timestamp??s.createdAt);
}
export function nextDay(s,now=Date.now()) {
  const day=lessonDay(s);
  return !!day&&day<responseDate(now);
}

export const canReturn=status=>['today','absent','left_ungraded'].includes(status);

// Порядок отметок в форме не влияет на порядок вызова. Возвращаемых добавляем
// по снимку класса после всех, кто уже ждал, в том числе после отложенных.
export function lessonQueue(s,{returnIds=[],absentIds=[],returnToday=false}) {
  const students=s.classSnapshot.students;
  if(!Array.isArray(returnIds)||!Array.isArray(absentIds)||typeof returnToday!=='boolean'||
      returnToday&&returnIds.length) throw new Error('Проверьте выбор учеников.');
  const selected=new Set(returnIds);
  const exclude=new Set(absentIds);
  const returned=students.filter(({id})=>canReturn(s.attendance[id])&&
    (returnToday?s.attendance[id]==='today':selected.has(id))).map(p=>p.id);
  const queue=s.queue.filter(id=>!exclude.has(id));
  if(!returnToday&&returned.length!==returnIds.length||s.queue.length-queue.length!==absentIds.length)
    throw new Error('Проверьте выбор учеников.');
  return {queue:queue.concat(returned),returned};
}

export function countSegment(s,part=segment(s)) {
  if (!part) return null;
  const next=s.segments[s.segments.indexOf(part)+1];
  const tickets=new Set(s.usedTicketIds.slice(part.first,next?.first));
  return new Set(s.attempts.filter(a=>a.resultId&&tickets.has(a.ticketId)).map(a=>a.studentId)).size;
}
export function remainingTime(s,elapsed=0) {
  const part=segment(s);
  return part?.minutes?Math.max(0,part.minutes*60000-part.spent-elapsed):null;
}
export function reached(s) {
  const part=segment(s);
  if (remainingTime(s)===0) return 'time';
  return part?.target&&countSegment(s)>=part.target?'plan':null;
}
export function attendanceCounts(s) {
  const statuses=Object.values(s.attendance);
  const count=key=>statuses.filter(v=>v===key).length;
  const absent=count('absent'),left=count('left_ungraded'),today=count('today');
  return {absent,left,today,present:statuses.length-absent,waiting:s.queue.length};
}
// Быстрое продление не подменяет обычный план следующего урока.
export const lessonPlan=s=>s.segments?.findLast(part=>!part.quick);
export function canAddOne(s,bank,now=Date.now()) {
  return s.stop==='plan'&&['stopped','paused'].includes(s.state)&&!nextDay(s,now)&&
    !s.currentStudentId&&!s.blocked&&s.queue.length>0&&s.usedTicketIds.length<bank.tickets.length;
}

// Граница урока — явный новый план. Продления в рамках занятия суммируются.
// Для старых записей без признака продолжения известна только последняя часть.
export function lessonSummary(s) {
  const parts=s.segments??[];
  const start=parts.findLastIndex(p=>!p.continuation);
  const lesson=parts.slice(Math.max(0,start));
  const used=new Set(s.usedTicketIds.slice(lesson[0]?.first??0));
  const answered=s.attempts.filter(a=>a.resultId&&used.has(a.ticketId)).length;
  const total=s.results.filter(r=>r.supersededAt===null).length;
  const spent=lesson.length&&lesson.every(p=>p.accurate)?lesson.reduce((ms,p)=>ms+p.spent,0):null;
  return {answered,total,size:s.classSnapshot.students.length,waiting:s.queue.length,spent};
}

export function lessonProgress(s) {
  const part=segment(s);
  const total=s.results.filter(r=>r.supersededAt===null).length;
  const {present,left,today,waiting}=attendanceCounts(s);
  return [
    part&&'За эту часть опроса '+countSegment(s)+(part.target?' из '+part.target:''),
    'За всю проверочную '+total+' из '+present,
    !['completed','cancelled'].includes(s.state)&&'В очереди '+waiting,
    left&&'Ушли без оценки '+left,today&&'Не сегодня '+today
  ].filter(Boolean).join(' · ');
}
export function duration(seconds) {
  const n=Math.round(seconds);
  return n>=60?Math.floor(n/60)+' мин'+(n%60?' '+n%60+' с':''):n+' с';
}
export function forecast(sessions,classId,bankKey,{reading,answer},count) {
  const times=[];
  for (const s of sessions) {
    if (s.state==='cancelled'||s.classId!==classId||s.bankKey!==bankKey||
      s.settings.reading!==reading||s.settings.answer!==answer) continue;
    const valid=new Set(s.results.filter(r=>r.supersededAt===null).map(r=>r.id));
    for (const a of s.attempts) {
      if (!a.accurate||!valid.has(a.resultId)||a.status!=='graded_attempt'||
        ![a.startedAt,a.endedAt,a.pausedMs].every(v=>Number.isFinite(v)&&v>=0)) continue;
      const ms=a.endedAt-a.startedAt-a.pausedMs;
      if (ms>0) times.push({ms,end:a.endedAt});
    }
  }
  const sample=times.sort((a,b)=>b.end-a.end).slice(0,30).map(a=>a.ms).sort((a,b)=>a-b);
  const n=sample.length;
  const median=n>=5?(sample[Math.floor((n-1)/2)]+sample[Math.floor(n/2)])/2000:null;
  return {base:count*(reading+answer+10),n,median,expected:median===null?null:count*(median+10)};
}

// Лимит не останавливает начатый ответ. Предупреждение не блокирует Enter.
export function ticketTimeShort(s,ms) {
  return s.state==='calling'&&ms!==null&&ms>0&&ms<(s.settings.reading+s.settings.answer)*1000;
}
export function timeMargin(pace,minutes) {
  if (!pace||!minutes) return null;
  const seconds=Math.floor(minutes*60-Math.max(pace.base,pace.expected??0));
  return {seconds,history:(pace.expected??0)>pace.base};
}
