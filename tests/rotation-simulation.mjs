// Независимая сверка очередей с моделью на 18 проверочных с пропусками.
// В обеих сериях совпадают посещаемость, причины пропуска и исходный жребий.
import assert from 'node:assert/strict';
import {createSession,transition,shuffle} from '../js/session.js';
import {checkSession} from '../js/session-validation.js';
import {responseDate} from '../js/rotation.js';
import {bankFixture} from './literature-fixtures.mjs';

const banks=await Promise.all(['ru-8-oge-2','ru-8-oge-9','lit-8-kapitanskaya-dochka-vi-vii',
  'lit-8-kapitanskaya-dochka-viii-ix','lit-8-kapitanskaya-dochka-x-xi'].map(async id=>(await bankFixture(id)).bank));
const roster={id:'trial',name:'8Т',students:Array.from({length:30},(_,i)=>
  ({id:'s'+i,fullName:'Тест '+i,displayName:'',active:true}))};
const ids=roster.students.map(p=>p.id);
const sequence='012103014102013104',limits='455565465555655455',runs=100;
function plan(series) {
  let x=Math.imul(series,2654435761)^12313;
  function rand(){x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296;}
  return [...sequence].map((n,t)=>{
    const present=ids.filter((_,i)=>(i>=3||t<3||t>6)&&rand()>=.10);
    const skip=new Set(present.filter(()=>rand()<.05));
    const draws=[];
    const order=shuffle(present,()=>{const v=rand();draws.push(v);return v;});
    for (const id of ids) rand(); // Сохранить шаг моделирования предыдущего сравнения.
    return {bank:banks[n],target:Number(limits[t]),present,skip,order,draws};
  });
}
const start='2027-01-11';
for (const mode of ['random','balanced']) {
  let both=0,repeats=0,grades=0,skips=0,steps=0,works=0;
  for(let run=1;run<=runs;run++) {
    const records=new Map(ids.map(id=>[id,[]])),sessions=[];
    let previous=new Set(),lastSubject;
    for (const [t,{bank,target,present,skip,order,draws}] of plan(run).entries()) {
      const now=new Date(2027,0,11+t,9).getTime();
      const priority=id=>{
        const all=records.get(id),subject=all.filter(b=>b.subject===bank.subject).length;
        const byBank=all.filter(b=>b.id===bank.id).length;
        const penalty=previous.has(id)?(lastSubject===bank.subject?1e6:4096):0;
        return subject*8192+penalty+byBank*64+all.length;
      };
      const expected=order.slice();
      if (mode==='balanced') expected.sort((a,b)=>priority(a)-priority(b));
      let i=0;
      let s=createSession(roster,bank,{present,date:responseDate(now),title:'Проба',topics:bank.topics,
        settings:{reading:bank.reading,answer:bank.answer,nameMode:'number',target,distribution:{mode,since:start}},
        history:{sessions,banks}},()=>draws[i++],now);
      assert.deepEqual(s.queue,expected);
      checkSession(s,bank);
      function act(type,fields={}) {
        s=transition(s,{type,...fields},bank,{now:s.updatedAt+1000,elapsed:500,rng:()=>.37});
        checkSession(s,bank);steps++;
      }
      act('begin');
      const named=[],answered=[];
      for (const id of expected) {
        assert.equal(s.candidateId,id);named.push(id);
        if (skip.has(id)) {act('skip',{reason:'today'});skips++;continue;}
        act('open');act('grade',{grade:2+grades%4});grades++;
        records.get(id).push(bank);answered.push(id);
        if(answered.length===target)break;
      }
      assert.equal(s.stop,'plan');
      act('completed');
      assert.equal(new Set(s.usedTicketIds).size,target);
      assert.deepEqual(s.results.map(r=>r.studentId),answered);
      assert.deepEqual(s.events.filter(e=>e.type==='call').map(e=>e.studentId),named);
      if(named.some(id=>previous.has(id))) repeats++;
      sessions.push(s);works++;
      previous=new Set(named);lastSubject=bank.subject;
    }
    both+=[...records.values()].filter(list=>new Set(list.map(b=>b.subject)).size===2).length;
  }
  assert.equal(grades,90*runs);
  console.log('PASS',mode,'· серий',runs,'· проверочных',works,'· переходов',steps,'· оценок',grades,
    '· пропусков после вызова',skips,'· оба предмета в среднем',both/runs,'из 30 · пересечение соседних работ',
    repeats,'из',runs*(sequence.length-1));
}
