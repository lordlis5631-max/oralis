import {validReview,skillSummary} from './oge9-review.js';
import {currentResult,causes} from './session.js';
import {journalStatus,validDay} from './journal.js';
import {responseDate} from './rotation.js';
import {sessionContext} from './bank-context.js';

// Снимки хранят прежние ФИ и номера. Связываем работы только по двум ID.
export function studentHistory({sessions,banks},classId,studentId) {
  const catalog=new Map(banks.map(b=>[b.key,b]));
  const rows=[];
  for (const s of sessions) {
    if (s.classId!==classId||['draft','cancelled'].includes(s.state)||
        !s.classSnapshot.students.some(p=>p.id===studentId)) continue;
    const bank=catalog.get(s.bankKey);
    const base={work:s.id,title:s.title,subject:bank?.subject??sessionContext(s).subject,
      topic:s.topics.join(', '),bankId:s.bankId,version:s.bankVersion};
    const result=currentResult(s,studentId);
    const previous=s.results.find(r=>r.studentId===studentId&&r.inJournal);
    const events=s.events.filter(e=>e.studentId===studentId);
    const undone=new Set(events.filter(e=>e.type==='skip_undone').map(e=>e.skipId));
    for (const e of events) {
      if (e.type!=='skip'||undone.has(e.id)) continue;
      const status={postpone:'Отложен вызов',absent:'Отсутствовал',today:'Не сегодня'}[e.reason];
      rows.push({...base,at:e.timestamp,day:responseDate(e.timestamp),status});
    }
    for (const a of s.attempts) {
      if (a.studentId!==studentId) continue;
      const at=a.endedAt??a.startedAt;
      const ticket=bank?.tickets.find(t=>t.id===a.ticketId)?.number;
      const row={...base,at,day:responseDate(at),ticket};
      if (result&&a.id===result.attemptId&&a.resultId===result.id) {
        const revised=s.results.some(r=>r.attemptId===a.id&&r.id!==result.id);
        if (a.oge9&&validReview(s,bank,a)) {
          if (a.oge9.resultId===result.id) row.marks=a.oge9.marks;
          else row.pending=true;
        }
        rows.push({...row,grade:result.grade,transfer:journalStatus(result,previous),
          previous:previous?.grade,corrected:revised?responseDate(result.recordedAt):''});
      } else {
        const reason=events.find(e=>e.attemptId===a.id&&e.type==='replace')?.reason;
        const status={replaced:'Замена билета',deferred:'Ответ отложен',interrupted:'Ответ прерван',
          annulled_attempt:'Ответ аннулирован',graded_attempt:'Оценка отменена',answering:'Ответ не завершён'}[a.status];
        rows.push({...row,status:status??'Без оценки',reason:causes[reason]});
      }
    }
  }
  return rows.sort((a,b)=>b.at-a.at);
}

// Порядок тот же, что у видимых оценок: от ранней к последней.
// Сравниваем соседние отметки, чтобы 5 → 2 → 5 не выглядело стабильностью.
function topicStats(group,today,to) {
  const {recent,lastDay}=group;
  const historical=!!to&&to<today;
  // На входе уже местные даты. Разность календарных дней не зависит от перехода часов.
  const age=!historical&&validDay(lastDay)&&lastDay<=today ?
    (Date.parse(today)-Date.parse(lastDay))/86400000:null;
  let trend='few',review=false;
  if (recent.length>=3) {
    const up=recent.some((g,i)=>i>0&&g>recent[i-1]);
    const down=recent.some((g,i)=>i>0&&g<recent[i-1]);
    trend=up&&down?'mixed':up?'up':down?'down':'steady';
    const [prior,last]=recent.slice(-2);
    review=age!==null&&((prior<=3&&last<=3)||prior-last>=2);
  }
  return {...group,mean:group.sum/group.count,trend,review,age};
}

export function studentSummary(rows,{subject,bankId,from,to}={},today=responseDate(Date.now())) {
  if ((from&&!validDay(from))||(to&&!validDay(to))||(from&&to&&from>to)) return {invalid:true};
  const answers=[],other=[],groups=new Map();
  let sum=0,done=0;
  for (const row of rows) {
    if ((subject&&row.subject!==subject)||(bankId&&row.bankId!==bankId)||
        ((from||to)&&!row.day)||(from&&row.day<from)||(to&&row.day>to)) continue;
    if (!row.grade) {other.push(row);continue;}
    answers.push(row);
    sum+=row.grade;
    if (row.transfer==='done') done++;
    // Редакции одного банка объединяем, точную версию оставляем в строке ответа.
    let group=groups.get(row.bankId);
    if (!group) {
      group={name:row.topic,bankId:row.bankId,count:0,sum:0,recent:[],lastDay:row.day};
      groups.set(row.bankId,group);
    }
    if (row.marks||row.pending) (group.observations??=[]).push(row);
    group.count++;
    group.sum+=row.grade;
    if (group.recent.length<5) group.recent.unshift(row.grade);
  }
  return {answers,other,done,mean:answers.length?sum/answers.length:null,
    topics:Array.from(groups.values(),({observations,...g})=>{
      const stats=topicStats(g,today,to);
      if (observations) stats.skills=skillSummary(observations);
      return stats;
    })};
}
