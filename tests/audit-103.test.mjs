import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {adaptBank,sealBank} from '../js/bank.js';
import {createSession,transition} from '../js/session.js';
import {planRosterDeletion} from '../js/roster.js';
import {backup,calculate,parseBackup,rowsFor,tables} from '../js/results.js';

const raw=adaptBank(JSON.parse(file(new URL('../data/catalog.json',import.meta.url)))[0],
  JSON.parse(file(new URL('../data/prichastie_7_bank_120_v2.json',import.meta.url))));
const hash='f'.repeat(64),id='audit-103';
const bank=await sealBank({...raw,id,hash,key:id+'@'+raw.version+'#'+hash,tickets:raw.tickets.slice(0,8)});
const roster={id:'audit103',name:'7А',archived:false,revision:0,updatedAt:0,students:[
  {id:'one',fullName:'Списков Алексей',displayName:'Первый',active:true},
  {id:'two',fullName:'Списков Алексей',displayName:'Второй',active:true},
  {id:'three',fullName:'Тестов Даниил',displayName:'',active:true},
  {id:'absent',fullName:'Примерова Кира',displayName:'',active:true}
]};
const cfg={present:['one','two','three'],title:'Проверочная для теста',date:'2026-12-07',topics:bank.topics,
  settings:{delivery:'auto',reading:10,answer:80,planned:70,nameMode:'number'}};
const draft=(group=roster,settings=cfg)=>createSession(group,bank,settings,()=>.999,0);
const run=(s,type,options={})=>transition(s,{type,...options},bank,{now:s.updatedAt+500,elapsed:100,rng:()=>0});
const completed=(group=roster)=>{
  let s=draft(group);
  for(const [type,options] of [['begin'],['replace',{reason:'technical'}],['defer'],['grade',{grade:4}],['grade',{grade:5}],['grade',{grade:2}]]) {
    s=run(s,type,options);
  }
  assert.equal(s.state,'completed');
  return s;
};
const positions=(s)=>Object.fromEntries(rowsFor(s,bank).map((r)=>[r.student.id,r.position]));
const roundtrip=async (classes,sessions)=>parseBackup(JSON.stringify(await backup({classes,sessions,banks:[bank]})),[bank]);

test('AUD-11: purging returns no tickets and leaves historical call numbers stable after replacements and recalls',async ()=>{
  const before=completed();
  assert.deepEqual(positions(before),{one:1,two:2,three:3,absent:undefined});
  const first=run(before,'purgeResult',{studentId:'one'});
  assert.equal(first.events.at(-1).ticketIds.length,3);
  assert.deepEqual(positions(first),{one:undefined,two:2,three:3,absent:undefined});
  assert.equal(tables(first,bank).Ведомость.find((row)=>row.at(-1)===2)[4],2);
  assert.deepEqual(first.usedTicketIds,before.usedTicketIds);
  const second=run(first,'purgeResult',{studentId:'two'});
  assert.equal(positions(second).three,3);
  const copied=(await roundtrip([roster],[second])).sessions[0];
  assert.equal(positions(copied).three,3);
  assert.equal(rowsFor(copied,bank,'call')[0].student.id,'three');
});

test('AUD-12: removing a current student or class preserves historical snapshots in keep mode',()=>{
  const existing=completed();
  const pupil=planRosterDeletion(roster,[existing],{studentId:'one',mode:'keep'},10000);
  assert.deepEqual(pupil.roster.students.map((s)=>[s.id,s.number]),[['two',2],['three',3],['absent',4]]);
  assert.equal(pupil.roster.revision,1);
  assert.deepEqual(pupil.updateSessions,[]);
  assert.deepEqual(pupil.removeSessions,[]);
  const group=planRosterDeletion(roster,[existing],{mode:'keep'});
  assert.deepEqual(group,{roster:null,removeSessions:[],updateSessions:[]});
  assert.equal(existing.classSnapshot.students[0].fullName,roster.students[0].fullName);
  assert.equal(calculate(existing).checked,3);
});

test('AUD-12: full pupil removal erases its details only in linked histories and keeps survivor IDs and call numbers',async ()=>{
  const sameTitleOtherClass=completed({...roster,id:'other'});
  const affected=completed();
  const absentOnly=run(draft(),'cancelled');
  const before=structuredClone(affected);
  const plan=planRosterDeletion(roster,[affected,sameTitleOtherClass,absentOnly],{studentId:'one',mode:'erase'},10000);
  assert.equal(plan.updateSessions.length,2);
  const [clean,noAttempts]=plan.updateSessions;
  assert.equal(clean.classSnapshot.students.find((s)=>s.id==='one'),undefined);
  assert.equal(Object.hasOwn(clean.attendance,'one'),false);
  assert.ok(clean.events.every((e)=>e.studentId!=='one'));
  assert.ok(!JSON.stringify(clean).includes('Первый'));
  assert.deepEqual(clean.attempts,before.attempts.filter((a)=>a.studentId!=='one'));
  assert.deepEqual(clean.results,before.results.filter((r)=>r.studentId!=='one'));
  assert.deepEqual(clean.usedTicketIds,before.usedTicketIds);
  assert.equal(clean.revision,affected.revision+1);
  assert.equal(calculate(clean).present,2);
  assert.equal(calculate(clean).checked,2);
  assert.equal(calculate(clean).mean,4.5);
  assert.deepEqual(calculate(clean).distribution,{2:0,3:0,4:1,5:1});
  assert.deepEqual(positions(clean),{two:2,three:3,absent:undefined});
  assert.ok(noAttempts.classSnapshot.students.every((s)=>s.id!=='one'));
  assert.deepEqual(noAttempts.queue,absentOnly.queue.filter((p)=>p!=='one'));
  assert.deepEqual(affected,before);
  const restored=await roundtrip([plan.roster],[clean,noAttempts,sameTitleOtherClass]);
  assert.deepEqual(restored.sessions,JSON.parse(JSON.stringify([clean,noAttempts,sameTitleOtherClass])));
  assert.equal(positions(restored.sessions[0]).three,3);
});

test('AUD-12: erasing the only pupil leaves a valid empty closed history',async ()=>{
  const group={...roster,students:[roster.students[0]]};
  const s=run(run(draft(group,{...cfg,present:['one']}),'begin'),'grade',{grade:5});
  const deletion=planRosterDeletion(group,[s],{studentId:'one',mode:'erase'});
  const [empty]=deletion.updateSessions;
  const stats=calculate(empty);
  assert.equal(stats.present,0);
  assert.equal(stats.checked,0);
  assert.equal(stats.mean,null);
  assert.deepEqual(empty.classSnapshot.students,[]);
  assert.deepEqual(empty.usedTicketIds,s.usedTicketIds);
  assert.ok((await roundtrip([deletion.roster],[empty])).sessions.length);
});

test('AUD-12: full class deletion includes only linked closed sessions',()=>{
  const first=completed();
  const cancelled=run(draft(),'cancelled');
  const other=completed({...roster,id:'other'});
  const plan=planRosterDeletion(roster,[first,other,cancelled],{mode:'erase'});
  assert.deepEqual(plan,{roster:null,removeSessions:[first.id,cancelled.id],updateSessions:[]});
  assert.equal(calculate(other).mean,11/3);
});

test('AUD-12: both irreversible modes are blocked by a related unfinished session including absent pupils',()=>{
  const base=draft();
  const active=run(base,'begin');
  for(const live of [base,active,run(active,'pause'),run(active,'unfinished')]) {
    for(const mode of ['keep','erase']) {
      for(const studentId of [undefined,'absent','one']) {
        assert.throws(()=>planRosterDeletion(roster,[live],{studentId,mode}),/завершите связанную проверочную/);
      }
    }
  }
  const differentClass=draft({...roster,id:'outside'});
  assert.doesNotThrow(()=>planRosterDeletion(roster,[differentClass],{studentId:'one',mode:'erase'}));
  const unrelatedPupils=draft({...roster,students:roster.students.slice(0,3)});
  assert.doesNotThrow(()=>planRosterDeletion(roster,[unrelatedPupils],{studentId:'absent',mode:'erase'}));
  assert.throws(()=>planRosterDeletion(roster,[],{studentId:'missing',mode:'keep'}),/уже удалён/);
});
