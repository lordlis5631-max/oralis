import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bankFixture} from './literature-fixtures.mjs';
import {createSession,transition,currentAttempt} from '../js/session.js';
import {checkSession} from '../js/session-validation.js';
import {backup,parseBackup,calculate,rowsFor,tables} from '../js/results.js';
import {lessonProgress,remainingTime} from '../js/lesson.js';

const eq=assert.deepEqual;
const morning=new Date(2027,0,18,8).getTime();
const day=86400000;
const timetable=[
  ['8А','ru-8-oge-2',26],
  ['7А','ru-7-participle',28,{answer:80}],
  ['7Г','lit-7-taras-bulba-iv-v',30,{target:null,minutes:35}],
  ['8Б','lit-8-kapitanskaya-dochka-final',29],
  ['8Г','ru-8-oge-9',31,{delivery:'auto'}],
  ['8А','lit-8-kapitanskaya-dochka-viii-ix',28]
];

// Ускоренные часы. UUID случайны, порядок учеников и выдач воспроизводим.
test('W10: шесть уроков, пять классов, 51 новая отметка, общая копия и продолжение на следующий день',async()=>{
  const fixture=JSON.parse(await readFile('tests/fixtures/demo_classes.json','utf8'));
  const classes=fixture.classes.map(c=>({...c,archived:false,revision:1,updatedAt:morning-8*day,
    students:c.students.map(p=>({...p,fullName:p.displayName,displayName:'',active:true}))}));
  const sessions=[],banks=[];
  for (const [i,[name,id,n,options]] of timetable.entries()) {
    const {bank}=await bankFixture(id);
    banks.push(bank);
    const roster=classes.find(c=>c.name===name);
    const present=roster.students.slice(0,n).map(p=>p.id);
    const start=morning+i*55*60000;
    let seed=12000+i;
    const rng=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/2**32);
    let s=createSession(roster,bank,{title:'Проба',present,topics:bank.topics,date:i===3?'2027-01-11':'2027-01-18',
      settings:{reading:10,answer:60,nameMode:'number',target:5,minutes:7,...options}},rng,i===3?start-7*day:start);
    function step(type,elapsed=0,fields={},gap=0) {
      s=transition(s,{type,...fields},bank,{now:s.updatedAt+elapsed+gap,elapsed,rng});
      checkSession(s,bank);
      eq(new Set(s.usedTicketIds).size,s.usedTicketIds.length);
    }
    function answer(count,ms=60000,wait=6000) {
      for(let j=0;j<count;j++){
        if(s.state==='calling')step('open',wait);
        step('grade',ms,{grade:4});
      }
    }
    step('begin');
    if(i===0) {
      for(const reason of ['absent','postpone','today'])step('skip',1000,{reason});
      step('undoSkip');eq(s.usedTicketIds,[]);
      step('pause');step('arrive',0,{studentId:roster.students[n].id});step('begin',0,{},25000);
      step('open',6000);step('replace',10000,{reason:'interference'});answer(5);
      step('unfinished');
    } else if(i===1) {
      answer(4,90000,12000);eq(remainingTime(s),12000);
      step('open',12000);eq(s.stop,'time');step('unfinished');
    } else if(i===2) {
      step('pause');step('leave',0,{studentId:s.queue.at(-1)});step('begin');
      step('open');for(let j=0;j<2;j++)step('replace',5000,{reason:'technical'});
      step('defer',10000);answer(17);step('unfinished');
      assert.match(lessonProgress(s),/За всю проверочную 17 из 30/);
      step('begin',0,{},25000);answer(12);eq(s.state,'completed');
    } else if(i===3) {
      const skipped=s.candidateId;
      step('skip',0,{reason:'today'});answer(5);step('unfinished');
      step('extend',0,{target:5,minutes:7,returnToday:true},start-s.updatedAt);
      eq(s.queue.at(-1),skipped);
      assert.throws(()=>step('undo'),/части опроса/);
      answer(5);step('undo');step('restoreGrade');
      eq(rowsFor(s,bank,'name','','latest').length,5);step('unfinished');
    } else if(i===4) {
      answer(1);const pupil=s.currentStudentId;
      step('undo',2000);step('correct',0,{studentId:s.currentStudentId,grade:5,reason:'Правка'});
      eq(s.currentStudentId,pupil);answer(4);eq(calculate(s).interrupted,1);step('completed');
    } else {
      answer(1);step('open',6000);step('checkpoint',21000);
      const attempt=s.currentAttemptId;
      step('recover');step('begin',0,{},40000);eq(s.currentAttemptId,attempt);
      answer(1,39000);answer(1);step('open',6000);step('unfinished',38000);
      eq(currentAttempt(s).clock.spent,38000);
    }
    sessions.push(s);
  }
  const copy=await parseBackup(JSON.stringify(await backup({classes,sessions,banks})));
  eq(copy.classes,classes);eq(copy.sessions,sessions);
  eq(copy.sessions.filter(s=>s.state==='unfinished').length,4);
  eq(copy.sessions.map((s,i)=>{
    const graded=rowsFor(s,banks[i],'name','','2027-01-18');
    const total=tables(s,banks[i]).Ведомость.slice(1).filter(r=>r[1]!==null).length;
    return [graded.length,total,s.usedTicketIds.length];
  }),[[5,5,6],[4,4,4],[29,29,32],[5,10,10],[5,5,6],[3,3,4]]);
  const saved=copy.sessions.at(-1),bank=banks.at(-1);
  const next=transition(saved,{type:'begin'},bank,{now:saved.updatedAt+day});
  const graded=transition(next,{type:'grade',grade:4},bank,{now:next.updatedAt+32000,elapsed:32000});
  checkSession(graded,bank);
  const tomorrow=rowsFor(graded,bank,'name','','2027-01-19');
  eq(tomorrow.map(r=>r.result.attemptId),[saved.currentAttemptId]);
  eq(graded.usedTicketIds,saved.usedTicketIds);
});
