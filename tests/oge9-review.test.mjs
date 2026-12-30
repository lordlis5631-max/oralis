import {planRosterDeletion} from '../js/roster.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition} from '../js/session.js';
import {setTransferred,journalEntries} from '../js/journal.js';
import {studentHistory,studentSummary} from '../js/student-history.js';
import {reviewTarget,scoreMarks,setReview,validReview,emptyMarks} from '../js/oge9-review.js';
import {backup,parseBackup,calculate,rowsFor,tables,resultsCsv} from '../js/results.js';
import {bankFixture} from './literature-fixtures.mjs';

const {bank}=await bankFixture('ru-8-oge-9'),{bank:other}=await bankFixture('ru-8-oge-2');
const eq=assert.deepEqual,rng=()=>.999;
const students=['a','b','c'].map((id,i)=>({id,number:i+1,active:true,fullName:'Тест А',displayName:''}));
const all=[[1,1],[1,1],[1,1]],some=[[1,null],[0,null],[null,null]];
const step=(s,type,fields={},b=bank)=>transition(s,{type,...fields},b,{now:s.updatedAt+1000,elapsed:200,rng});
function work(i=1,state='completed',b=bank,grade=4){
  const date='2026-09-0'+i;
  let s=createSession({students,id:'8',name:'8Т'},b,{date,topics:b.topics,title:'Урок',
    present:students.map(p=>p.id),settings:{reading:b.reading,answer:b.answer,nameMode:'number'}},rng,+new Date(date+'T09:00:00'));
  const run=(type,fields)=>{s=step(s,type,fields,b);};
  run('begin');
  for(let n=0;n<2;n++){run('open');run('grade',{grade});}
  if(state)run(state);
  return s;
}
const mark=(s,marks=all,i=0)=>setReview(s,bank,s.results[i].id,marks);
const skills=(sessions,id='a',filter={})=>studentSummary(studentHistory({sessions,banks:[bank,other]},'8',id),filter).topics[0]?.skills;
const payload=(s,b=bank)=>({classes:[],sessions:[s],banks:[b]});
const round=async s=>(await parseBackup(JSON.stringify(await backup(payload(s))))).sessions[0];

test('SK01 · Все 60 билетов и 729 вариантов. Шкала только при шести оценённых позициях',()=>{
  const s=work();
  for(const t of bank.tickets){
    s.attempts[0].ticketId=t.id;
    eq(reviewTarget(s,bank,s.results[0]).ticket,t);
    eq(t.blocks[0].items.length,3);
  }
  for(let n=0;n<729;n++){
    const v=Array.from({length:6},(_,i)=>[null,0,1][Math.floor(n/3**i)%3]);
    const marks=[v.slice(0,2),v.slice(2,4),v.slice(4)];
    const points=v.filter(x=>x===1).length,checked=v.filter(x=>x!==null).length;
    eq(scoreMarks(marks),{points,checked,grade:checked<6?null:[2,2,2,3,4,5,5][points]});
    if (checked) {
      const next=mark(s,marks);
      eq(validReview(next,bank,next.attempts[0]),true);
      for (const [j,item] of skills([next]).items.entries()) {
        eq(item.total,marks.filter(pair=>pair[j]!==null).length);
        eq(item.correct,marks.filter(pair=>pair[j]===1).length);
      }
    } else assert.throws(()=>mark(s,marks));
  }
});

test('SK02 · Два ученика с одинаковыми оценками 4, 4, 5 и разными навыками. Фильтр и покрытие',()=>{
  const sessions=[1,2,3].map(i=>{
    const matrix=[[1,1],[1,i===3?1:0],[1,0]];
    return mark(mark(work(i,'completed',bank,i===3?5:4),matrix),matrix.map(p=>p.toReversed()),1);
  });
  sessions.push(work(4),work(5,'completed',other),step(mark(work(6)),'annulResult',{studentId:'a'}));
  const profile=studentSummary(studentHistory({sessions,banks:[bank,other]},'8','a'));
  const topic=profile.topics.find(t=>t.bankId===bank.id);
  eq([topic.count,topic.skills.count],[4,3]);
  eq(topic.skills.items.map(x=>[x.correct,x.total]),[[9,9],[4,9]]);
  eq(topic.skills.items[1].works.map(x=>x.correct),[2,1,1]);
  eq(skills(sessions.slice(0,3),'b').items.map(x=>x.correct),[4,9]);
  eq(skills(sessions,'a',{from:'2026-09-03',to:'2026-09-04'}).items[1].total,3);
  eq(skills(sessions,'a',{bankId:other.id}),undefined);
  eq(skills(sessions,'c'),undefined);
  eq(studentHistory({sessions,banks:[bank]},'7','a'),[]);
});
test('SK03 · Частичный разбор, сохранённая работа, снятие и неизменность журнала, времени, очереди и оценки',async()=>{
  for(const state of ['completed','unfinished']){
    const s=work(1,state);
    const original=setTransferred(s,journalEntries(s).find(x=>x.student.id==='a'),true);
    const before=structuredClone(original);
    const v=mark(original,some);
    eq(original,before);
    eq(v.revision,before.revision+1);
    eq(calculate(v),calculate(before));
    eq(rowsFor(v,bank).map(x=>x.position),rowsFor(before,bank).map(x=>x.position));
    eq(skills([v]).items.map(x=>[x.correct,x.total]),[[1,2],[0,0]]);
    eq(await round(v),v);
    const again=mark(v,all);
    eq(skills([again]).items[0].total,3);
    const cleared=mark(again,emptyMarks());
    eq(cleared,{...original,revision:original.revision+3});
    eq(skills([cleared]),undefined);
  }
});
test('SK04 · Сверка после исправления, отмена, новая попытка, аннулирование и удаление',async()=>{
  const s=mark(work());
  const revised=step(s,'correct',{studentId:'a',reason:'Сверка',grade:2});
  eq(skills([revised]).pending.length,1);
  eq(skills([revised]).items[0].total,0);
  eq(await round(revised),revised);
  assert.throws(()=>mark(revised));
  const reconciled=mark(revised,some,2);
  eq(skills([reconciled]).items[0].total,2);
  eq(skills([reconciled]).pending.length,0);
  const annulled=step(s,'annulResult',{studentId:'a'});
  eq(skills([annulled]),undefined);
  eq(await round(annulled),annulled);
  const purged=step(annulled,'purgeResult',{studentId:'a'});
  eq(purged.attempts.some(a=>a.oge9),false);
  eq(purged.usedTicketIds,s.usedTicketIds);eq(await round(purged),purged);
  const undone=step(mark(work(),some,1),'undo');
  eq(skills([undone],'b'),undefined);
  const retry=step(step(undone,'retryAnswer'),'grade',{grade:4});
  eq(skills([retry],'b'),undefined);
  eq(await round(retry),retry);
});
test('SK05 · Блокировка постороннего банка, другой версии, активного сеанса и незаконченного исправления',()=>{
  const s=work();
  for(const b of [other,undefined,{...bank,snapshotHash:'x'},{...bank,version:'2.0.0'}])
    assert.throws(()=>setReview(s,b,s.results[0].id,some));
  const o=work(1,'completed',other);
  assert.throws(()=>setReview(o,other,o.results[0].id,some));
  for (const type of [null,'paused','cancelled'])assert.throws(()=>mark(work(1,type)));
  assert.throws(()=>mark(step(step(work(),'undo'),'unfinished')));
  assert.throws(()=>setReview(s,bank,'unknown',some));
});
test('SK06 · Резервная копия и отдельная ведомость. Защита формата и ссылок, старые данные без догадок',async()=>{
  const s=work();
  eq((await backup(payload(s))).version,4);eq(skills([await round(s)]),undefined);
  const v=mark(s);
  for(const format of ['oralis-backup','oralis-session']){
    const copy=await backup(payload(v),format);
    eq(copy.version,6);
    eq((await parseBackup(JSON.stringify(copy))).sessions,[v]);
    await assert.rejects(parseBackup(JSON.stringify({...copy,version:5})),/формат 6/);
  }
  const copy=await backup(payload(v));
  for(const change of [{version:2},{attemptId:'x'},{ticketId:'x'},{resultId:s.results[1].id},{unknown:true},
    ...[null,[],emptyMarks(),[...all,[1,1]],[[0],[1],[0]],...[-1,2,false,'1',{},[0]].map(n=>[[1,n],[0,1],[1,1]])].map(marks=>({marks}))]){
    const bad=structuredClone(copy);
    Object.assign(bad.sessions[0].attempts[0].oge9,change);
    await assert.rejects(parseBackup(JSON.stringify(bad)),/разбор/);
  }
  const o=work(1,'completed',other);
  o.attempts[0].oge9={...v.attempts[0].oge9,resultId:o.results[0].id,attemptId:o.attempts[0].id,ticketId:o.attempts[0].ticketId};
  await assert.rejects(parseBackup(JSON.stringify(await backup(payload(o,other)))),/разбор/);
});

test('SK13 · Продолжение с открытым билетом после разбора двух ответов и восстановления копии',async()=>{
  const lesson=step(step(work(1,null),'open'),'unfinished');
  const detailed=mark(mark(lesson,all),some,1);
  const saved=await round(detailed);
  eq(saved.currentAttemptId,lesson.currentAttemptId);
  eq(saved.attempts.at(-1),lesson.attempts.at(-1));
  const resumed=step(saved,'begin');
  eq(resumed.currentStudentId,'c');
  eq(resumed.currentAttemptId,lesson.currentAttemptId);
  const finished=step(resumed,'grade',{grade:3});
  eq(finished.state,'completed');
  eq(finished.results.map(r=>r.grade),[4,4,3]);
  eq(finished.usedTicketIds,lesson.usedTicketIds);
  eq(finished.attempts.length,3);
  eq(skills([finished],'c'),undefined);
  eq(skills([finished],'b').items[1].total,0);
  eq(skills([finished],'a').items[1].correct,3);
  eq(await round(finished),finished);
});
test('SK14 · Таблицы и CSV не меняются. Окончательное удаление ученика убирает только его разбор',async()=>{
  const s=work(),v=mark(mark(s,all),some,1);
  const sheets=tables(v,bank);
  eq(sheets,tables(s,bank));
  eq(resultsCsv(v,bank,sheets.Ведомость),resultsCsv(s,bank,tables(s,bank).Ведомость));
  const group={id:'8',name:'8Т',students,revision:1};
  const options={studentId:'a',mode:'erase'};
  const {updateSessions:[erased]}=planRosterDeletion(group,[v],options,s.updatedAt+100);
  eq(erased.attempts.map(a=>a.oge9),[v.attempts[1].oge9]);
  eq(erased.usedTicketIds,v.usedTicketIds);
  eq(skills([erased],'a'),undefined);
  eq(skills([erased],'b'),skills([v],'b'));
  eq(await round(erased),erased);
  assert.throws(()=>planRosterDeletion(group,[mark(work(1,'unfinished'))],options));
});
