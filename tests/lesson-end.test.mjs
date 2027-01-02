import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition,currentAttempt} from '../js/session.js';
import {canAddOne,lessonSummary,lessonPlan,segment} from '../js/lesson.js';
import {checkSession} from '../js/session-validation.js';
import {backup,parseBackup} from '../js/results.js';
import {bankFixture} from './literature-fixtures.mjs';

const {bank}=await bankFixture('ru-8-oge-9');
const date='2027-01-12',start=+new Date(date+'T10:00:00');
const eq=assert.deepEqual, rng=()=>.999;
const roster={id:'end',name:'8Т',revision:1,archived:false,updatedAt:1,
  students:Array.from({length:9},(_,i)=>({id:'s'+i,fullName:'Пример '+i,displayName:'',active:true}))};
function run(s,type,props={},elapsed=1000){
  const result=transition(s,{type,...props},bank,{rng,now:s.updatedAt+elapsed,elapsed});
  checkSession(result,bank);
  return result;
}
function first(delivery='auto',target=3,count=8,mode='random'){
  const draft=createSession(roster,bank,{date,title:'Урок',topics:bank.topics,
    present:roster.students.slice(0,count).map(p=>p.id),history:{sessions:[],banks:[bank]},
    settings:{delivery,reading:10,answer:60,nameMode:'number',target,minutes:7,distribution:{mode,since:date}}},rng,start);
  return run(draft,'begin');
}
const open=s=>s.state==='calling'?run(s,'open'):s;
const grade=s=>run(open(s),'grade',{grade:4});
async function copy(s){
  const packet=await backup({classes:[roster],banks:[bank],sessions:[s]});
  const restored=await parseBackup(JSON.stringify(packet));
  eq(restored.sessions,[s]);
}
test('END01: остановка вместе с отметкой, без новой выдачи и вызова, отмена и исправление',async()=>{
  for(const delivery of ['call','auto'])for(const mode of ['random','balanced']){
    const original=open(first(delivery,3,8,mode)),last=run(original,'toggleLast');
    eq(currentAttempt(original).lastAnswer,undefined);
    eq(currentAttempt(last).lastAnswer,true);
    eq(grade(run(last,'toggleLast')).state,delivery==='auto'?'active':'calling');
    const saved=grade(last);
    eq(saved.state,'unfinished');eq(saved.queue,last.queue);
    eq(saved.usedTicketIds,last.usedTicketIds);
    eq(saved.events.slice(-2).map(e=>e.type),['grade','unfinished']);
    eq(saved.results.length,1);eq(saved.attempts.length,1);
    assert.throws(()=>grade(saved));await copy(saved);
    const corrected=run(run(saved,'undo'),'correct',{studentId:'s0',grade:5,reason:'Проверка'});
    eq(corrected.state,'unfinished');eq(corrected.queue,last.queue);
    eq(corrected.results.at(-1).grade,5);eq(lessonSummary(corrected).total,1);
    const continued=run(corrected,'begin');
    eq(grade(continued).state,delivery==='auto'?'active':'calling');
    await copy(corrected);
  }
});
test('END02: замена, отложение, аварийная пауза и уход не переносят режим на следующего',async()=>{
  const last=run(first(),'toggleLast');
  const again=run(run(last,'replace',{reason:'task'}),'recover');
  eq(currentAttempt(again).lastAnswer,true);await copy(again);
  const saved=grade(run(again,'begin'));
  eq(saved.results.length,1);eq(saved.usedTicketIds.length,2);
  eq(lessonSummary(saved).spent,null);
  const deferred=run(last,'defer');eq(deferred.state,'unfinished');
  eq(deferred.queue.at(-1),'s0');eq(deferred.results,[]);
  eq(currentAttempt(run(deferred,'begin')).lastAnswer,undefined);await copy(deferred);
  const left=run(run(last,'pause'),'leave',{studentId:'s0'});
  eq(currentAttempt(run(left,'begin')).lastAnswer,undefined);
  assert.throws(()=>run(first('call'),'toggleLast'));
  eq(grade(run(first('auto',1,1),'toggleLast')).state,'completed');
  const timed=run(last,'grade',{grade:3},420000);
  eq(timed.stop,'time');eq(timed.state,'unfinished');await copy(timed);
});
test('END03: ещё один, несколько продлений, обычный план на новый урок и суммарное время',async()=>{
  for(const delivery of ['auto','call']){
    const initial=grade(grade(first(delivery,2)));
    eq(initial.stop,'plan');eq(canAddOne(initial,bank,initial.updatedAt),true);
    const added=run(initial,'oneMore');
    eq(added.candidateId??added.currentStudentId,initial.queue[0]);
    eq(segment(added).target,1);eq(segment(added).minutes,null);
    assert.throws(()=>run(added,'oneMore'));
    const more=grade(run(grade(added),'oneMore'));
    eq(more.stop,'plan');eq(more.attempts.length,4);eq(new Set(more.usedTicketIds).size,4);
    eq(lessonSummary(more),{total:4,size:9,answered:4,waiting:4,spent:delivery==='auto'?4000:8000});
    eq(lessonPlan(more),segment(initial));await copy(more);
    const normal=grade(run(more,'extend',{target:1,minutes:4,continuation:true}));
    eq(lessonSummary(normal).answered,5);eq(lessonPlan(normal).minutes,4);
    const tomorrow=run(normal,'extend',{target:1,minutes:7},86400000);
    eq(lessonSummary(tomorrow).answered,0);
    eq(lessonSummary(grade(tomorrow)).answered,1);await copy(tomorrow);
  }
});
test('END04: защита быстрого продления и проверка полей при восстановлении',()=>{
  const plan=grade(first('call',1));
  assert.throws(()=>run(plan,'oneMore',{},86400000));
  assert.throws(()=>run(run(plan,'unfinished'),'oneMore'));
  eq(canAddOne(plan,{tickets:[{}]},plan.updatedAt),false);
  const empty=run(first('call',1,1),'skip',{reason:'today'});
  assert.throws(()=>run(empty,'oneMore'));
  const timed=run(first('auto',1),'grade',{grade:4},421000);
  assert.throws(()=>run(timed,'oneMore'));
  const changed=run(plan,'oneMore');
  segment(changed).minutes=5;assert.throws(()=>checkSession(changed,bank));
  const bad=first();currentAttempt(bad).lastAnswer='false';assert.throws(()=>checkSession(bad,bank));
});
test('END05: сохранение перед звонком не расходует билет и не включает время паузы',async()=>{
  for(const active of [first('call'),run(first(),'toggleLast')]){
    const paused=run(active,'pause'),saved=run(paused,'unfinished',{},900000);
    eq(saved.state,'unfinished');eq(saved.currentAttemptId,active.currentAttemptId);
    eq(saved.usedTicketIds,active.usedTicketIds);eq(saved.queue,active.queue);
    eq(currentAttempt(saved)?.clock,currentAttempt(paused)?.clock);
    eq(lessonSummary(saved).spent,segment(paused).spent);
    const restored=run(saved,'begin');
    eq(restored.attempts.length,active.attempts.length);
    if(currentAttempt(active))eq(grade(restored).state,'unfinished');
    await copy(saved);
  }
});
