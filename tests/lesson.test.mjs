import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bankFixture,kapitanskayaBaseline} from './literature-fixtures.mjs';
import {createSession,currentAttempt,transition,isLive,pickTicket} from '../js/session.js';
import {checkSession} from '../js/session-validation.js';
import {segment,countSegment,forecast,remainingTime,delivery,lessonProgress,timeMargin,ticketTimeShort} from '../js/lesson.js';
import {backup,parseBackup,calculate,rowsFor,tables,resultsCsv} from '../js/results.js';
import {finalBankId} from '../js/final-bank.js';

const group=JSON.parse(readFileSync('tests/fixtures/demo_classes.json')).classes[1];
const pupils=group.students.map(p=>({...p,fullName:p.displayName,active:true}));
const {bank}=await bankFixture('ru-8-oge-9');
const eq=assert.deepEqual;
function lesson(settings={},n=22,b=bank) {
  const students=pupils.slice(0,n);
  let s=createSession({...group,students},b,{title:'Проба',date:'2026-12-29',topics:b.topics,
    present:students.map(p=>p.id),settings:{reading:10,answer:60,nameMode:'number',...settings}},()=>.999,0);
  let draws=0;
  function step(type,options={},elapsed=0,gap=0) {
    s=transition(s,{type,...options},b,{now:s.updatedAt+elapsed+gap,elapsed,rng:()=>{draws++;return .64;}});
    checkSession(s,b);
    return s;
  }
  function grade(ms=1000) {
    if (s.state==='calling') step('open');
    return step('grade',{grade:4},ms);
  }
  return {step,grade,skip:reason=>step('skip',{reason}),get s(){return s;},get draws(){return draws;}};
}

test('T01–T04: подтверждение, три пропуска, возврат и порядок без жеребьёвки',()=>{
  const l=lesson({target:5});
  const {step,skip}=l;
  const ids=[...l.s.queue];
  eq(new Set(ids).size,22);
  step('begin');step('checkpoint',{},15000);
  assert.ok(isLive(l.s));
  eq([l.s.state,l.s.candidateId,l.s.currentStudentId,l.s.currentAttemptId],['calling',ids[0],null,null]);
  assert.throws(()=>step('grade',{grade:2}));
  skip('absent');skip('postpone');skip('today');
  eq(l.s.queue,[...ids.slice(3),ids[1]]);
  eq(ids.slice(0,3).map(id=>l.s.attendance[id]),['absent','deferred','today']);
  eq([l.draws,l.s.attempts.length,l.s.usedTicketIds.length],[0,0,0]);
  step('undoSkip');eq(l.s.candidateId,ids[2]);
  step('pause');step('arrive',{studentId:ids[0]});step('order',{studentId:ids[0]});
  assert.throws(()=>step('arrive',{studentId:ids[0]}));
  step('begin');step('open');
  assert.throws(()=>step('open'));
  eq([l.draws,l.s.currentStudentId,currentAttempt(l.s).clock.spent],[1,ids[0],0]);
});
test('T05: замены и отложение после выдачи',()=>{
  const l=lesson(),{step}=l;
  step('begin');step('open');
  const id=l.s.currentStudentId;
  for(const reason of ['technical','task'])step('replace',{reason});
  step('defer');
  eq([l.s.state,l.s.queue.at(-1),new Set(l.s.usedTicketIds).size,l.s.results.length],['calling',id,3,0]);
});
for (const mode of ['auto','call']) test('T06–T07: пять, один и ещё пять · '+mode,()=>{
  const l=lesson({target:5,delivery:mode}),{step,grade}=l;
  step('begin');
  for(let i=0;i<5;i++)grade();
  eq([l.draws,l.s.queue.length,l.s.stop,countSegment(l.s)],[5,17,'plan',5]);
  assert.ok(isLive(l.s));
  step('extend',{target:1});grade();step('unfinished');
  step('extend',{target:5});
  for(let i=0;i<5;i++)grade();
  eq([countSegment(l.s),l.s.results.length,new Set(l.s.usedTicketIds).size],[5,11,11]);
  step('unfinished');step('correct',{studentId:l.s.results[0].studentId,grade:3,reason:'Правка'});
  eq(countSegment(l.s),5);
  step('extend',{});grade();step('completed');
  eq(countSegment(l.s),1);
});
test('T08: дедлайн до Enter, при оценке, после нуля и при отложении',()=>{
  for(const command of ['checkpoint','open','skip']){
    const l=lesson({minutes:1}),{step}=l;
    step('begin');const id=l.s.candidateId;
    step(command,{reason:'today'},60000);
    eq([l.s.stop,l.s.queue[0],l.draws],['time',id,0]);
    step('extend',{minutes:5});eq(l.s.candidateId,id);
  }
  for (const mode of ['call','auto']) for(const end of ['defer','grade']) {
    const l=lesson({delivery:mode,minutes:1}),{step}=l;
    step('begin');if(mode==='call')step('open');
    if(end==='defer') {
      step('checkpoint',{},80000);step('checkpoint',{},2000);
      eq([segment(l.s).spent,currentAttempt(l.s).clock.spent],[82000,70000]);
    }
    step(end,{grade:5},60000);
    eq([l.s.stop,l.draws,l.s.results.length],['time',1,Number(end==='grade')]);
  }
  const one=lesson({target:1,minutes:1},1);
  one.step('begin');one.grade(61000);eq(one.s.state,'completed');
});
test('T09: пауза, сохранение без попытки и авария без ночного списания',()=>{
  const l=lesson({minutes:5}),{step}=l;
  step('begin');step('pause',{},1234);step('unfinished');
  step('begin',{},0,86400000);step('checkpoint',{},800);
  step('recover',{},0,86400000);step('begin');
  eq([l.draws,remainingTime(l.s),segment(l.s).accurate],[0,297966,false]);
  step('open');const id=l.s.currentAttemptId;
  step('pause',{},2000);step('unfinished');step('begin',{},0,86400000);
  eq([l.s.currentAttemptId,currentAttempt(l.s).clock.spent,remainingTime(l.s)],[id,2000,295966]);
});
test('T10: круг переносов и временные исключения, ручной возврат',()=>{
  for(const n of [1,4]){
    const l=lesson({},n),{step,skip}=l;
    step('begin');for(let i=0;i<n;i++)skip('postpone');
    eq(l.s.stop,'round');step('round');
    for(let i=0;i<n;i++)skip('today');
    eq(l.s.stop,'empty');step('unfinished');
    assert.throws(()=>step('extend',{}));
    step('extend',{returnToday:true});eq(new Set(l.s.queue).size,n);eq(l.draws,0);
  }
});
test('T11: исправление на вызове и на остановке, явный повтор',()=>{
  const l=lesson({target:2}),{step,grade}=l;
  step('begin');grade();const queue=[...l.s.queue];
  step('undo');eq(countSegment(l.s),0);
  const fix=()=>step('correct',{studentId:l.s.currentStudentId,reason:'Правка',grade:5});
  fix();eq(l.s.queue,queue);eq(l.draws,1);
  grade();step('undo');fix();eq([l.s.stop,l.draws],['plan',2]);
  step('undo');step('retryAnswer');grade();eq([countSegment(l.s),l.draws],[2,3]);
});
test('T12: исчерпание на границе плана',()=>{
  const l=lesson({target:1},3,{...bank,tickets:bank.tickets.slice(0,1)}),{step}=l;
  step('begin');step('open');step('replace',{reason:'task'});
  assert.ok(l.s.blocked);step('withdrawReplacement',{confirmed:true});l.grade();
  eq(l.s.stop,'plan');assert.throws(()=>step('extend',{target:1}));eq(l.draws,1);
});
test('T13: 15 переносов, 30 выдач, сохранение и 31-й билет',async()=>{
  const {bank:b}=await bankFixture(finalBankId);
  const l=lesson({},32,b),{step}=l;
  step('begin');for(let i=0;i<15;i++)l.skip('postpone');
  eq(l.draws,0);step('open');step('replace',{reason:'technical'});step('defer');
  for(let i=2;i<30;i++){
    if(i===15){step('unfinished');step('begin');}
    l.grade();
  }
  const ids=l.s.usedTicketIds;
  eq(new Set(b.tickets.filter(t=>ids.includes(t.id)).flatMap(t=>t.lexemes)).size,60);
  step('open');eq(l.s.usedTicketIds[30],pickTicket(b,ids,()=>.64).ticket.id);
});
test('T14: обе редакции VIII–IX и оба формата v1–v3',async()=>{
  for (const v of ['2.0.0','2.1.0']){
    const {bank:b}=await bankFixture(kapitanskayaBaseline.id,{version:v});
    const l=lesson({delivery:'auto'},3,b);
    l.step('begin');l.grade();l.step('unfinished');
    const s=structuredClone(l.s);
    for (const key of ['segments','candidateId','stop','round','lastSkip']) delete s[key];
    delete s.settings.delivery;
    for(const format of ['oralis-backup','oralis-session']){
      const copy=await backup({sessions:[s],classes:[],banks:[b]},format);
      for (const version of [1,2,3]) {
        const [old]=(await parseBackup(JSON.stringify({...copy,version}))).sessions;
        eq(old,s);eq(delivery(old),'auto');
        const next=transition(old,{type:'begin'},b);
        eq(next.currentAttemptId,s.currentAttemptId);
        eq(transition(next,{type:'grade',grade:4},b).state,'active');
      }
    }
  }
});
test('T15: JSON v4 по фазам и отклонение повреждённых данных',async()=>{
  const l=lesson({target:1});
  l.step('begin');l.skip('today');
  for(const phase of ['calling','active','stopped']){
    eq(l.s.state,phase);
    for(const format of ['oralis-session','oralis-backup']){
      const copy=await backup({sessions:[l.s],classes:[],banks:[bank]},format);
      eq(copy.version,4);eq((await parseBackup(JSON.stringify(copy))).sessions,[l.s]);
      for(const corrupt of [s=>s.queue.push(s.queue[0]),s=>s.candidateId='unknown',s=>segment(s).minutes=121,
        s=>segment(s).spent=-1,s=>s.state='draft',s=>s.events.find(e=>e.type==='skip').reason='x']){
        const bad=structuredClone(copy);corrupt(bad.sessions[0]);
        await assert.rejects(parseBackup(JSON.stringify(bad)));
      }
    }
    if (phase==='calling')l.step('open');else if(phase==='active')l.grade();
  }
});
test('T18: медиана только сопоставимых достоверных попыток с вычетом паузы',()=>{
  const l=lesson(),{step}=l;
  step('begin');
  const check=()=>forecast([l.s],group.id,bank.key,l.s.settings,5);
  for (const seconds of [60,70,90,100,150]){
    step('open');step('pause',{},20000);step('begin',{},0,30000);
    l.grade(seconds*1000-20000);
    if(seconds===100)eq(check().expected,null);
  }
  step('unfinished');eq(check(),{base:400,n:5,median:90,expected:500});
  step('correct',{studentId:l.s.results[0].studentId,grade:5,reason:'Правка'});eq(check().n,5);
  step('begin');step('completed');step('purgeResult',{studentId:l.s.results[1].studentId});
  eq(check().expected,null);
});

test('T17: статусы, сводка и повторное чтение CSV/XLSX после правки и удаления',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readWorkbook,workbookRows,writeWorkbook}=await import('../js/workbook.js');
  const {parseTable}=await import('../js/roster.js');
  const l=lesson({target:3}),{step,skip,grade}=l;
  step('begin');skip('absent');step('undoSkip');skip('today');skip('absent');skip('postpone');
  step('open');step('replace',{reason:'technical'});step('defer');
  grade();grade();grade();
  const [a,b,c]=l.s.results.map(r=>r.studentId);
  step('completed');
  step('correct',{studentId:a,grade:5,reason:'Правка'});
  step('annulResult',{studentId:b});step('purgeResult',{studentId:c});
  const m=calculate(l.s);
  eq([m.calls,m.skips,m.after,m.issued,m.replaced,m.checked,m.mean,m.fact,m.perMark],[8,3,1,5,1,1,5,1,3000]);
  eq(m.byAction,{today:1,absent:1,postpone:1});
  assert.ok(!l.s.events.some(e=>e.studentId===c));
  const rows=rowsFor(l.s,bank);
  for(const status of ['today','absent','deferred','unasked']){
    assert.ok(rows.some(r=>r.status===status&&!r.attempts.length&&r.number===undefined&&r.seconds===null));
  }
  const sheets=tables(l.s,bank);
  const api={ArrayBuffer,Uint8Array};
  runInNewContext(readFileSync('vendor/xlsx-0.20.3.js','utf8'),api);
  const x=api.XLSX;
  const book=readWorkbook(x,writeWorkbook(x,sheets));
  const summary=Object.fromEntries(workbookRows(x,book,'Сводка'));
  eq([summary['Вызовы до показа'],summary['Средняя отметка'],summary['Оценено за отрезок']],[8,5,1]);
  const rowsX=workbookRows(x,book,'Ведомость');
  const rowsC=parseTable(resultsCsv(l.s,bank,sheets.Ведомость),';');
  eq(rowsX.length,rowsC.length);
  for (const [i,row] of rowsX.entries()){
    eq(row.slice(0,7).map(v=>String(v??'')),rowsC[i].slice(0,7));
    eq(String(row.at(-1)),rowsC[i].at(-1));
  }
  const packet=await backup({sessions:[l.s],classes:[],banks:[bank]},'oralis-session');
  eq(calculate((await parseBackup(JSON.stringify(packet))).sessions[0]),m);
});
test('T20: прежняя массовая выдача с паузой, отложением, отменой и сохранением',()=>{
  const l=lesson({delivery:'auto'},3),{step,grade}=l;
  step('begin');step('pause');step('replace',{reason:'task',fromPause:true});step('defer');
  grade();step('undo');step('correct',{studentId:l.s.currentStudentId,grade:3,reason:'Правка'});
  const id=l.s.currentAttemptId;
  step('unfinished');step('begin');eq(l.s.currentAttemptId,id);
  grade();grade();
  eq([l.s.state,l.draws,calculate(l.s).checked],['completed',6,3]);
});
test('План и реальная ёмкость банка на старте и при продлении',()=>{
  const small={...bank,tickets:bank.tickets.slice(0,5)};
  for(const options of [{minutes:7},{target:0},{target:23},{target:1.2},{target:6},{target:5,minutes:121}]){
    assert.throws(()=>lesson(options,22,small));
  }
  const l=lesson({target:5},22,small);
  l.step('begin');l.grade();l.step('unfinished');
  assert.throws(()=>l.step('extend',{target:5}));
  l.step('extend',{target:4});
});

test('T08: замена у границы времени не расходует следующий билет',()=>{
  const l=lesson({minutes:1});
  l.step('begin');l.step('open');
  const id=l.s.currentAttemptId;
  l.step('replace',{reason:'technical'},60000);
  eq(l.s.currentAttemptId,id);eq(l.draws,1);
  l.grade();eq(l.s.stop,'time');
});
test('T14: новый отрезок для старой незавершённой работы без замены истории',()=>{
  const l=lesson({delivery:'auto'},4);
  l.step('begin');l.grade();l.step('pause');l.step('defer');l.step('unfinished');
  const s=structuredClone(l.s);
  for (const key of ['segments','candidateId','stop','round','lastSkip']) delete s[key];
  delete s.settings.delivery;
  const next=transition(s,{type:'extend',target:1},bank);
  eq(next.state,'active');eq(countSegment(next),0);checkSession(next,bank);
  const end=transition(next,{type:'grade',grade:5},bank);
  eq(end.stop,'plan');eq(calculate(end).checked,2);checkSession(end,bank);
});
test('T18: ограничение выборки, другие классы, версии, регламенты, аварии и отмены',()=>{
  const source=lesson({},32);
  source.step('begin');for(let i=0;i<32;i++)source.grade((i+1)*1000);
  const s=source.s;
  const pace=(...list)=>forecast(list,group.id,bank.key,s.settings,5);
  eq(pace(s),{n:30,median:17.5,base:400,expected:137.5});
  eq(pace({...s,state:'cancelled'},{...s,classId:'другой'},{...s,bankKey:bank.key+'-иная'},
    {...s,settings:{reading:0,answer:60}}).n,0);
  const broken=structuredClone(s);
  for (const a of broken.attempts.slice(0,28))a.accurate=false;
  broken.attempts.at(-1).pausedMs=50000;
  eq(pace(broken).n,3);
});

test('W01: отмена не выходит за границу отрезка, включая автовыдачу и прежние правки',()=>{
  for(const delivery of ['call','auto']) {
    const l=lesson({delivery,target:1}),{step,grade}=l;
    step('begin');grade();
    const old=l.s.results[0].studentId;
    step('unfinished');step('extend',{target:2});
    const before=structuredClone(l.s);
    assert.throws(()=>step('undo'),/части опроса/);eq(l.s,before);
    grade();const recent=l.s.results.at(-1).studentId;
    step('correct',{studentId:old,grade:5,reason:'Сверка ведомости'});
    step('undo');eq(l.s.currentStudentId,recent);
    assert.throws(()=>step('completed'),/исправление/);
    assert.throws(()=>step('cancelled'),/исправление/);
    step('unfinished');assert.throws(()=>step('completed'),/исправление/);
    step('restoreGrade');
    eq([calculate(l.s).checked,countSegment(l.s),l.s.correction],[2,1,null]);
    eq(l.s.results.at(-1).grade,4);
    assert.throws(()=>step('restoreGrade'));
  }
});
test('W02: старая завершённая работа с незакрытой отменой восстанавливается только явно',async()=>{
  const l=lesson({target:1}),{step,grade}=l;
  step('begin');grade();step('undo');
  const id=l.s.currentStudentId;
  // Именно так 1.2.0 закрывала сеанс во время исправления.
  const prior=structuredClone(l.s);
  prior.correction=null;prior.currentStudentId=null;prior.attendance[id]='waiting';
  prior.queue.unshift(id);prior.state='completed';prior.endedAt=prior.updatedAt;
  prior.events.push({type:'completed',sessionId:prior.id,id:'old-end',timestamp:prior.endedAt});
  const reload=async s=>(await parseBackup(JSON.stringify(await backup({classes:[],sessions:[s],banks:[bank]})))).sessions[0];
  const saved=await reload(prior);eq(calculate(saved).checked,0);
  const restore=s=>transition(s,{type:'recoverGrade',studentId:id},bank);
  const fixed=await reload(restore(saved));
  eq([fixed.state,calculate(fixed).checked,fixed.results.at(-1).grade,fixed.queue.includes(id)],['completed',1,4,false]);
  eq(fixed.usedTicketIds,prior.usedTicketIds);assert.throws(()=>restore(fixed));
  eq(tables(fixed,bank).Ведомость.slice(1).filter(r=>r[1]!==null).map(r=>r[1]),[4]);
  for(const type of ['annulResult','purgeResult'])assert.throws(()=>restore(transition(fixed,{type,studentId:id},bank)));
  assert.throws(()=>restore({...saved,events:saved.events.filter(e=>e.type!=='undo')}));
});

test('W05: уход не уменьшает число присутствовавших, пропуски и ожидание разделены',()=>{
  const l=lesson({},30),{step}=l;
  step('begin');for(let i=0;i<17;i++) l.grade();
  step('pause');step('leave',{studentId:l.s.queue.at(-1)});
  eq(lessonProgress(l.s),'За эту часть опроса 17 · За всю проверочную 17 из 30 · В очереди 12 · Ушли без оценки 1');
  const m=calculate(l.s);eq([m.present,m.left,m.waiting],[30,1,12]);
  step('begin');l.skip('today');step('open');step('completed');
  eq([calculate(l.s).interrupted,calculate(l.s).today],[1,1]);
  eq(Object.fromEntries(tables(l.s,bank).Сводка)['Не сегодня (D / N)'],1);
});

test('W06: день ответа независим от номера отрезка, даты начала и поздней правки',async()=>{
  const l=lesson({target:5},28),{step,grade}=l;
  step('begin',{},0,new Date(2027,0,11,9).getTime());
  for(let i=0;i<5;i++)grade();
  const first=l.s.results[0].studentId;
  step('unfinished');step('extend',{target:5},0,7*86400000);
  for(let i=0;i<4;i++)grade();
  step('open');step('unfinished');step('begin',{},0,86400000);grade();
  step('completed');step('correct',{studentId:first,grade:5,reason:'Сверка'},0,86400000);
  const rows=period=>rowsFor(l.s,bank,'name','',period);
  eq(['all','graded','latest','2027-01-11','2027-01-18','2027-01-19','2027-01-20',''].map(k=>rows(k).length),
    [28,10,5,5,4,1,0,0]);
  const pupil=rows('graded').find(x=>x.student.id===first);
  eq([pupil.day,pupil.part,pupil.corrected,pupil.result.grade],['2027-01-11',1,'2027-01-20',5]);
  eq(rows('latest').map(r=>r.part),[2,2,2,2,2]);
  const data=tables(l.s,bank).Ведомость;
  eq(data.find(r=>r.at(-1)===pupil.student.number).slice(7,10),['2027-01-11',1,'2027-01-20']);
  const a=rows('latest')[0].student.id;
  step('annulResult',{studentId:a});eq(rows('latest').length,4);
  step('purgeResult',{studentId:first});eq(rows('latest').length,4);
  eq(rows('2027-01-11').length,4);
  const packet=await backup({classes:[],sessions:[l.s],banks:[bank]});
  const restored=(await parseBackup(JSON.stringify(packet))).sessions[0];
  eq(rowsFor(restored,bank,'name','','latest'),rows('latest'));
});

test('W08: запас по более долгому прогнозу, предупреждение до выдачи, граница 419 / 420 с',()=>{
  eq(timeMargin({base:400,expected:390},7),{seconds:20,history:false});
  eq(timeMargin({base:400,expected:430},7),{seconds:-10,history:true});
  eq(timeMargin({base:420},7).seconds,0);
  eq(timeMargin({base:500},null),null);
  for(const seconds of [11,12]){
    const l=lesson({target:5,minutes:7,answer:80},28);
    l.step('begin');
    eq([90000,89999,1,0,null].map(ms=>ticketTimeShort(l.s,ms)),[false,true,true,false,false]);
    for(let i=0;i<4;i++){l.step('open',{},12000);l.grade(90000);}
    eq(remainingTime(l.s),12000);
    l.step('open',{},seconds*1000);
    if(seconds===11){
      eq(l.s.state,'active');eq(ticketTimeShort(l.s,1000),false);
      l.grade(90000);eq(calculate(l.s).checked,5);
    }else eq(calculate(l.s).checked,4);
    eq(l.s.stop,'time');eq(l.s.usedTicketIds.length,calculate(l.s).checked);
  }
});
