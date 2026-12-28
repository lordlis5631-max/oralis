import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {adaptBank,sealBank} from '../js/bank.js';
import {createSession,transition} from '../js/session.js';
import {backup,calculate,csv,parseBackup,tables} from '../js/results.js';
import {numberStudents,studentLabels} from '../js/student-names.js';

const raw=adaptBank(JSON.parse(file(new URL('../data/catalog.json',import.meta.url)))[0],
  JSON.parse(file(new URL('../data/prichastie_7_bank_120_v2.json',import.meta.url))));
const id='audit-102',hash='e'.repeat(64);
const bank=await sealBank({...raw,id,hash,key:id+'@'+raw.version+'#'+hash,tickets:raw.tickets.slice(0,5)});
const roster={id:'audit-102-class',name:'7А',archived:false,revision:0,updatedAt:0,students:[
  {id:'one',fullName:'Тестов Даниил',displayName:'',active:true},
  {id:'two',fullName:'Тестов Даниил',displayName:'',active:true},
  {id:'three',fullName:'Дежурный Пример',displayName:'',active:true}
]};
const cfg={present:['one','two'],title:'Аудит',date:'2026-12-07',topics:bank.topics,
  settings:{delivery:'auto',reading:10,answer:80,planned:70,nameMode:'short'}};
const step=(s,type,extra={})=>transition(s,{type,...extra},bank,{now:s.updatedAt+500,elapsed:100,rng:()=>0});
function completed() {
  let s=createSession(roster,bank,cfg,()=>.99,0);
  s=step(s,'begin');
  s=step(s,'replace',{reason:'technical'});
  s=step(s,'grade',{grade:3});
  return step(s,'grade',{grade:5});
}
const pack=(sessions)=>backup({classes:[roster],sessions,banks:[bank]});
const roundtrip=async (sessions)=>parseBackup(JSON.stringify(await pack(sessions)),[bank]);

test('AUD-08 and AUD-09: legacy duplicate names, stable numbers and explicit short-name override',()=>{
  const numbered=numberStudents(roster.students);
  assert.deepEqual(numbered.map((s)=>s.number),[1,2,3]);
  const full=studentLabels(roster.students,'full');
  assert.equal(full.get('one'),'Тестов Даниил · № 1');
  assert.equal(full.get('two'),'Тестов Даниил · № 2');
  assert.equal(studentLabels(numbered,'short').get('one'),'Ученик № 1');
  assert.equal(studentLabels([{...numbered[0],displayName:'Даниил'}],'short').get('one'),'Даниил');
  assert.equal(studentLabels([{...numbered[0],displayName:'Даниил'}],'number').get('one'),'Ученик № 1');
  assert.equal(studentLabels([numbered[1],numbered[0]],'number').get('two'),'Ученик № 2');
});

test('AUD-10: correction and annulment update metrics, preserve attempts, revision history and used tickets',async ()=>{
  const before=completed();
  assert.equal(before.state,'completed');
  assert.equal(calculate(before).mean,4);
  const corrected=step(before,'correct',{studentId:'one',grade:4,reason:'Сверка отметки'});
  assert.equal(calculate(corrected).mean,4.5);
  assert.deepEqual(calculate(corrected).distribution,{2:0,3:0,4:1,5:1});
  assert.equal(corrected.results.find((r)=>r.grade===3).supersededAt,corrected.updatedAt);
  const annulled=step(corrected,'annulResult',{studentId:'one'});
  assert.equal(annulled.attendance.one,'annulled');
  assert.equal(annulled.results.length,3);
  assert.deepEqual(annulled.usedTicketIds,before.usedTicketIds);
  assert.equal(annulled.attempts.length,before.attempts.length);
  assert.equal(annulled.attempts.find((a)=>a.status==='annulled_attempt').resultId,null);
  assert.equal(annulled.events.at(-1).type,'result_annulled');
  assert.equal(calculate(annulled).mean,5);
  assert.equal(calculate(annulled).checked,1);
  assert.equal(calculate(annulled).answerCount,1);
  assert.deepEqual(calculate(annulled).distribution,{2:0,3:0,4:0,5:1});
  const sheets=tables(annulled,bank,'name');
  assert.equal(sheets.Ведомость.find((row)=>row.at(-1)===1)[1],null);
  assert.match(csv(sheets.Ведомость),/Ответ аннулирован/);
  assert.ok(sheets.Попытки.some((row)=>row[2]==='Аннулирована'));
  assert.deepEqual((await roundtrip([annulled])).sessions[0],JSON.parse(JSON.stringify(annulled)));
  assert.throws(()=>step(annulled,'annulResult',{studentId:'one'}),/действующей отметки/);
});

test('AUD-10: permanent purge clears only the targeted result and attempts, retains anonymous used tickets',async ()=>{
  const other=completed();
  const before=step(completed(),'correct',{studentId:'one',grade:4,reason:'Сверка отметки'});
  const annulled=step(before,'annulResult',{studentId:'one'});
  const personAttempts=annulled.attempts.filter((a)=>a.studentId==='one');
  const erasedIds=[...personAttempts.map((a)=>a.id),...annulled.results.filter((r)=>r.studentId==='one').map((r)=>r.id)];
  const purged=step(annulled,'purgeResult',{studentId:'one'});
  assert.deepEqual(purged.classSnapshot,before.classSnapshot);
  assert.equal(purged.attendance.one,'ungraded');
  assert.deepEqual(purged.attempts,annulled.attempts.filter((a)=>a.studentId==='two'));
  assert.deepEqual(purged.results,annulled.results.filter((r)=>r.studentId==='two'));
  assert.ok(purged.events.every((e)=>e.studentId!=='one'&&!erasedIds.includes(e.attemptId)&&!erasedIds.includes(e.resultId)));
  assert.deepEqual(purged.usedTicketIds,before.usedTicketIds);
  const last=purged.events.at(-1);
  assert.deepEqual(Object.keys(last).sort(),['id','sessionId','ticketIds','timestamp','type']);
  assert.deepEqual(last.ticketIds,personAttempts.map((a)=>a.ticketId));
  assert.equal(calculate(purged).checked,1);
  assert.equal(calculate(purged).issued,3);
  assert.equal(tables(purged,bank).Попытки.length,2);
  assert.equal(tables(purged,bank).Ведомость.find((r)=>r.at(-1)===1)[3],'');
  const restored=await roundtrip([purged,other]);
  assert.deepEqual(restored.classes,[roster]);
  assert.deepEqual(restored.sessions[1],JSON.parse(JSON.stringify(other)));
  assert.deepEqual(restored.sessions[0],JSON.parse(JSON.stringify(purged)));
  const reopened=step(purged,'undo');
  const next=step(reopened,'retryAnswer');
  assert.ok(!purged.usedTicketIds.includes(next.attempts.at(-1).ticketId));
  await roundtrip([next]);
});

test('AUD-10: removal is restricted to completed sessions and identifiable records',()=>{
  const draft=createSession(roster,bank,cfg,()=>.99,0);
  const active=step(draft,'begin');
  for(const s of [draft,active,step(active,'pause'),step(active,'unfinished'),step(active,'cancelled')]){
    assert.throws(()=>step(s,'purgeResult',{studentId:'one'}),/завершённой/);
    assert.throws(()=>step(s,'annulResult',{studentId:'one'}),/завершённой/);
  }
  assert.throws(()=>step(completed(),'purgeResult',{studentId:'three'}),/нет попыток/);
  assert.throws(()=>step(completed(),'annulResult',{studentId:'three'}),/нет действующей отметки/);
});

test('AUD-07/AUD-10: erased ticket metadata cannot hide additional attempts or identify a pupil',async ()=>{
  const purged=step(completed(),'purgeResult',{studentId:'one'});
  for(const mutate of [
    (s)=>{s.events.pop();},
    (s)=>{s.events.at(-1).ticketIds.push(s.attempts[0].ticketId);},
    (s)=>{s.events.at(-1).ticketIds.push(s.events.at(-1).ticketIds[0]);},
    (s)=>{s.events.at(-1).studentId='one';}
  ]) {
    const data=structuredClone(await pack([purged]));
    mutate(data.sessions[0]);
    await assert.rejects(parseBackup(JSON.stringify(data)),/Копия/);
  }
});

