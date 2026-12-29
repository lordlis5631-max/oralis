import test from 'node:test';
import assert from 'node:assert/strict';
import {createSession,transition} from '../js/session.js';
import {checkSession} from '../js/session-validation.js';
import {calculate,tables,backup,parseBackup} from '../js/results.js';
import {backupIndex,backupStatus} from '../js/backup-status.js';
import {journalEntries,journalSelection,setTransferred,undoTransfer,daySummary,adjacentDays,validDay} from '../js/journal.js';
import {bankFixture} from './literature-fixtures.mjs';

const bank=(await bankFixture('ru-8-oge-2')).bank;
const date='2026-12-10',start=new Date(date+'T23:59:55').getTime();
const rng=()=>.999;
const eq=assert.deepEqual;
function act(s,type,fields={},gap=1000){
  const next=transition(s,{type,...fields},bank,{now:s.updatedAt+gap,elapsed:100,rng});
  checkSession(next,bank);
  return next;
}
function work(id='test',state='completed'){
  const students=['Тест Б','Тест А','Тест А','Тест В'].map((fullName,i)=>({id:'s'+i,active:true,fullName,displayName:''}));
  const roster={id,name:'8Т',students,revision:1,updatedAt:1,archived:false};
  const session=createSession(roster,bank,{title:'Тест',date,topics:bank.topics,present:students.map(s=>s.id),
    settings:{nameMode:'number',target:3,reading:10,answer:60}},rng,start);
  let s=act(session,'begin');
  for(let grade=3;grade<=5;grade++)s=act(act(s,'open'),'grade',{grade});
  return state==='stopped'?s:act(s,state);
}
const first=s=>journalEntries(s).find(e=>e.student.id==='s0');
const mark=s=>setTransferred(s,first(s),true);
const correct=(s,grade)=>act(s,'correct',{studentId:'s0',grade,reason:'Проверка'},86400000);

test('J01 · День ответа, однофамильцы, несколько работ и классов, отмена и удаление',()=>{
  const s=work();
  const rows=journalEntries(s);
  eq(rows.map(e=>e.name),['Тест А · № 2','Тест А · № 3','Тест Б']);
  eq(rows.map(e=>e.day),['2026-12-11','2026-12-11',date]);
  const all=[mark(s),work('second'),work('test','unfinished'),work('test','cancelled')].flatMap(journalEntries);
  const selected=journalSelection(all,{day:date,mode:'pending',classId:'test'});
  eq([selected.total,selected.done,selected.rows.length,selected.available.size],[2,1,1,2]);
  eq(journalSelection(all,{day:date}).total,3);
  eq(journalSelection(all,{day:''}).total,0);
  eq(first(act(mark(s),'annulResult',{studentId:'s0'})),undefined);
  eq(first(act(mark(s),'purgeResult',{studentId:'s0'})),undefined);
});
test('J02 · Флажок не меняет саму проверочную, очередь, статистику, время и выгрузки',()=>{
  for(const state of ['unfinished','completed']){
    const s=work('test',state),next=mark(s);
    checkSession(next,bank);
    eq(first(s).status,'pending');
    eq(first(next).status,'done');
    eq(calculate(next),calculate(s));
    eq(tables(next,bank),tables(s,bank));
    eq(mark(next),next);
    const reverted=setTransferred(next,first(next),false);
    eq(reverted,{...s,revision:s.revision+2});
  }
});
test('J03 · Сверка старых дат, повторные правки, возврат исходной оценки и повторный перенос',()=>{
  const s=mark(work());
  const changed=correct(correct(s,4),5),e=first(changed);
  eq([e.day,e.previous.grade,e.result.grade,e.status],[date,3,5,'changed']);
  const list=journalEntries(changed);
  eq(journalSelection(list,{day:date,mode:'pending'}).rows,[e]);
  eq(journalSelection(list,{day:'2026-12-28',mode:'changed'}).rows,[e]);
  eq(journalSelection(list,{day:'2026-12-28'}).changes,1);
  eq(first(correct(changed,3)).status,'done');
  const synced=mark(changed);
  eq(synced.results.filter(r=>r.inJournal).length,1);
  eq(first(synced).previous.grade,5);
  eq(first(correct(synced,3)).status,'changed');
  eq(first(correct(work(),5)).status,'pending');
});
test('J11 · Отмена последней оценки, возврат и повторное оценивание незавершённой работы',()=>{
  const s=work('test','unfinished');
  const last=s=>journalEntries(s).find(e=>e.student.id==='s2');
  const undo=act(setTransferred(s,last(s),true),'undo');
  eq(last(undo),undefined);
  eq(last(act(undo,'restoreGrade')).status,'done');
  const revised=act(undo,'correct',{studentId:'s2',grade:2,reason:'Проверка'});
  eq(last(revised).status,'changed');
  eq(last(revised).previous.grade,5);
});

test('J04 · Старые и новые JSON, отказ при ложной или двойной пометке',async()=>{
  for(const s of [work(),mark(work()),correct(mark(work()),4)]){
    const copy=await backup({sessions:[s],classes:[],banks:[bank]});
    const read=()=>parseBackup(JSON.stringify(copy));
    eq(journalEntries((await read()).sessions[0]).map(e=>e.status),journalEntries(s).map(e=>e.status));
    if(first(s).status==='changed'){
      copy.sessions[0].results.at(-1).inJournal=true;
      await assert.rejects(read);
    }
    copy.sessions[0].results[0].inJournal=false;
    await assert.rejects(read);
  }
});
test('J05 · Не записывать в активную, удалённую или изменённую в другой вкладке работу',()=>{
  const live=work('test','stopped'),s=work(),e=first(s);
  assert.ok(first(live).locked);
  assert.throws(()=>mark(live),/завершите/);
  for(const other of [undefined,work(),mark(s),correct(s,4),act(s,'purgeResult',{studentId:'s0'})])
    assert.throws(()=>setTransferred(other,e,true),/изменилась/);
  assert.throws(()=>setTransferred(s,{...e,day:''},true),/изменилась/);
});

const tomorrow='2026-12-11';
const period={mode:'period',from:date,to:tomorrow};
test('K01 · Включительные границы, пропуски, фильтр периода и исправления',()=>{
  const a=mark(work()),b=correct(mark(work('b')),5);
  const entries=[a,b].flatMap(journalEntries);
  eq(journalSelection(entries,period).rows.length,5);
  const one=journalSelection(entries,{...period,to:date});
  eq([one.total,one.done,one.rows[0].status],[2,1,'changed']);
  eq(journalSelection(entries,{...period,classId:'test'}).rows.length,2);
  eq(journalSelection(entries,{...period,from:tomorrow}).rows.length,4);
  eq(journalSelection(entries,{...period,from:'2026-12-12'}).invalid,true);
  for(const from of ['','2025-02-29','2026-04-31','invalid',null]){
    eq(journalSelection(entries,{...period,from}).rows,[]);
    eq(validDay(from),false);
  }
  assert.ok(validDay('2024-02-29'));
  eq(journalSelection(entries,{...period,from:tomorrow,mode:'changed'}).rows,[first(b)]);
});
test('K02 · Сводка дня, несколько работ одного класса, начало учёта и отмена',()=>{
  const a=work(),b=work('b'),c=work('test','unfinished');
  const sessions=[mark(a),b,c,work('b','cancelled')];
  eq(daySummary(sessions,tomorrow,date),{works:3,classes:2,total:6,done:0,earlier:2});
  eq(daySummary(sessions,date,date),{works:3,classes:2,total:3,done:1,earlier:0});
  eq(daySummary(sessions,tomorrow,tomorrow).earlier,0);
  eq(daySummary([act(a,'annulResult',{studentId:'s0'})],date,date).total,0);
  eq(daySummary([],date,date),{works:0,classes:0,total:0,done:0,earlier:0});
});
test('K03 · Стрелки пропускают дни без оценок, учитывают класс, обе границы',()=>{
  const earlier='2026-11-26',later='2027-01-29';
  const entries=[{...first(work()),day:earlier},first(work('b')),{...first(work()),day:later}];
  eq(adjacentDays(entries,tomorrow,''),{before:date,after:later});
  eq(adjacentDays(entries,tomorrow,'test'),{before:earlier,after:later});
  eq(adjacentDays(entries,date,'b'),{before:'',after:''});
  eq(adjacentDays(entries,earlier,''),{before:'',after:date});
  eq(adjacentDays(entries,'',''),{before:'',after:''});
});
test('K04 · Отмена переноса возвращает именно прежнюю редакцию, защищена от устаревших данных',()=>{
  for (const initial of [work(),correct(mark(work()),4)]) {
    const saved=mark(initial);
    const previous=first(initial).previous?.id;
    const undone=undoTransfer(saved,first(saved),previous);
    eq(undone,{...initial,revision:initial.revision+2});
    checkSession(undone,bank);
    assert.throws(()=>undoTransfer(undone,first(saved),previous),/изменилась/);
    assert.throws(()=>undoTransfer(correct(saved,5),first(saved),previous),/изменилась/);
    assert.throws(()=>undoTransfer(saved,first(saved),'missing'),/прежняя/);
    assert.throws(()=>undoTransfer(undefined,first(saved),previous),/изменилась/);
  }
});
const dataset=(...sessions)=>({sessions,classes:[],banks:[]});
test('K05 · Одну правку считают один раз, флажки отдельно, удаление и отмена',()=>{
  const a=work(),b=work('b'),prior=backupIndex(dataset(a,b),start);
  const changed=mark(correct(correct(a,4),5));
  let status=backupStatus(dataset(changed,act(b,'annulResult',{studentId:'s0'}),work()),structuredClone(prior),start+10);
  eq(status,{at:start,added:3,edited:1,removed:1,transfers:1,dirty:true,remind:false});
  eq(backupStatus(dataset(mark(a),b),prior).edited,0);
  eq(backupStatus(dataset(act(a,'purgeResult',{studentId:'s0'})),prior).removed,4);
  eq(backupStatus(dataset(a),backupIndex(dataset(changed),start)).edited,1);
  eq(backupStatus(dataset(),null).remind,false);
  eq(backupStatus(dataset(a),null).remind,true);
  const stored=JSON.stringify([...prior.rows]);
  for(const privateText of ['Тест','fullName','grade','studentId'])assert.ok(!stored.includes(privateText));
});
test('K06 · Ровно семь дней, без изменений и во время опроса напоминание скрыто',()=>{
  const a=work(),prior=backupIndex(dataset(a),start),deadline=start+7*86400000;
  eq(backupStatus(dataset(a),prior,deadline).dirty,false);
  eq(backupStatus(dataset(a),prior,deadline).remind,false);
  eq(backupStatus(dataset(mark(a)),prior,deadline-1).remind,false);
  eq(backupStatus(dataset(mark(a)),prior,deadline).remind,true);
  eq(backupStatus(dataset(work('x','stopped')),prior,deadline).remind,false);
  eq(backupStatus({...dataset(a),classes:[{id:'c',revision:1,students:[]}]},prior,deadline).remind,true);
});
