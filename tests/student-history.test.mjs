import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition} from '../js/session.js';
import {setTransferred,journalEntries} from '../js/journal.js';
import {studentHistory,studentSummary} from '../js/student-history.js';
import {bankFixture} from './literature-fixtures.mjs';

const {bank:ru}=await bankFixture('ru-8-oge-2');
const {bank:lit}=await bankFixture('lit-8-kapitanskaya-dochka-viii-ix');
const {bank:older}=await bankFixture(lit.id,{version:'2.0.0'});
const banks=[ru,lit,older];
const date='2026-01-14',start=new Date(date+'T23:59:55').getTime(),rng=()=>.999;
const eq=assert.deepEqual;
function step(s,type,fields={},ms=1000){
  return transition(s,{type,...fields},banks.find(b=>b.key===s.bankKey),{now:s.updatedAt+ms,elapsed:150,rng});
}
function begin(bank=ru,classId='a',at=start){
  const students=['one','two','three'].map((id,i)=>({id,number:i+1,active:true,fullName:'Тест А',displayName:''}));
  return step(createSession({students,name:'8Т',id:classId},bank,{date,topics:bank.topics,title:'Урок',
    present:students.map(p=>p.id),settings:{reading:10,answer:60,nameMode:'number'}},rng,at),'begin');
}
function work(bank=ru,grade=4,group='a',at=start,state='completed'){
  let s=begin(bank,group,at);
  for(const g of [grade,2]) s=step(step(s,'open'),'grade',{grade:g});
  return step(s,state);
}
const history=(...sessions)=>studentHistory({sessions,banks},'a','one');
const summary=(...works)=>studentSummary(history(...works));
test('P01 · Тёзки, переименование, тот же ID в другом классе и отменённая работа',()=>{
  const s=work(),b=work(ru,3,'b'),old=work(lit,5,'a',start-86400000,'unfinished');
  old.classSnapshot.name='Прежний класс';
  old.classSnapshot.students[0].fullName='Прежнее имя';
  const data={sessions:[old,b,s,work(ru,4,'a',start,'cancelled')],banks};
  const before=structuredClone(data.sessions);
  const view=studentSummary(studentHistory(data,'a','one'));
  eq(view.answers.map(r=>r.grade),[4,5]);eq(view.mean,4.5);
  eq(studentHistory(data,'a','two').map(r=>r.grade),[2,2]);
  eq(studentHistory(data,'a','three'),[]);
  eq(data.sessions,before);
});
test('P02 · После исправления сохранена дата ответа, прежняя оценка не дублируется, флажок требует сверки',()=>{
  const s=work(),marked=setTransferred(s,journalEntries(s).find(r=>r.student.id==='one'),true);
  eq(summary(marked).done,1);
  const corrected=step(marked,'correct',{studentId:'one',grade:5,reason:'Проверка'},86400000);
  const view=summary(corrected);
  eq([view.answers.length,view.mean,view.done],[1,5,0]);
  const r=view.answers[0];
  eq([r.day,r.corrected,r.transfer,r.previous],[date,'2026-01-16','changed',4]);
  eq(studentHistory({sessions:[s],banks},'a','two')[0].day,'2026-01-15');
});
test('P03 · Замена, отложение, пропуск, аннулирование и удаление не понижают среднее',()=>{
  const fields={studentId:'one'};
  const replaced=step(step(begin(),'open'),'replace',{reason:'technical'});
  const deferred=step(step(begin(),'open'),'defer');
  const missed=step(begin(),'skip',{reason:'absent'});
  const annulled=step(work(),'annulResult',fields);
  const purged=step(work(),'purgeResult',fields);
  eq(history(purged),[]);
  const view=summary(annulled,replaced,deferred,missed);
  eq(view.mean,null);eq(view.answers,[]);
  eq(view.other.map(r=>r.status).sort(),['Замена билета','Ответ не завершён','Ответ аннулирован','Ответ отложен','Отсутствовал'].sort());
  eq(view.other.find(r=>r.status==='Замена билета').reason,'Техника');
  eq(history(step(missed,'undoSkip')),[]);
});
test('P04 · Точная версия билета, обе границы периода, предмет и банк, пустая выборка',()=>{
  const old=work(older,5);
  const list=history(work(),old,work(lit,3,'a',start-86400000));
  const view=studentSummary(list,{subject:lit.subject});
  eq(view.answers.map(r=>r.version),[older.version,lit.version]);
  eq(view.answers[0].ticket,older.tickets.find(t=>t.id===old.attempts[0].ticketId).number);
  eq(view.topics.length,1);eq(view.topics[0].mean,4);
  eq(studentSummary(list,{from:date,to:date,bankId:ru.id}).answers.length,1);
  eq(studentSummary(list,{from:'2026-01-15'}).mean,null);
  eq(studentSummary(list,{from:'2025-02-29'}).invalid,true);
  eq(studentSummary(list,{from:date,to:'2026-01-13'}).invalid,true);
});
test('P05 · Последние пять отметок показаны по порядку, среднее рассчитано за весь период',()=>{
  const view=summary(...[2,3,4,5,5,5].map((grade,i)=>work(ru,grade,'a',start+86400000*i)));
  eq(view.topics[0].recent,[3,4,5,5,5]);eq(view.mean,4);eq(view.topics[0].count,6);
  eq(view.answers[0].day,'2026-01-19');
});

const day=i=>'2026-01-'+String(i+1).padStart(2,'0');
const series=grades=>grades.map((grade,i)=>({grade,day:day(i),bankId:'b',subject:'Тест'})).reverse();
const topic=(grades,options={},today=day(10))=>studentSummary(series(grades),options,today).topics[0];

test('M01 · Направление по соседним оценкам, повторы, разворот и недостаток данных',()=>{
  for (const [grades,trend] of [
    [[2],'few'],[[5,2],'few'],[[2,2],'few'],[[4,4,4],'steady'],[[3,4,4,5],'up'],
    [[4,3,3],'down'],[[5,2,5],'mixed'],[[4,5,4,5],'mixed'],[[5,4,4],'down']
  ]) eq(topic(grades).trend,trend);
  eq(studentSummary([]).topics,[]);
});
test('M02 · Подсказка после двух низких отметок или падения на два балла, без штрафа за давность',()=>{
  for(const grades of [[4,3,3],[2,2,2],[3,5,3],[5,4,2]]) eq(topic(grades).review,true);
  for(const grades of [[3,3],[2,2,4],[5,4,3],[5,5,4],[4,5,5]]) eq(topic(grades).review,false);
  const past=topic([4,3,3],{},'2027-01-03');
  eq([past.mean,past.age,past.trend],[10/3,365,'down']);
  eq(topic([4,3,3],{to:day(2)},day(2)).review,true);
});
test('M03 · Пять последних и весь период, пересчёт на границах, отсутствие рекомендаций для прошлого периода',()=>{
  const grades=[5,2,2,3,4,5],all=topic(grades);
  eq([all.count,all.mean,all.trend,all.lastDay,all.age],[6,3.5,'up',day(5),5]);
  const past=topic(grades,{to:day(2)});
  eq([past.mean,past.trend,past.lastDay,past.age,past.review],[3,'down',day(2),null,false]);
  eq(topic(grades,{from:day(3),to:day(4)}).trend,'few');
  eq(topic(grades,{from:day(3)}).mean,4);
});
test('M04 · Местные даты, високосный день, переход часов, будущая и неизвестная дата',()=>{
  for(const [last,today,age] of [
    ['2024-02-28','2024-03-01',2],['2026-03-08','2026-03-09',1],['2026-11-01','2026-11-02',1],
    ['2026-01-01','2026-01-01',0],['2026-12-31','2027-01-01',1],['2026-01-02','2026-01-01',null],
    ['','2026-01-01',null],['2025-02-29','2026-01-01',null]
  ]) {
    const rows=series([5,3,2]);rows[0].day=last;
    const g=studentSummary(rows,{},today).topics[0];
    eq([g.age,g.review],[age,age!==null]);
  }
});
test('M05 · Исправление пересчитывает серию на исходную дату, отмена и удаление убирают сигнал',()=>{
  const a=work(older,5),b=work(lit,3,'a',start+86400000),c=work(lit,4,'a',start+172800000,'unfinished');
  const other=work(ru,2,'a',start+259200000);
  const select=s=>studentSummary(history(other,b,a,s),{subject:lit.subject},'2026-01-20').topics[0];
  const edited=step(step(c,'completed'),'correct',{studentId:'one',grade:2,reason:'Тест'},86400000*5);
  eq([select(c).trend,select(c).review],['mixed',false]);
  const g=select(edited);
  eq([g.recent,g.trend,g.review,g.age],[[5,3,2],'down',true,4]);
  for(const type of ['annulResult','purgeResult']){
    const t=select(step(edited,type,{studentId:'one'}));
    eq([t.recent,t.trend,t.age,t.review],[[5,3],'few',5,false]);
  }
});
