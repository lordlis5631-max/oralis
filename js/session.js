import {balancedQueue,rotationHistory,validDistribution} from './rotation.js';
import {segment,runningClock,delivery,skipTypes,planError,newSegment,reached,lessonQueue,canAddOne} from './lesson.js';
import {verifiedTiming} from './bank.js';
import {newClock,tick,readClock} from './timer.js';
import {numberStudents} from './student-names.js';
import {finalBankId,finalSeriesSize} from './final-bank.js';

export const uid = () => crypto.randomUUID();
export const isLive = (s) => ['draft','active','calling','stopped','paused'].includes(s.state);
export const canContinue = (s) => isLive(s) || s.state === 'unfinished';
export const currentAttempt = (s) => s.attempts.find((a) => a.id === s.currentAttemptId);
export const currentResult = (s,id) => s.results.find((r) => r.studentId === id && r.supersededAt === null);
// Редакция прежней оценки в ведомости не становится последним ответом на уроке.
export function lastGrade(s) {
  const first=segment(s)?.first??0;
  const tickets=new Set(s.usedTicketIds.slice(first));
  const a=s.attempts.findLast(a=>a.resultId&&tickets.has(a.ticketId));
  return a&&s.results.find(r=>r.id===a.resultId&&r.supersededAt===null);
}

// В 1.2.0 завершение до конца исправления могло оставить отменённую
// оценку без замены. Аннулирование, удаление и повторный ответ исключены.
export function recoverableGrade(s,id) {
  if (s.state!=='completed'||s.attendance[id]!=='waiting'||!s.queue.includes(id)) return null;
  const a=s.attempts.findLast(a=>a.studentId===id);
  const r=s.results.findLast(r=>r.studentId===id);
  const e=s.events.findLast(e=>e.studentId===id);
  return a?.status==='graded_attempt'&&!a.resultId&&r?.attemptId===a.id&&r.supersededAt!==null&&
    e?.type==='undo'&&e.attemptId===a.id&&e.timestamp===r.supersededAt&&e.prior===r.grade?r:null;
}
export const causes = {interference:'Подсказка / вмешательство',task:'Ошибка задания',technical:'Техника',other:'Другое'};
const fail = (message) => { throw new Error(message); };

export function shuffle(items,rng=Math.random) {
  const values = [...items];
  for (let i=values.length-1;i>0;i--) {
    const j = Math.floor(rng()*(i+1));
    [values[i],values[j]] = [values[j],values[i]];
  }
  return values;
}

export function estimate(count,seconds) {
  return 5+count*(seconds+10)/60;
}

export function selection(bank,topics,settings,count) {
  if (!bank || !topics.length || !topics.every((t)=>bank.topics.includes(t))) return 'Выберите одну тему или банк, покрывающий все выбранные темы.';
  if (!verifiedTiming(settings.reading,settings.answer)) return 'Задайте 0–60 секунд на ознакомление и 10–300 секунд на ответ.';
  return planError(settings,count,bank.tickets.length);
}

export function createSession(roster,bank,config,rng=Math.random,now=Date.now()) {
  const students = numberStudents(roster.students).filter((s)=>s.active);
  const present = new Set(config.present);
  const preset=new Set(config.notToday??[]);
  const available=students.filter(p=>present.has(p.id));
  if (preset.size!==(config.notToday??[]).length||available.filter(p=>preset.has(p.id)).length!==preset.size)
    fail('Отметку «Не сегодня» можно поставить только присутствующему ученику.');
  const distribution=config.settings.distribution;
  if (distribution!==undefined&&!validDistribution(distribution)) fail('Проверьте режим и дату начала учёта.');
  const drawn=shuffle(available.filter(p=>!preset.has(p.id)).map(p=>p.id),rng);
  const queue=distribution?.mode==='balanced'?balancedQueue(drawn,bank,
    rotationHistory(roster.id,bank,distribution.since,config.history,now)):drawn;
  const issue = selection(bank,config.topics,config.settings,queue.length);
  if (issue) fail(issue);
  const id = uid();
  const events=[{id:uid(),sessionId:id,timestamp:now,type:'start'}];
  for (const studentId of preset) events.push({id:uid(),sessionId:id,timestamp:now,type:'preset_today',studentId});
  // Старые сеансы без delivery читаются как auto через delivery().
  return {
    id,revision:0,classId:roster.id,classSnapshot:{name:roster.name,students:structuredClone(students)},
    bankKey:bank.key,bankId:bank.id,bankVersion:bank.version,date:config.date,title:config.title,
    topics:[...config.topics],settings:{delivery:'call',...config.settings},state:'draft',queue,
    segments:[newSegment(config.settings,queue.length)],candidateId:null,lastSkip:null,round:[],stop:null,
    attendance:Object.fromEntries(students.map((s)=>[s.id,preset.has(s.id)?'today':present.has(s.id)?'waiting':'absent'])),
    currentStudentId:null,currentAttemptId:null,correction:null,blocked:false,usedTicketIds:[],
    attempts:[],results:[],events,
    createdAt:now,updatedAt:now,endedAt:null
  };
}

export function pickTicket(bank,used,rng=Math.random) {
  const denied = new Set(used);
  const available = bank.tickets.filter((t)=>!denied.has(t.id));
  if(bank.id===finalBankId) {
    let pool=available;
    if(used.length&&used.length<finalSeriesSize) {
      const firstSeries=Number(used[0].slice(-3))<=finalSeriesSize;
      pool=available.filter((ticket)=>(Number(ticket.number)<=finalSeriesSize)===firstSeries);
    } else if(used.length>=finalSeriesSize) {
      const seen=new Set(bank.tickets.filter((ticket)=>denied.has(ticket.id)).flatMap((ticket)=>ticket.lexemes));
      const groups=[[],[],[]];
      for(const ticket of available) groups[ticket.lexemes.filter((id)=>seen.has(id)).length].push(ticket);
      pool=groups.find((group)=>group.length)??[];
    }
    return {ticket:pool[Math.floor(rng()*pool.length)],filter:'final-series'};
  }
  const previous = used.slice(-3).map((id)=>bank.tickets.find((t)=>t.id===id)).filter(Boolean);
  const family = new Set(previous.map((t)=>t.family));
  const lexemes = new Set(previous.flatMap((t)=>t.lexemes));
  const lexical = available.filter((t)=>!t.lexemes.some((term)=>lexemes.has(term)));
  const both = lexical.filter((t)=>!family.has(t.family));
  const pool = both.length ? both : lexical.length ? lexical : available;
  return {ticket:pool[Math.floor(rng()*pool.length)],filter:both.length?'strict':lexical.length?'family-relaxed':'lexical-and-family-relaxed'};
}

function log(s,type,now,detail={}) {
  s.events.push({id:uid(),sessionId:s.id,timestamp:now,type,...detail});
}
function finishAttempt(s,a,status,now) {
  Object.assign(a,{status,endedAt:now,...readClock(a.clock),pausedMs:a.clock.paused});
  s.currentAttemptId = null;
}
function completeIfEmpty(s,now) {
  if (s.currentStudentId || s.queue.length || Object.values(s.attendance).includes('today')) return false;
  clearCall(s);
  s.state='completed';
  s.blocked=false;
  s.endedAt=now;
  log(s,'complete',now);
  return true;
}
function clearCall(s) {
  if (!segment(s)) return;
  s.candidateId=null;
  s.lastSkip=null;
  s.round=[];
  s.stop=null;
}
function stop(s,reason,now) {
  if (s.stop!==reason) log(s,'stop',now,{reason});
  s.stop=reason;
  s.state='stopped';
}
// Единственная точка перехода к очередному ученику. Замена и явный
// повторный ответ не меняют ученика и идут напрямую через issue.
function advance(s,bank,rng,now) {
  if (!s.lastSkip&&s.stop!=='empty'&&completeIfEmpty(s,now)) return;
  const limit=reached(s);
  if (limit) return stop(s,limit,now);
  if (!s.queue.length) return stop(s,'empty',now);
  if (s.usedTicketIds.length>=bank.tickets.length) {
    if (segment(s)) s.stop=null;
    s.blocked=true;
    s.state='paused';
    log(s,'exhausted',now);
    return;
  }
  if (delivery(s)==='auto') return issue(s,bank,rng,now,'queue');
  if (s.queue.every(id=>s.round.includes(id))) return stop(s,'round',now);
  s.stop=null;
  s.state='calling';
  if (s.candidateId!==s.queue[0]) {
    s.candidateId=s.queue[0];
    log(s,'call',now,{studentId:s.candidateId});
  }
}
function issue(s,bank,rng,now,reason) {
  clearCall(s);
  const {ticket,filter} = pickTicket(bank,s.usedTicketIds,rng);
  if (!ticket) fail('Билеты закончились.');
  const studentId = s.currentStudentId || s.queue.shift();
  const id = uid();
  s.currentStudentId=studentId;
  s.currentAttemptId=id;
  s.attendance[studentId]='answering';
  s.usedTicketIds.push(ticket.id);
  s.attempts.push({id,studentId,ticketId:ticket.id,bankVersion:bank.version,reason,status:'answering',
    startedAt:now,endedAt:null,clock:newClock(s.settings.reading,s.settings.answer),resultId:null,
    pauseStartedAt:null,accurate:true});
  s.state='active';
  log(s,'issue',now,{studentId,attemptId:id,ticketId:ticket.id,filter,reason});
}

// Решение об остановке принимается до advance, в одной транзакции с отметкой.
// На последнем ученике сохраняется обычное автоматическое завершение.
function afterAnswer(s,attempt,bank,rng,now) {
  if (!attempt.lastAnswer) return advance(s,bank,rng,now);
  if (completeIfEmpty(s,now)) return;
  if (segment(s)) {
    const limit=reached(s)??(!s.queue.length?'empty':null);
    if (limit) stop(s,limit,now);
  }
  s.state='unfinished';
  log(s,'unfinished',now,{reason:'Последний ответ'});
}

function record(s,a,grade,now,reason) {
  if (![2,3,4,5].includes(grade)) fail('Выберите отметку от 2 до 5.');
  const old = currentResult(s,a.studentId);
  if (old) old.supersededAt=now;
  const revision = s.results.filter((r)=>r.studentId===a.studentId).length+1;
  const result = {id:uid(),studentId:a.studentId,sessionId:s.id,attemptId:a.id,grade,recordedAt:now,revision,supersededAt:null};
  a.resultId=result.id;
  s.results.push(result);
  s.attendance[a.studentId]='graded';
  log(s,'grade',now,{studentId:a.studentId,attemptId:a.id,resultId:result.id,prior:old?.grade ?? s.correction?.prior ?? null,value:grade,reason});
}

function removeStudentWork(s,studentId,now) {
  const attempts=s.attempts.filter((a)=>a.studentId===studentId);
  const attemptIds=new Set(attempts.map((a)=>a.id));
  const resultIds=new Set(s.results.filter((r)=>r.studentId===studentId).map((r)=>r.id));
  s.attempts=s.attempts.filter((a)=>!attemptIds.has(a.id));
  s.results=s.results.filter((r)=>!resultIds.has(r.id));
  s.events=s.events.filter((e)=>e.studentId!==studentId&&!attemptIds.has(e.attemptId)&&!resultIds.has(e.resultId));
  s.queue=s.queue.filter((id)=>id!==studentId);
  if (!['absent','left_ungraded'].includes(s.attendance[studentId])) s.attendance[studentId]='ungraded';
  if (attempts.length) log(s,'result_purged',now,{ticketIds:attempts.map((a)=>a.ticketId)});
}

export function removeStudentFromSession(previous,studentId,now=Date.now()) {
  if (canContinue(previous)) fail('Удаление затрагивает незавершённую проверочную.');
  const s=structuredClone(previous);
  s.updatedAt=Math.max(now,s.updatedAt);
  removeStudentWork(s,studentId,s.updatedAt);
  s.classSnapshot.students=numberStudents(s.classSnapshot.students).filter((student)=>student.id!==studentId);
  delete s.attendance[studentId];
  s.revision++;
  delete s.lastOperation;
  return s;
}

export function transition(previous,command,bank,{now=Date.now(),elapsed=0,rng=Math.random}={}) {
  now=Math.max(now,previous.updatedAt);
  const s = structuredClone(previous);
  const a = currentAttempt(s);
  const part=segment(s);
  if (!Number.isFinite(elapsed)||!Number.isFinite(now)) fail('Некорректное время команды.');
  if (part&&runningClock(s)&&command.type!=='recover') part.spent+=Math.max(0,elapsed);
  if (a && s.state==='active') a.clock=tick(a.clock,elapsed);
  const {type,reason,grade,studentId} = command;
  const inFlight = () => {
    if (!a || s.state!=='active' || s.blocked) fail('Сначала откройте билет и возобновите ответ.');
  };
  const pause = () => {
    if (a?.status==='answering' && s.state==='active') a.pauseStartedAt=now;
    s.state='paused';
  };
  const closePause = () => {
    if (a?.pauseStartedAt != null) {
      a.clock.paused+=Math.max(0,now-a.pauseStartedAt);
      a.pauseStartedAt=null;
    }
  };
  const restore = () => {
    if (!a) return advance(s,bank,rng,now);
    closePause();
    s.state='active';
  };
  switch (type) {
    case 'checkpoint':
      if (!runningClock(s)) return previous;
      if (!a&&reached(s)) stop(s,reached(s),now);
      break;
    case 'open':
    case 'skip': {
      if (s.state!=='calling'||s.candidateId!==s.queue[0]) fail('Сначала вызовите ученика.');
      if (reached(s)) {stop(s,reached(s),now);break;}
      if (type==='open') {
        if (s.usedTicketIds.length>=bank.tickets.length) advance(s,bank,rng,now);
        else issue(s,bank,rng,now,'queue');
        break;
      }
      if (!skipTypes.includes(reason)) fail('Неизвестное действие.');
      const id=s.queue.shift();
      const prior=s.attendance[id];
      if (reason==='postpone') {
        s.queue.push(id);
        if (!s.round.includes(id)) s.round.push(id);
        s.attendance[id]='deferred';
      } else {
        s.attendance[id]=reason;
        s.round=s.round.filter(item=>item!==id);
      }
      log(s,'skip',now,{studentId:id,prior,reason});
      s.lastSkip=s.events.at(-1).id;
      s.candidateId=null;
      advance(s,bank,rng,now);
      break;
    }
    case 'undoSkip': {
      const skip=s.events.find(e=>e.id===s.lastSkip);
      if (!skip||!['calling','stopped','paused'].includes(s.state)||s.correction||a) fail('Нет пропуска для возврата.');
      const id=skip.studentId;
      s.queue=[id,...s.queue.filter(v=>v!==id)];
      s.attendance[id]=skip.prior;
      s.round=s.round.filter(v=>v!==id);
      s.candidateId=null;
      log(s,'skip_undone',now,{studentId:id,skipId:skip.id});
      s.lastSkip=null;
      advance(s,bank,rng,now);
      break;
    }
    case 'round':
      if (!['stopped','unfinished','paused'].includes(s.state)||s.stop!=='round') fail('Нет отложенных вызовов.');
      s.round=[];
      log(s,'round',now);
      advance(s,bank,rng,now);
      break;
    case 'oneMore':
    case 'extend': {
      const quick=type==='oneMore';
      if (quick&&!canAddOne(s,bank,now)) fail('Добавить ещё одного ученика сейчас нельзя.');
      const plan=quick?{target:1,minutes:null}:command;
      if (!['stopped','unfinished','paused'].includes(s.state)||a||s.correction||s.blocked)
        fail('Сначала завершите текущий ответ.');
      const {queue,returned}=lessonQueue(s,plan);
      const problem=planError(plan,queue.length,bank.tickets.length-s.usedTicketIds.length);
      if (problem) fail(problem);
      for (const id of plan.absentIds??[]) {
        log(s,'leave',now,{studentId:id,prior:s.attendance[id],value:'absent'});
        s.attendance[id]='absent';
      }
      for (const id of returned) {
        log(s,'arrive',now,{studentId:id,prior:s.attendance[id],value:'waiting'});
        s.attendance[id]='waiting';
      }
      s.queue=queue;
      if (!s.segments) {
        Object.assign(s.settings,{delivery:'auto',target:command.target??null,minutes:command.minutes??null});
        s.segments=[];
      }
      const added=newSegment(plan,s.queue.length,s.usedTicketIds.length);
      if ((quick||plan.continuation===true)&&s.segments.length) added.continuation=true;
      if (quick) added.quick=true;
      s.segments.push(added);
      const candidate=s.candidateId===s.queue[0]?s.candidateId:null;
      clearCall(s);
      s.candidateId=candidate??null;
      log(s,'segment',now,{index:s.segments.length-1,first:s.usedTicketIds.length});
      advance(s,bank,rng,now);
      break;
    }
    case 'begin':
      if (!['draft','paused','unfinished'].includes(s.state) || s.blocked || s.correction) fail('Возобновление сейчас недоступно.');
      restore();
      log(s,'resume',now,{attemptId:s.currentAttemptId});
      break;
    case 'pause':
      if (!isLive(s)) fail('Проверочная завершена.');
      pause();
      log(s,'pause',now,{...(reason?{reason}:{}),...(a?{attemptId:a.id}:{})});
      break;
    case 'recover':
      if (!runningClock(s)) return previous;
      pause();
      if (part) part.accurate=false;
      if (!a) {log(s,'call_recovery',now,{studentId:s.candidateId});break;}
      a.accurate=false;
      log(s,'recovery',now,{attemptId:a.id,reason:'Сохранённый остаток таймера'});
      break;
    case 'toggleLast':
      inFlight();
      if (a.lastAnswer) delete a.lastAnswer;
      else a.lastAnswer=true;
      break;
    case 'grade':
      inFlight();
      record(s,a,grade,now,'Ответ');
      finishAttempt(s,a,'graded_attempt',now);
      s.currentStudentId=null;
      afterAnswer(s,a,bank,rng,now);
      break;
    case 'replace':
      if (!(command.fromPause && a && s.state==='paused' && !s.blocked)) inFlight();
      // По истечении общего лимита сохраняем открытый ответ. Новый билет
      // не выделяется, даже если кнопка нажата до обновления индикатора.
      if (reached(s)==='time') break;
      if (!Object.hasOwn(causes,reason)) fail('Выберите причину замены.');
      if (s.usedTicketIds.length===bank.tickets.length) {
        pause();
        s.blocked=true;
        log(s,'exhausted',now,{studentId:a.studentId,attemptId:a.id,reason});
        break;
      }
      closePause();
      finishAttempt(s,a,'replaced',now);
      log(s,'replace',now,{studentId:a.studentId,attemptId:a.id,reason});
      issue(s,bank,rng,now,reason);
      if (a.lastAnswer) {
        delete a.lastAnswer;
        currentAttempt(s).lastAnswer=true;
      }
      break;
    case 'withdrawReplacement':
      if (!a || !s.blocked || !['paused','unfinished'].includes(s.state) || command.confirmed!==true) {
        fail('Подтвердите возможность продолжить ответ по текущему билету.');
      }
      s.blocked=false;
      restore();
      log(s,'replacement_withdrawn',now,{studentId:a.studentId,attemptId:a.id});
      break;
    case 'defer':
      if (!a || !['active','paused'].includes(s.state) || s.blocked) fail('Нет открытого ответа.');
      closePause();
      finishAttempt(s,a,'deferred',now);
      s.attendance[a.studentId]='deferred';
      s.queue.push(a.studentId);
      s.currentStudentId=null;
      log(s,'defer',now,{studentId:a.studentId,attemptId:a.id});
      if (a.lastAnswer) {
        delete a.lastAnswer;
        s.state='unfinished';
        log(s,'unfinished',now,{reason:'Последний ответ отложен'});
      } else if (s.state==='active') advance(s,bank,rng,now);
      break;
    case 'extra':
      if (!a || s.state!=='paused' || s.blocked || !Number.isInteger(command.seconds) ||
        command.seconds<1 || command.seconds>300 || !reason?.trim()) fail('Укажите 1–300 секунд и причину.');
      a.clock.extra+=command.seconds*1000;
      log(s,'extra',now,{attemptId:a.id,seconds:command.seconds,reason});
      break;
    case 'order': {
      if (!canContinue(s) || studentId===s.currentStudentId || !s.queue.includes(studentId)) fail('Ученик не ожидает ответа.');
      const index=s.queue.indexOf(studentId);
      s.queue.splice(index,1);
      s.queue.unshift(studentId);
      if (part&&s.candidateId!==studentId) {
        s.candidateId=null;
        s.round=[];
        if (s.stop==='round') s.stop=null;
      }
      log(s,'order',now,{studentId,prior:index,value:0,reason:'Ручной выбор'});
      break;
    }
    case 'arrive':
      if (!canContinue(s) || !['absent','left_ungraded','today'].includes(s.attendance[studentId])) fail('Статус нельзя изменить.');
      s.attendance[studentId]='waiting';
      s.queue.push(studentId);
      if (part) {
        if (s.events.find(e=>e.id===s.lastSkip)?.studentId===studentId) s.lastSkip=null;
        if (['empty','round'].includes(s.stop)) s.stop=null;
      }
      log(s,'arrive',now,{studentId,prior:previous.attendance[studentId],value:'waiting'});
      break;
    case 'leave':
      if (!canContinue(s) || (s.correction && s.currentStudentId===studentId) ||
        !['waiting','deferred','answering'].includes(s.attendance[studentId])) fail('Статус нельзя изменить.');
      if (a?.studentId===studentId) {
        closePause();
        finishAttempt(s,a,'interrupted',now);
        s.currentStudentId=null;
        if (s.state!=='unfinished') pause();
      }
      s.queue=s.queue.filter((id)=>id!==studentId);
      if (part) {
        if (s.candidateId===studentId) s.candidateId=null;
        s.round=s.round.filter(id=>id!==studentId);
        if (s.events.find(e=>e.id===s.lastSkip)?.studentId===studentId) s.lastSkip=null;
      }
      s.attendance[studentId]='left_ungraded';
      log(s,'leave',now,{studentId,prior:previous.attendance[studentId],value:'left_ungraded'});
      if (!completeIfEmpty(s,now)&&!s.queue.length&&!s.currentStudentId&&part&&!s.blocked) s.stop=reached(s)??'empty';
      break;
    case 'undo': {
      if (s.state==='cancelled' || s.correction) fail('Исправление уже открыто или работа отменена.');
      const last=lastGrade(s);
      if (!last) fail('В этой части опроса нет отметок для отмены.');
      if (a) {
        closePause();
        finishAttempt(s,a,'interrupted',now);
        s.attendance[a.studentId]='waiting';
        s.queue.unshift(a.studentId);
      }
      if (part) s.stop=null;
      last.supersededAt=now;
      s.attempts.find((attempt)=>attempt.id===last.attemptId).resultId=null;
      s.attendance[last.studentId]='answering';
      s.currentStudentId=last.studentId;
      s.correction={attemptId:last.attemptId,prior:last.grade};
      s.state='paused';
      s.endedAt=null;
      log(s,'undo',now,{studentId:last.studentId,attemptId:last.attemptId,prior:last.grade,reason:'Отмена последней отметки'});
      break;
    }
    case 'recoverGrade': {
      const r=recoverableGrade(s,studentId);
      if (!r) fail('Нет отменённой отметки для восстановления.');
      s.queue=s.queue.filter(id=>id!==studentId);
      record(s,s.attempts.find(a=>a.id===r.attemptId),r.grade,now,'Восстановление после незавершённого исправления');
      break;
    }
    case 'restoreGrade':
    case 'correct': {
      const restorePrior=type==='restoreGrade';
      if (restorePrior&&!s.correction) fail('Нет открытого исправления.');
      if (!restorePrior&&!reason?.trim()) fail('Укажите причину исправления.');
      const prior = s.correction ? s.attempts.find((attempt)=>attempt.id===s.correction.attemptId) :
        s.attempts.find((attempt)=>attempt.id===currentResult(s,studentId)?.attemptId);
      if (!prior || (s.correction && !restorePrior && studentId!==s.currentStudentId)) fail('Нет результата для исправления.');
      if (restorePrior) record(s,prior,s.correction.prior,now,'Возврат прежней отметки');
      else record(s,prior,grade,now,reason);
      if (s.correction) {
        s.currentStudentId=null;
        s.correction=null;
        if (!s.blocked) afterAnswer(s,prior,bank,rng,now);
        else completeIfEmpty(s,now);
      }
      break;
    }
    case 'annulResult': {
      if (s.state!=='completed') fail('Аннулировать ответ можно в завершённой проверочной.');
      const result=currentResult(s,studentId);
      if (!result) fail('Для этого ученика нет действующей отметки.');
      const attempt=s.attempts.find((item)=>item.id===result.attemptId);
      result.supersededAt=now;
      attempt.resultId=null;
      attempt.status='annulled_attempt';
      s.attendance[studentId]='annulled';
      log(s,'result_annulled',now,{studentId,attemptId:attempt.id,resultId:result.id,prior:result.grade});
      break;
    }
    case 'purgeResult':
      if (s.state!=='completed') fail('Удалить результат можно в завершённой проверочной.');
      if (!s.attempts.some((item)=>item.studentId===studentId)) fail('Для этого ученика нет попыток для удаления.');
      removeStudentWork(s,studentId,now);
      break;
    case 'retryAnswer':
      if (reached(s)==='time') fail('Время опроса закончилось. Исправьте отметку за прежний ответ.');
      if (!s.correction || s.blocked || s.usedTicketIds.length>=bank.tickets.length) fail('Нет свободного билета.');
      const retainLast=s.attempts.find(item=>item.id===s.correction.attemptId)?.lastAnswer;
      s.correction=null;
      issue(s,bank,rng,now,'Повторный ответ после отмены');
      if (retainLast) currentAttempt(s).lastAnswer=true;
      break;
    case 'unfinished':
    case 'completed':
    case 'cancelled':
      if (!canContinue(s)) fail('Работа уже закрыта.');
      if (a) {
        if (type==='unfinished') {
          pause();
        } else {
          closePause();
          finishAttempt(s,a,'interrupted',now);
          s.attendance[a.studentId]='waiting';
          s.queue.unshift(a.studentId);
          s.currentStudentId=null;
        }
      }
      if (s.correction && type!=='unfinished') fail('Завершите исправление или верните прежнюю отметку.');
      s.state=type;
      if (type!=='unfinished') {s.blocked=false;clearCall(s);}
      s.endedAt=type==='unfinished'?null:now;
      log(s,type,now,reason?{reason}:{});
      break;
    default:
      fail('Неизвестная операция.');
  }
  if (part&&['arrive','leave','order'].includes(type)&&!a&&!s.correction&&canContinue(s)) {
    if (previous.state==='calling') advance(s,bank,rng,now);
    else if (s.state==='stopped'&&!s.stop) s.state='paused';
  }
  s.revision++;
  s.updatedAt=now;
  return s;
}

