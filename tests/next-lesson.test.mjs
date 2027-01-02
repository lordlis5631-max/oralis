import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition} from '../js/session.js';
import {lessonQueue,lessonDay,nextDay,countSegment,remainingTime} from '../js/lesson.js';
import {checkSession} from '../js/session-validation.js';
import {backup,parseBackup,calculate,rowsFor} from '../js/results.js';
import {bankFixture} from './literature-fixtures.mjs';

const {bank}=await bankFixture('ru-8-oge-9');
const date='2027-01-11',start=+new Date(date+'T23:50:00'),later=+new Date('2027-01-14T09:00:00');
const eq=assert.deepEqual;
const roster={id:'next',name:'8Т',revision:1,archived:false,updatedAt:1,
  students:Array.from({length:10},(_,i)=>({id:'n'+i,fullName:'Тест '+(i%8),displayName:'',active:true}))};
const fixed=()=>.999;
function make(delivery='call',mode='random'){
  return createSession(roster,bank,{date,title:'Урок',topics:bank.topics,
    present:roster.students.slice(0,8).map(p=>p.id),notToday:['n6','n7'],history:{sessions:[],banks:[bank]},
    settings:{delivery,reading:10,answer:60,nameMode:'short',target:5,minutes:7,distribution:{mode,since:date}}},fixed,start);
}
function step(s,type,options={},now=s.updatedAt+1000){
  const next=transition(s,{type,...options},bank,{rng:fixed,now,elapsed:1000});
  checkSession(next,bank);
  return next;
}
async function roundTrip(s){
  const packet=await backup({classes:[roster],banks:[bank],sessions:[s]});
  const restored=await parseBackup(JSON.stringify(packet));
  eq(restored.sessions,[s]);
}

test('NL01: местная полночь, восстановление вкладки и дата последнего урока',()=>{
  const call=step(make(),'begin');
  const saved=step(call,'unfinished');
  eq(lessonDay(saved),date);
  eq(nextDay(saved,+new Date('2027-01-11T23:59:59')),false);
  eq(nextDay(saved,+new Date('2027-01-12T00:00:00')),true);
  eq(nextDay(saved,start-86400000),false);
  eq(lessonDay(step(call,'recover',{},later)),date);
  const next=step(saved,'extend',{minutes:7,target:5},later);
  eq(lessonDay(next),'2027-01-14');
  eq(nextDay(next,later),false);
  eq(remainingTime(next),420000);
  eq(next.candidateId,saved.candidateId);
  eq(next.events.filter(e=>e.type==='call').length,1);
  eq(step(saved,'begin').segments,saved.segments);
});

test('NL02: выборочный возврат, новая посещаемость и старые результаты в обоих режимах',async()=>{
  for(const delivery of ['auto','call']) for(const mode of ['random','balanced']){
    let s=step(make(delivery,mode),'begin');
    if(delivery==='call')s=step(s,'open');
    s=step(s,'grade',{grade:4});
    if(delivery==='auto'){s=step(s,'pause');s=step(s,'defer');}
    else {s=step(s,'skip',{reason:'postpone'});s=step(s,'pause');}
    s=step(s,'leave',{studentId:'n4'});
    s=step(s,'unfinished');
    const prior=structuredClone(s);
    const opts={returnIds:['n9','n6','n4'],absentIds:['n2'],target:5,minutes:7};
    const expected=['n3','n5','n1','n4','n6','n9'];
    eq(lessonQueue(s,opts).queue,expected);
    const next=step(s,'extend',opts,later);
    eq(s,prior);eq(next.revision,s.revision+1);
    eq(next.results,s.results);eq(next.settings,s.settings);
    eq([next.attendance.n2,next.attendance.n7,next.attendance.n8],['absent','today','absent']);
    eq(next.events.filter(e=>e.type==='arrive').map(e=>[e.studentId,e.prior]),[['n4','left_ungraded'],['n6','today'],['n9','absent']]);
    eq(next.queue,delivery==='auto'?expected.slice(1):expected);
    eq(next.currentStudentId??next.candidateId,'n3');
    eq(next.usedTicketIds.slice(0,s.usedTicketIds.length),s.usedTicketIds);
    eq(next.usedTicketIds.length,s.usedTicketIds.length+Number(delivery==='auto'));
    eq([next.segments.at(-1).capacity,countSegment(next),calculate(next).checked],[6,0,1]);
    assert.throws(()=>step(next,'undo'));
    const answer=delivery==='auto'?next:step(next,'open');
    const marked=step(answer,'grade',{grade:5});
    eq(new Set(marked.usedTicketIds).size,marked.usedTicketIds.length);
    eq(countSegment(marked),1);
    eq(rowsFor(marked,bank).filter(r=>r.result).map(r=>r.part).sort(),[1,2]);
    await roundTrip(marked);
  }
});

test('NL03: пустая очередь, недопустимые изменения и исчерпание не изменяют снимок',async()=>{
  let s=step(make(),'begin');
  while(s.state==='calling')s=step(s,'skip',{reason:'absent'});
  s=step(s,'unfinished');
  const old=structuredClone(s);
  for(const data of [{},{returnIds:['n6','n6']},{returnIds:['missing']},{returnIds:['n3'],absentIds:['n3']},
    {returnIds:['n6'],target:2},{returnIds:['n2'],minutes:0},{returnIds:['n4'],returnToday:true},{returnIds:null}])
    assert.throws(()=>step(s,'extend',data));
  assert.throws(()=>transition(s,{type:'extend',returnIds:['n6']},{...bank,tickets:[]}));
  eq(s,old);
  const next=step(s,'extend',{returnIds:['n8'],target:1},later);
  eq(next.queue,['n8']);eq(next.lastSkip,null);eq(next.round,[]);
  await roundTrip(next);
  const held=step(step(step(next,'open'),'grade',{grade:5}),'unfinished');
  for(const field of ['absentIds','returnIds'])assert.throws(()=>step(held,'extend',{[field]:['n8'],returnToday:field==='absentIds'}));
});

test('NL04: защита показанного билета, незаконченной правки и закрытой работы',()=>{
  const active=step(step(make(),'begin'),'open');
  const interrupted=step(active,'unfinished');
  const restored=step(interrupted,'begin',{},later);
  eq(restored.currentAttemptId,active.currentAttemptId);
  eq(restored.usedTicketIds,active.usedTicketIds);
  eq(restored.attempts[0].clock.spent,interrupted.attempts[0].clock.spent);
  const graded=step(restored,'grade',{grade:5});
  for(const s of [active,interrupted,step(graded,'completed'),step(step(graded,'undo'),'unfinished')]){
    assert.throws(()=>step(s,'extend',{returnIds:['n6']}));
  }
});
