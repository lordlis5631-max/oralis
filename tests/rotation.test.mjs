import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition,shuffle,removeStudentFromSession} from '../js/session.js';
import {coverageRows,rotationHistory,balancedQueue,validDistribution} from '../js/rotation.js';
import {checkSession} from '../js/session-validation.js';
import {filterHistory,historyClasses,backup,parseBackup,calculate,tables,resultsCsv} from '../js/results.js';
import {bankFixture,kapitanskayaContinuation} from './literature-fixtures.mjs';

const eq=assert.deepEqual;
const banks=await Promise.all(['ru-8-oge-2','ru-8-oge-9',kapitanskayaContinuation.id,
  kapitanskayaContinuation.id,'lit-8-kapitanskaya-dochka-x-xi'].map(async(id,i)=>
  (await bankFixture(id,i===3?{version:'2.0.0'}:{})).bank));
const [oge,phrase,book,legacy]=banks;
const roster={id:'trial',name:'8Т',revision:1,archived:false,updatedAt:1,
  students:Array.from({length:35},(_,i)=>({id:'s'+i,fullName:'Тест '+(i%30),displayName:'',active:true}))};
const ids=roster.students.map(p=>p.id);
const date='2027-01-11',start=new Date(date+'T09:00:00').getTime(),day=86400000;
const fixed=()=>.999;
const distribution={mode:'balanced',since:date};
function config(bank,settings={},present=ids.slice(0,30)){
  return {date,title:'Проба',present,topics:bank.topics,settings:{nameMode:'number',reading:10,answer:60,target:5,...settings}};
}
function history(sessions=[],bank=oge,since=date){return rotationHistory(roster.id,bank,since,{sessions,banks},start+60*day);}
function make({bank=oge,sessions=[],settings={},present,notToday=[],now=start,rng=fixed}={}){
  const options={distribution,...settings};
  if (options.distribution===undefined) delete options.distribution;
  const state=createSession(roster,bank,{...config(bank,options,present),
    notToday,history:{sessions,banks}},rng,now);
  checkSession(state,bank);
  return state;
}
function act(s,type,fields={},gap=1000){
  const b=banks.find(b=>b.key===s.bankKey);
  const value=transition(s,{type,...fields},b,{now:s.updatedAt+gap,elapsed:100,rng:fixed});
  checkSession(value,b);
  return value;
}
function mark(s,grade=4){
  return act(s.state==='calling'?act(s,'open'):s,'grade',{grade});
}
function run(options={},n=5){
  let s=act(make(options),'begin');
  for(let i=0;i<n;i++)s=mark(s);
  return act(s,'unfinished');
}
const restore=async s=>parseBackup(JSON.stringify(await backup({sessions:[s],banks:[banks.find(b=>b.key===s.bankKey)],classes:[]})));

test('Q01: случайный порядок неизменён, равные группы случайны, настроек в старом сеансе нет',()=>{
  for(const rng of [()=>0,()=>.5,fixed]){
    const expected=shuffle(ids.slice(0,30),rng);
    eq(make({rng}).queue,expected);
    for(const value of [undefined,{mode:'random',since:date}]){
      eq(make({rng,settings:{distribution:value},sessions:[run()]}).queue,expected);
    }
  }
  for(const since of ['','2027-02-29','2027-13-01','2027-01-1','2027-01-11Z',null])
    assert.equal(validDistribution({mode:'balanced',since}),false);
  assert.throws(()=>make({settings:{distribution:{mode:'balanced',since:'2027-01-12'}}}));
  assert.throws(()=>make({settings:{distribution:{mode:'other',since:date}}}));
});

test('Q02: приоритет при смене предмета, пауза, банк и общая нагрузка в точном порядке',()=>{
  const counts=new Map([[0,{subject:0,total:4}],[1,{subject:1,bank:1,total:1}],
    [2,{subject:1,bank:0,total:4}],[3,{subject:1,bank:0,total:2}],[4,{subject:1,bank:0,total:2}]]);
  const sort=subject=>balancedQueue([0,1,2,4,3,5],oge,{counts,recent:{ids:new Set([0]),subject}});
  eq(sort(oge.subject),[5,4,3,2,1,0]);
  eq(sort(book.subject),[5,0,4,3,2,1]);
  const previous=run({bank:legacy});
  const stats=history([previous],book);
  eq(stats.counts.get('s0'),{subject:1,bank:1,total:1});
  eq(history([previous],oge).counts.get('s0'),{subject:0,bank:0,total:1});
  eq(history([previous],banks[4]).counts.get('s0'),{subject:1,bank:0,total:1});
  eq(history([run({settings:{target:null,distribution:undefined}})]).counts.size,0);
  eq(history([run({settings:{distribution:undefined}})]).counts.size,5);
  eq(history([run({settings:{target:null}})]).counts.size,5);
});

test('Q03: 6 и 12 работ, 30 учеников, два банка или два предмета, 32 и 35 учеников',()=>{
  let seed=137;
  const rng=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  for(const n of [30,32,35])for(const second of [phrase,book]){
    const sessions=[],called=[new Set(),new Set()],all=new Set();
    const limit=n===30?12:7;
    for(let t=0;t<limit;t++){
      const s=run({bank:t%2?second:oge,sessions,now:start+t*day,present:ids.slice(0,n),rng});
      eq(s.results.length,5);
      eq(new Set(s.queue).size,n-5);
      for(const r of s.results){
        called[t%2].add(r.studentId);all.add(r.studentId);
        assert.ok(!sessions.at(-1)?.results.some(old=>old.studentId===r.studentId));
      }
      sessions.push(s);
      if(t===5)eq(all.size,30);
    }
    eq(all.size,n);
    if(n===30)eq(called.map(set=>set.size),[30,30]);
  }
});

test('Q04: последняя работа по отрезку и дате ответа, без переноса исправления и чужих классов',()=>{
  let old=run();
  let other=run({bank:book,now:start+day});
  old=act(old,'correct',{studentId:'s0',grade:2,reason:'Правка'},2*day);
  eq(history([other,old]).recent.id,other.id);
  eq(history([old],oge,'2027-01-12').counts.size,0);
  eq(history([old]).counts.get('s0').total,1);
  eq(history([{...old,classId:'else'},act(other,'cancelled')]).counts.size,0);
  const before=structuredClone(old);
  old=act(old,'extend',{target:1},day);
  eq(old.queue,before.queue);
  old=act(mark(old),'unfinished');
  const stats=history([old,other]);
  eq(stats.recent.id,old.id);eq([...stats.recent.ids],['s5']);
  eq(stats.counts.size,6);
  let paused=act(act(make(),'begin'),'open');
  paused=act(paused,'unfinished');
  paused=act(paused,'begin',{},day);
  paused=act(mark(paused),'unfinished');
  eq(history([paused],oge,'2027-01-12').counts.size,1);
  eq(history([paused],oge,'2027-01-13').counts.size,0);
  eq(make({sessions:[other,old],now:start+5*day}).queue.at(-1),'s5');
});

test('Q05: фактический вызов, отсутствие, D, S, Backspace, замены и автооткрытие',()=>{
  let s=act(make(),'begin');
  s=act(s,'skip',{reason:'absent'});
  s=act(s,'skip',{reason:'today'});
  s=act(s,'skip',{reason:'postpone'});
  s=act(s,'undoSkip');
  s=act(s,'open');
  s=act(s,'replace',{reason:'technical'});
  s=act(mark(s),'unfinished');
  const h=history([s]);
  eq([...h.recent.ids],['s1','s2','s3']);
  eq([...h.counts.keys()],['s2']);
  let auto=act(make({settings:{delivery:'auto'}}),'begin');
  auto=act(mark(auto),'unfinished');
  eq([...history([auto]).recent.ids],['s0','s1']);
  eq(history([auto]).counts.size,1);
});

test('Q06: аннулирование оставляет факт вызова, удаление и отмена не дают ложный приоритет',()=>{
  const saved=run();
  let s=act(saved,'completed');
  s=act(s,'annulResult',{studentId:'s0'});
  eq(history([s]).counts.size,4);assert.ok(history([s]).recent.ids.has('s0'));
  s=act(s,'purgeResult',{studentId:'s1'});
  eq(history([s]).counts.size,3);assert.ok(!history([s]).recent.ids.has('s1'));
  eq(history([act(saved,'cancelled')]).recent,null);
  eq(history([act(saved,'undo')]).counts.size,4);
  eq(history([act(act(saved,'undo'),'restoreGrade')]).counts.size,5);
  eq(history([s]).counts.has('s30'),false);
});

test('Q07: «Не сегодня» до начала, оба режима выдачи и очереди, возврат вручную или в новом отрезке',async()=>{
  const held='s0',present=ids.slice(0,3);
  for(const delivery of ['call','auto'])for(const dist of [distribution,undefined]){
    const s=make({settings:{delivery,distribution:dist,target:null},present,notToday:[held]});
    eq(s.queue,['s1','s2']);eq(s.segments[0].capacity,2);
    const m=calculate(s);
    eq([m.present,m.waiting,m.today,m.calls,m.issued,m.skips],[3,2,1,0,0,0]);
    eq(history([s]).recent,null);eq(s.lastSkip,null);
    const begin=act(s,'begin');assert.throws(()=>act(begin,'undoSkip'));
    const paused=act(begin,'pause');
    const returned=act(paused,'arrive',{studentId:held});
    eq(returned.queue.at(-1),held);assert.throws(()=>act(returned,'arrive',{studentId:held}));
    const completed=mark(mark(begin));
    eq(completed.stop,'empty');
    const saved=act(completed,'unfinished');
    const {sessions}=await restore(saved);
    eq(sessions,[saved]);assert.throws(()=>act(saved,'extend',{target:1}));
    const next=act(saved,'extend',{returnToday:true,target:1});
    const end=mark(next);
    eq(end.state,'completed');eq(calculate(end).checked,3);
    eq(new Set(end.usedTicketIds).size,3);
    const original=tables(saved,oge).Ведомость;
    assert.ok(original.some(r=>r[2]==='Не сегодня'&&r[1]===null));
    assert.match(resultsCsv(saved,oge,original),/Не сегодня до начала/);
    const removed=removeStudentFromSession(end,held,end.updatedAt+500);
    checkSession(removed,oge);
    assert.ok(!removed.events.some(e=>e.studentId===held));
  }
});

test('Q08: пустая и переполненная очередь, повреждённые копии и совместимость JSON',async()=>{
  const present=['s0','s1'];
  for(const notToday of [['s0','s1'],['other'],['s0','s0']])
    assert.throws(()=>make({settings:{target:null},present,notToday}));
  assert.throws(()=>make({settings:{target:2},present,notToday:['s0']}));
  const s=make({notToday:['s0','s2']});
  const copy=await backup({sessions:[s],classes:[],banks:[oge]});
  eq(copy.version,5);eq((await restore(s)).sessions,[s]);
  for(const corrupt of [s=>s.events.splice(1,1),s=>s.events[1].studentId='s2',
    s=>s.events[1].studentId='s1',s=>s.events[1].timestamp++,s=>s.settings.distribution.mode='??',
    s=>s.settings.distribution.since='2027-02-29',s=>s.queue.push('s0')]){
    const bad=structuredClone(copy);corrupt(bad.sessions[0]);
    await assert.rejects(parseBackup(JSON.stringify(bad)));
  }
  await assert.rejects(parseBackup(JSON.stringify({...copy,version:4})));
  const full=await backup({classes:[{...roster,distribution}],sessions:[run()],banks:[oge]});
  eq(full.version,4);eq((await parseBackup(JSON.stringify(full))).classes[0].distribution,distribution);
  await assert.rejects(parseBackup(JSON.stringify({...full,classes:[{...roster,distribution:{}}]})));
});

test('Q12: «Не сегодня» после долгого отсутствия, тёзки, сохранённый кандидат и граница уроков',()=>{
  const sessions=[];
  for (let t=0;t<12;t++) sessions.push(run({present:ids.slice(1,31),sessions,now:start+day*t}));
  const before=history(sessions);
  assert.ok(!before.counts.has('s0')&&before.counts.get('s30').total===2);
  const unheld=make({sessions,now:start+12*day});
  eq(unheld.queue[0],'s0');
  const firstDay=run({notToday:['s0'],sessions,now:start+12*day});
  sessions.push(firstDay);
  assert.ok(!history(sessions).recent.ids.has('s0'));
  eq(make({sessions,now:start+13*day}).queue[0],'s0');
  const initial=act(make({present:['s0','s1'],settings:{target:2}}),'begin');
  const saved=act(mark(initial),'unfinished');
  const next=act(saved,'extend',{target:1},day);
  eq(next.candidateId,'s1');
  const absent=act(next,'skip',{reason:'absent'});
  eq([...history([absent]).recent.ids],['s0']);
  const held=act(next,'skip',{reason:'today'});
  eq([...history([held],oge,'2027-01-12').recent.ids],['s1']);
  eq(history([held]).counts.size,1);
  const undo=act(act(initial,'skip',{reason:'today'}),'undoSkip');
  const corrected=act(undo,'skip',{reason:'absent'});
  eq([...history([corrected]).recent.ids],['s1']);
});

test('R01: история ответов и вызовов не зависит от порядка работ, правки и версии банка',()=>{
  const a=run({bank:legacy},1);
  const b=run({bank:book,now:start+day},1);
  const c=run({bank:banks[4],now:start+2*day},1);
  const changed=act(a,'correct',{studentId:'s0',grade:5,reason:'Правка'},6*day);
  const sample=[c,changed,b,run({now:start+3*day},1),{...c,classId:'other'}];
  const stats=history(sample,book);
  eq(stats.counts.get('s0'),{subject:3,bank:2,total:4});
  eq(stats.dates.bank.get('s0').answer,b.attempts[0].endedAt);
  eq(stats.dates.subject.get('s0').answer,c.attempts[0].endedAt);
  eq(stats.dates.subject.get('s0').call,c.events.find(e=>e.type==='issue').timestamp);
  eq(history(sample,book,'2027-01-12').counts.get('s0').bank,1);
  eq(history([changed],book,'2027-01-12').dates.subject.size,0);
  eq(history([act(c,'cancelled')],book).dates.subject.size,0);
  eq(history([run({settings:{target:null,distribution:undefined}})]).dates.subject.size,0);
});

test('R02: отсутствие, отложение, отменённый вызов, автопоказ и ответ на следующем уроке',()=>{
  let session=act(make(),'begin');
  for (const reason of ['absent','today','postpone']) session=act(session,'skip',{reason});
  const calls=history([session]).dates.bank;
  eq([...calls.keys()],['s1','s2','s3']);
  eq(calls.get('s1').answer,0);
  session=act(session,'undoSkip');
  assert.ok(!history([session]).dates.bank.has('s3'));
  let auto=act(make({settings:{delivery:'auto'}}),'begin');
  const issued=auto.events.find(e=>e.type==='issue').timestamp;
  auto=act(act(auto,'unfinished'),'begin',{},day);
  auto=act(mark(auto),'unfinished');
  eq(history([auto]).dates.bank.get('s0'),{call:issued,answer:auto.attempts[0].endedAt});
  eq(history([auto],oge,'2027-01-12').dates.bank.get('s0'),{call:0,answer:auto.attempts[0].endedAt});
  const tomorrow=rotationHistory(roster.id,oge,date,{sessions:[auto],banks},start+day-1);
  eq(tomorrow.dates.bank.get('s0'),{call:issued,answer:0});
});

test('R03: при аннулировании остаётся вызов, после удаления виден прежний ответ',()=>{
  const prev=run({},1);
  const next=act(run({now:start+day},1),'completed');
  const annulled=act(next,'annulResult',{studentId:'s0'});
  const stats=history([prev,annulled]);
  eq(stats.counts.get('s0').subject,1);
  eq(stats.dates.subject.get('s0').answer,prev.attempts[0].endedAt);
  assert.ok(stats.dates.subject.get('s0').call>prev.updatedAt);
  const after=history([prev,act(annulled,'purgeResult',{studentId:'s0'})]);
  eq(after.dates.subject.get('s0'),history([prev]).dates.subject.get('s0'));
  eq(after.dates.subject.get('s1'),stats.dates.subject.get('s1'));
});

test('R04: охват по ID, присутствие, отсутствие, архив, порядок и неизменность очереди',()=>{
  const students=roster.students.slice(0,6).map((s,i)=>({...s,number:i+1,active:i!==5}));
  const session=run({},2),snapshot=structuredClone(session);
  const stats=history([session]),present=new Set(['s1','s2','s3','s4']);
  const pick=view=>coverageRows(students,present,stats,'subject',view).map(r=>r.student.id);
  eq(pick('missing'),['s3','s4','s2']);
  eq(pick('present'),['s3','s4','s1','s2']);
  eq(pick('class'),['s3','s4','s0','s1','s2']);
  eq(coverageRows(students,new Set(),stats,'subject','missing'),[]);
  eq(session,snapshot);
  eq(students.map(s=>s.number),[1,2,3,4,5,6]);
});

test('R05: история учитывает ID, старые названия и совпадения, предмет и обе границы по дате работы',()=>{
  const entries=['a','b','a','c'].map((classId,i)=>({classId,createdAt:i+1,classSnapshot:{name:'7А'},
    date:'2026-01-0'+(i+1),subject:i===2?'Литература':'Русский язык'}));
  const names=historyClasses(entries,[{id:'a',name:'8А'},{id:'b',name:'7А',archived:true}]);
  eq(new Map(names),new Map([['a','8А'],['b','7А · архив'],['c','7А · из истории']]));
  eq(new Set(historyClasses(entries,[]).map(([,label])=>label)).size,3);
  const choose=options=>filterHistory(entries,options,s=>s.subject);
  eq(choose({classId:'a',subject:'Литература',from:'2026-01-03',to:'2026-01-03'}),[entries[2]]);
  eq(choose({classId:'a',to:'2026-01-02'}),[entries[0]]);
  eq(choose({from:'2026-01-03'}),entries.slice(2));
  eq(choose({from:'2026-01-03',to:'2026-01-02'}),[]);
  eq(choose({}),entries);
});
