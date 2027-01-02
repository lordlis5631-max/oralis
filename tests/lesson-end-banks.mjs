// Урок с продолжением на всех редакциях. Только синтетические данные.
import assert from 'node:assert/strict';
import {bankFixture,catalog} from './literature-fixtures.mjs';
import {createSession,transition} from '../js/session.js';
import {lessonPlan,lessonSummary} from '../js/lesson.js';
import {checkSession} from '../js/session-validation.js';
import {backup,parseBackup} from '../js/results.js';

const roster={id:'bell',name:'8Т',revision:1,archived:false,updatedAt:1,
  students:Array.from({length:30},(_,i)=>({id:'p'+i,fullName:'Тест '+i,displayName:'',active:true}))};
const eq=assert.deepEqual,rng=()=>.999;
const date='2027-01-12',at=+new Date(date+'T10:00:00');
let count=0,grades=0;
for(const {id,version} of catalog){
  const {bank}=await bankFixture(id,{version});
  for(const delivery of ['call','auto']){
    let s=createSession(roster,bank,{date,title:bank.topics[0],topics:bank.topics,
      present:roster.students.map(x=>x.id),settings:{reading:bank.reading,answer:bank.answer,
        nameMode:'number',target:5,minutes:7,delivery}},rng,at);
    function act(type,props={},elapsed=1000){
      s=transition(s,{type,...props},bank,{now:s.updatedAt+elapsed,elapsed,rng});
      checkSession(s,bank);
    }
    act('begin');
    for(let n=1;n<=30;n++){
      if (n===4){
        eq(s.state,'unfinished');
        const packet=await backup({classes:[roster],banks:[bank],sessions:[s]});
        const restored=await parseBackup(JSON.stringify(packet));
        eq(restored.sessions,[s]);s=restored.sessions[0];
        act('extend',{target:5,minutes:7},86400000);
      } else if(n>8){
        eq(s.stop,'plan');act('oneMore');
      }
      if(delivery==='call')act('open');
      eq(s.currentStudentId,'p'+(n-1));
      if(n===3)act('toggleLast');
      act('grade',{grade:2+n%4});
      eq(s.results.length,n);
      eq(lessonSummary(s).answered,n<=3?n:n-3);
      eq(lessonPlan(s).target,5);
      grades++;
    }
    eq(s.state,'completed');eq(s.attempts.length,30);eq(new Set(s.usedTicketIds).size,30);
    eq(s.events.filter(e=>e.type==='call').length,delivery==='call'?30:0);
    const packet=await backup({classes:[roster],banks:[bank],sessions:[s]});
    eq((await parseBackup(JSON.stringify(packet))).sessions,[s]);
    count++;
  }
}
assert.equal(count,catalog.length*2);
console.log('PASS END11: редакций '+catalog.length+', проверочных '+count+', оценок '+grades+
  '. L, JSON, новый урок, 22 быстрых продления подряд, 30 уникальных билетов в каждой работе, оба режима выдачи.');
