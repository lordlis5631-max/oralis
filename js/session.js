import {verifiedTiming} from './bank.js';
import {newClock,tick,readClock} from './timer.js';
import {numberStudents} from './student-names.js';
import {finalBankId,finalSeriesSize} from './final-bank.js';

export const uid = () => crypto.randomUUID();
export const isLive = (s) => ['draft','active','paused'].includes(s.state);
export const canContinue = (s) => isLive(s) || s.state === 'unfinished';
export const currentAttempt = (s) => s.attempts.find((a) => a.id === s.currentAttemptId);
export const currentResult = (s,id) => s.results.find((r) => r.studentId === id && r.supersededAt === null);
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
  if (!count) return 'Отметьте хотя бы одного присутствующего ученика.';
  if (bank.tickets.length < count) return 'Уникальных билетов меньше, чем участников.';
  return '';
}

export function createSession(roster,bank,config,rng=Math.random,now=Date.now()) {
  const students = numberStudents(roster.students).filter((s)=>s.active);
  const present = new Set(config.present);
  const queue = shuffle(students.filter((s)=>present.has(s.id)).map((s)=>s.id),rng);
  const issue = selection(bank,config.topics,config.settings,queue.length);
  if (issue) fail(issue);
  const id = uid();
  return {
    id,revision:0,classId:roster.id,classSnapshot:{name:roster.name,students:structuredClone(students)},
    bankKey:bank.key,bankId:bank.id,bankVersion:bank.version,date:config.date,title:config.title,
    topics:[...config.topics],settings:{...config.settings},state:'draft',queue,
    attendance:Object.fromEntries(students.map((s)=>[s.id,present.has(s.id)?'waiting':'absent'])),
    currentStudentId:null,currentAttemptId:null,correction:null,blocked:false,usedTicketIds:[],
    attempts:[],results:[],events:[{id:uid(),sessionId:id,timestamp:now,type:'start'}],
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
  if (s.currentStudentId || s.queue.length) return false;
  s.state='completed';
  s.blocked=false;
  s.endedAt=now;
  log(s,'complete',now);
  return true;
}
function issue(s,bank,rng,now,reason) {
  if (completeIfEmpty(s,now)) return;
  const {ticket,filter} = pickTicket(bank,s.usedTicketIds,rng);
  if (!ticket) {
    s.blocked=true;
    s.state='paused';
    log(s,'exhausted',now);
    return;
  }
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
    if (!a) return issue(s,bank,rng,now,'queue');
    closePause();
    s.state='active';
  };
  switch (type) {
    case 'checkpoint':
      if (!a || s.state!=='active') return previous;
      break;
    case 'begin':
      if (!['draft','paused','unfinished'].includes(s.state) || s.blocked || s.correction) fail('Возобновление сейчас недоступно.');
      restore();
      log(s,'resume',now,{attemptId:s.currentAttemptId});
      break;
    case 'pause':
      if (!isLive(s)) fail('Проверочная завершена.');
      pause();
      log(s,'pause',now,{reason,attemptId:a?.id});
      break;
    case 'recover':
      if (s.state!=='active' || !a) return previous;
      pause();
      a.accurate=false;
      log(s,'recovery',now,{attemptId:a.id,reason:'Сохранённый остаток таймера'});
      break;
    case 'grade':
      inFlight();
      record(s,a,grade,now,'Ответ');
      finishAttempt(s,a,'graded_attempt',now);
      s.currentStudentId=null;
      issue(s,bank,rng,now,'queue');
      break;
    case 'replace':
      if (!(command.fromPause && a && s.state==='paused' && !s.blocked)) inFlight();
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
      if (s.state==='active') issue(s,bank,rng,now,'queue');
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
      log(s,'order',now,{studentId,prior:index,value:0,reason:'Ручной выбор'});
      break;
    }
    case 'arrive':
      if (!canContinue(s) || !['absent','left_ungraded'].includes(s.attendance[studentId])) fail('Статус нельзя изменить.');
      s.attendance[studentId]='waiting';
      s.queue.push(studentId);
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
      s.attendance[studentId]='left_ungraded';
      log(s,'leave',now,{studentId,prior:previous.attendance[studentId],value:'left_ungraded'});
      completeIfEmpty(s,now);
      break;
    case 'undo': {
      if (s.state==='cancelled' || s.correction) fail('Исправление уже открыто или работа отменена.');
      const last=[...s.results].reverse().find((r)=>r.supersededAt===null);
      if (!last) fail('Нет отметки для отмены.');
      if (a) {
        closePause();
        finishAttempt(s,a,'interrupted',now);
        s.attendance[a.studentId]='waiting';
        s.queue.unshift(a.studentId);
      }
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
    case 'correct': {
      if (!reason?.trim()) fail('Укажите причину исправления.');
      const prior = s.correction ? s.attempts.find((attempt)=>attempt.id===s.correction.attemptId) :
        s.attempts.find((attempt)=>attempt.id===currentResult(s,studentId)?.attemptId);
      if (!prior || (s.correction && studentId!==s.currentStudentId)) fail('Нет результата для исправления.');
      record(s,prior,grade,now,reason);
      if (s.correction) {
        s.currentStudentId=null;
        s.correction=null;
        if (!s.blocked) issue(s,bank,rng,now,'queue');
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
      if (!s.correction || s.blocked || s.usedTicketIds.length>=bank.tickets.length) fail('Нет резерва для новой выдачи.');
      s.correction=null;
      issue(s,bank,rng,now,'Повторный ответ после отмены');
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
      if (s.correction && type!=='unfinished') {
        s.attendance[s.currentStudentId]='waiting';
        s.queue.unshift(s.currentStudentId);
        s.currentStudentId=null;
        s.correction=null;
      }
      s.state=type;
      if (type!=='unfinished') s.blocked=false;
      s.endedAt=type==='unfinished'?null:now;
      log(s,type,now,{reason});
      break;
    default:
      fail('Неизвестная операция.');
  }
  s.revision++;
  s.updatedAt=now;
  return s;
}

