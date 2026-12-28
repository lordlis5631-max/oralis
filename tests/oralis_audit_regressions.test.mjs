// Adapted from the independent auditor's oralis_audit_regressions.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {createHash} from 'node:crypto';
import {adaptBank,combineBanks,parsePublicBank,publicBankFile,sealBank} from '../js/bank.js';
import {createSession,transition} from '../js/session.js';
import {backup,parseBackup,rowsFor,tables} from '../js/results.js';
import {numberStudents,studentLabels} from '../js/student-names.js';
import {applyRoster,sortNames} from '../js/roster.js';

const bytes=file(new URL('../data/prichastie_7_bank_120_v2.json',import.meta.url));
const original=adaptBank(JSON.parse(file(new URL('../data/catalog.json',import.meta.url)))[0],JSON.parse(bytes));
const hash=createHash('sha256').update(bytes).digest('hex');
const bank=await sealBank({...original,hash,key:original.id+'@'+original.version+'#'+hash});
const roster={id:'audit-class',name:'7А',students:[1,2].map(n=>({id:'s'+n,fullName:'Тест '+n,displayName:'',active:true})),revision:0,archived:false,updatedAt:1};
const cfg={present:['s1','s2'],title:'Причастие',date:'2026-12-07',topics:['Причастие'],settings:{delivery:'auto',reading:10,answer:80,nameMode:'short',planned:70}};
const create=(b=bank,c=cfg)=>createSession(roster,b,c,()=>0.99999,0);
const run=(s,type,opts={},b=bank,elapsed=1000)=>transition(s,{type,...opts},b,{now:s.updatedAt+1000,elapsed,rng:()=>0});
const pack=(s,b=bank)=>backup({classes:[roster],sessions:[s],banks:[b]});
const active=()=>run(run(create(),'begin'),'grade',{grade:5});
const parse=(data,known)=>parseBackup(JSON.stringify(data),known);
const roundtrip=async (s,b=bank)=>assert.deepEqual((await parse(await pack(s,b))).sessions[0],JSON.parse(JSON.stringify(s)));
const smallBank=async ()=>{
  const {snapshotHash,snapshotVersion,...data}=bank;
  const id='audit-small',hash='b'.repeat(64);
  return sealBank({...data,id,hash,key:id+'@'+bank.version+'#'+hash,tickets:bank.tickets.slice(0,2)});
};
function oldCopy(copy) {
  const serialized=JSON.parse(JSON.stringify(copy));
  serialized.version=1;
  for (const b of serialized.banks) {
    delete b.snapshotHash;
    delete b.snapshotVersion;
  }
  return serialized;
}

test('AUD-01: boundary exhaustion survives an export with 2 and 120 tickets; v1 nullable student migrates',async ()=>{
  for (const b of [await smallBank(),bank]) {
    let s=run(create(b),'begin',{},b);
    for(let i=1;i<b.tickets.length;i++) s=run(s,'replace',{reason:'interference'},b);
    s=run(s,'grade',{grade:5},b);
    s=run(s,'unfinished',{},b);
    assert.equal(s.blocked,true);
    assert.equal(s.currentStudentId,null);
    assert.deepEqual(s.queue,['s2']);
    assert.equal(s.usedTicketIds.length,b.tickets.length);
    assert.equal(s.results[0].grade,5);
    assert.equal(Object.hasOwn(s.events.find((e)=>e.type==='exhausted'),'studentId'),false);
    await roundtrip(s,b);
    const old=oldCopy(await pack(s,b));
    old.sessions[0].events.find((e)=>e.type==='exhausted').studentId=null;
    assert.deepEqual((await parse(old,[b])).sessions[0],JSON.parse(JSON.stringify(s)));
    const grade=old.sessions[0].events.find((e)=>e.type==='grade');
    grade.studentId=null;
    await assert.rejects(parse(old,[b]),/журнал событий/);
  }
});

test('AUD-02: closed with an open attempt and active without an attempt are rejected',async ()=>{
  const completed=await pack(active());
  completed.sessions[0].state='completed';
  completed.sessions[0].endedAt=completed.sessions[0].updatedAt;
  await assert.rejects(parse(completed),/закрытый сеанс/);
  const empty=await pack(run(active(),'leave',{studentId:'s2'}));
  const s=empty.sessions[0];
  s.state='active';
  s.endedAt=null;
  s.attendance.s2='waiting';
  s.queue.push('s2');
  await assert.rejects(parse(empty),/активный сеанс без ответа/);
});

test('AUD-02: corrupted time, queue, blocked, result, correction and ID links are rejected',async ()=>{
  const changes=[
    (s)=>{s.updatedAt=s.createdAt-1;},
    (s)=>{s.endedAt=s.updatedAt;},
    (s)=>{s.queue.push(s.currentStudentId);},
    (s)=>{s.blocked=true;},
    (s)=>{s.attempts[0].clock.spent+=17;},
    (s)=>{s.attempts[0].readingMs+=17;},
    (s)=>{s.attempts.at(-1).pauseStartedAt=s.updatedAt;},
    (s)=>{s.results[0].attemptId=s.currentAttemptId;},
    (s)=>{s.results[0].revision=2;},
    (s)=>{s.correction={attemptId:s.attempts[0].id,prior:5};},
    (s)=>{delete s.events.find((e)=>e.type==='issue').studentId;}
  ];
  for (const mutate of changes) {
    const data=await pack(active());
    mutate(data.sessions[0]);
    await assert.rejects(parse(data),/Копия/);
  }
});

test('AUD-02: full backup round-trip at legal transitions, including correction and pause without an attempt',async ()=>{
  let s=create();
  await roundtrip(s);
  for(const [type,opts] of [
    ['order',{studentId:'s2'}],['pause',{}],['begin',{}],['checkpoint',{}],['recover',{}],
    ['extra',{seconds:15,reason:'Пауза'}],['replace',{reason:'technical',fromPause:true}],['pause',{}],
    ['defer',{}],['begin',{}],['grade',{grade:5}],['undo',{}],['unfinished',{}],
    ['correct',{grade:4,studentId:'s1',reason:'Уточнение'}],['leave',{studentId:'s2'}]
  ]) {
    s=run(s,type,opts);
    await roundtrip(s);
  }
  assert.equal(s.state,'completed');
  for(const terminal of ['unfinished','cancelled','completed']) await roundtrip(run(active(),terminal));
  await roundtrip(run(run(active(),'undo'),'retryAnswer'));
  const sparse=create(bank,{...cfg,present:['s1']});
  await roundtrip(run(sparse,'arrive',{studentId:'s2'}));
});

test('AUD-03: normalized snapshot digest survives key reordering and detects changed content or omitted digest',async ()=>{
  const data=await pack(active());
  const ordered=JSON.stringify(data,(_,value)=>value&&typeof value==='object'&&!Array.isArray(value)?
    Object.fromEntries(Object.entries(value).reverse()):value);
  assert.equal((await parseBackup(ordered)).banks[0].snapshotHash,bank.snapshotHash);
  const changed=structuredClone(data);
  changed.banks[0].tickets[0].blocks[0].items[0].answer='Заменённый ключ';
  await assert.rejects(parse(changed),/контрольная сумма/);
  delete changed.banks[0].snapshotHash;
  delete changed.banks[0].snapshotVersion;
  await assert.rejects(parse(changed),/контрольная сумма/);
  changed.version=1;
  await assert.rejects(parse(changed,[bank]),/разные снимки/);
  const legacy=oldCopy(data);
  assert.equal((await parse(legacy,[bank])).banks[0].snapshotHash,bank.snapshotHash);
});

test('AUD-03: public file with a canonical digest carries only bank fields; conflicting identity is rejected',async ()=>{
  const portable=await publicBankFile({...bank,privateRoster:roster});
  assert.equal(Object.hasOwn(portable.bank,'privateRoster'),false);
  assert.equal(JSON.stringify(portable).includes('audit-class'),false);
  assert.deepEqual(await parsePublicBank(JSON.stringify(portable)),bank);
  const changed=structuredClone(portable);
  delete changed.bank.snapshotVersion;
  delete changed.bank.snapshotHash;
  changed.bank.tickets[0].blocks[0].items[0].prompt+=' Подмена';
  const resealed=await sealBank(changed.bank);
  assert.throws(()=>combineBanks([bank],[resealed]),/разные снимки/);
  await assert.rejects(parsePublicBank(JSON.stringify(changed)),/контрольная сумма/);
});

test('AUD-05: the last current or queued student may leave; zero added grades and legacy vacancy migrates',async ()=>{
  const answered=run(active(),'pause');
  const absent=run(answered,'leave',{studentId:answered.currentStudentId});
  assert.deepEqual(absent.results,answered.results);
  assert.equal(absent.attendance.s2,'left_ungraded');
  assert.deepEqual([absent.state,absent.currentStudentId,absent.queue.length],['completed',null,0]);
  await roundtrip(absent);
  const paused=run(create(bank,{...cfg,present:['s1']}),'pause');
  const queued=run(paused,'leave',{studentId:'s1'});
  assert.equal(queued.state,'completed');
  assert.equal(queued.results.length,0);
  await roundtrip(queued);
  const legacy=oldCopy(await pack(queued));
  legacy.sessions[0].state='paused';
  legacy.sessions[0].endedAt=null;
  legacy.sessions[0].events.pop();
  assert.equal((await parse(legacy)).sessions[0].state,'completed');
});

test('AUD-06: confirmed withdrawal uses the same attempt and remaining time; no grading during exhaustion',async ()=>{
  const b=await smallBank();
  let s=run(create(b),'begin',{},b);
  s=run(s,'replace',{reason:'technical'},b);
  s=run(s,'pause',{},b);
  const paused=s.attempts.at(-1);
  s=run(s,'replace',{reason:'other',fromPause:true},b);
  assert.equal(s.blocked,true);
  assert.equal(s.attempts.at(-1).pauseStartedAt,paused.pauseStartedAt);
  assert.throws(()=>run(s,'grade',{grade:5},b));
  assert.throws(()=>run(s,'withdrawReplacement',{confirmed:false},b));
  const saved=run(s,'unfinished',{},b);
  await roundtrip(saved,b);
  const restored=run(saved,'withdrawReplacement',{confirmed:true},b);
  assert.equal(restored.blocked,false);
  assert.equal(restored.currentAttemptId,s.currentAttemptId);
  assert.equal(restored.attempts.at(-1).clock.spent,paused.clock.spent);
  assert.deepEqual(restored.usedTicketIds,s.usedTicketIds);
  assert.equal(restored.events.at(-1).type,'replacement_withdrawn');
  await roundtrip(restored,b);
  const stopped=run(s,'completed',{},b);
  assert.equal(stopped.state,'completed');
  assert.deepEqual(stopped.results,[]);
  await roundtrip(stopped,b);
  const graded=run(restored,'grade',{grade:4},b);
  assert.equal(graded.results[0].grade,4);
  assert.equal(graded.usedTicketIds.length,2);
  assert.equal(graded.currentAttemptId,null);
  assert.throws(()=>run(graded,'withdrawReplacement',{confirmed:true},b));
  await roundtrip(graded,b);
});

test('Стабильный номер различает одинаковые ФИ и краткие имена, в том числе после сортировки',()=>{
  const students=numberStudents([
    {id:'b',fullName:'Васильев Илья',displayName:'ИЛЬЯ',active:true},
    {id:'a',fullName:'Васильев Илья',displayName:'Илья',active:true},
    {id:'c',fullName:'Андреев Илья',displayName:'Илья',active:true},
    {id:'d',fullName:'Демин Иван',displayName:'',active:false}
  ]);
  assert.equal(studentLabels(students,'short').get('b'),'ИЛЬЯ · № 1');
  assert.equal(studentLabels(students,'short').get('a'),'Илья · № 2');
  assert.equal(studentLabels(students,'full').get('b'),'Васильев Илья · № 1');
  assert.equal(studentLabels(students,'full').get('c'),'Андреев Илья');
  assert.equal(studentLabels([...students].sort(sortNames),'number').get('b'),'Ученик № 1');
  const replaced=applyRoster(students,[{fullName:'Андреев Илья',displayName:''}], 'replace');
  assert.equal(replaced[0].number,3);
  assert.equal(numberStudents([...replaced,{id:'x',fullName:'Новый',active:true}]).at(-1).number,5);
  const s=createSession({...roster,students},bank,{...cfg,present:['a','b','c']},()=>.99,0);
  assert.ok(rowsFor(s,bank).find((row)=>row.student.id==='c').name.endsWith('№ 3'));
  assert.ok(tables(s,bank).Ведомость.some((row)=>row[0]==='Васильев Илья'&&row.at(-1)===1));
});
