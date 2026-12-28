import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptBank,parsePublicBank,publicBankFile,publicTicket,sealBank} from '../js/bank.js';
import {bankContext,contextCaption,literatureRubric} from '../js/bank-context.js';
import {finalBankId,finalSnapshotHash} from '../js/final-bank.js';
import {createSession,pickTicket,transition} from '../js/session.js';
import {backup,parseBackup,resultsCsv,tables} from '../js/results.js';
import {files} from '../tools/runtime-files.mjs';
import {bankFixture} from './literature-fixtures.mjs';

const {bank,raw,meta}=await bankFixture(finalBankId);
const byId=new Map(raw.questions.map((q)=>[q.id,q]));

test('Final pilot: approved input, all 120 exact occurrences, public snapshot and projector fields',async()=>{
  assert.equal(bank.hash,'10a8c1efc704efc89d2d213bed6e523d2a983282659707a09b1ff5e98853f572');
  assert.equal(bank.snapshotHash,finalSnapshotHash);
  assert.deepEqual([bank.status,bank.version,bank.grade,bank.reading,bank.answer],['pilot','2.0.0',8,10,60]);
  assert.deepEqual(bank.grading,{2:'0–1 балл',3:'2 балла',4:'3 балла',5:'4 балла'});
  assert.equal(byId.size,80);
  assert.equal(bank.tickets.length,60);
  for(const [index,ticket] of bank.tickets.entries()) {
    const original=raw.tickets[index];
    assert.equal(ticket.id,'KDF2-'+String(original.number).padStart(3,'0'));
    assert.equal(original.series,index<30?1:2);
    assert.deepEqual(ticket.lexemes,original.questions);
    assert.deepEqual(ticket.blocks.map(({title})=>title),['Знание текста','Анализ произведения']);
    for(const [i,block] of ticket.blocks.entries()) {
      const [item]=block.items;
      const q=byId.get(original.questions[i]);
      assert.deepEqual([item.prompt,item.answer],[q.prompt,q.answer]);
      assert.ok(q.criteria.every((criterion)=>item.answer.includes(criterion)));
      assert.ok(literatureRubric(item.details,item.answer).partial);
      assert.deepEqual(publicTicket(ticket).blocks[i].items,[{prompt:q.prompt,request:undefined}]);
    }
  }
  assert.notEqual(bank.tickets[0].blocks[0].items[0].details,bank.tickets[0].blocks[1].items[0].details);
  assert.equal(contextCaption(bankContext(bank)),'Литература · Капитанская дочка · Итоговый опрос (I–XIV)');
  const snapshot=await publicBankFile(bank);
  assert.deepEqual(await parsePublicBank(JSON.stringify(snapshot)),bank);
  assert.ok((await files()).includes(meta.path.slice(2)));
  snapshot.bank.tickets[0].blocks[0].items[0].answer+=' Подмена.';
  await assert.rejects(parsePublicBank(JSON.stringify(snapshot)),/итоговый снимок/);
  delete snapshot.bank.snapshotVersion;
  delete snapshot.bank.snapshotHash;
  await assert.rejects(sealBank(snapshot.bank),/итоговый снимок/);
});

test('Final pilot validator rejects invalid structure, source, pair, and scoring',()=>{
  for(const mutate of [
    (d)=>{d.version='1.0.0-pilot';}, (d)=>{d.answerSeconds=50;}, (d)=>{d.grading[5]=3;},
    (d)=>{d.questions[0].id='wrong';}, (d)=>{d.questions.pop();}, (d)=>{d.questions[0].answer='Подмена';},
    (d)=>{d.questions[0].chapter='XV';}, (d)=>{d.questions[0].category='мотив';},
    (d)=>{d.questions[0].source='https://example.test/';}, (d)=>{d.tickets[0].series=2;},
    (d)=>{d.tickets[0].id='KDF2-02';}, (d)=>{d.tickets[0].questions[0]='KD-F-K99';},
    (d)=>{d.tickets[0].questions=[...d.tickets[1].questions]; d.tickets[0].estimatedAnswerSeconds=d.tickets[1].estimatedAnswerSeconds;},
    (d)=>{const [a,b]=d.tickets[0].questions.map((id)=>d.questions.find((q)=>q.id===id)); b.level=a.level;b.difficulty=a.difficulty;},
    (d)=>{const [a,b]=d.tickets[0].questions.map((id)=>d.questions.find((q)=>q.id===id)); b.episodeTags=[a.episodeTags[0]];}
  ]) {
    const altered=structuredClone(raw);
    mutate(altered);
    assert.throws(()=>adaptBank(meta,altered),/Итоговый банк/);
  }
  assert.throws(()=>adaptBank({...meta,format:'blocks-v1'},raw),/формат итогового банка/);
  assert.throws(()=>adaptBank({...meta,version:'2.1.0'},raw),/запись каталога/);
});

test('Final draw: either series, all 60 issued once, optimal overlap and exhaustion after 60',()=>{
  const starts=new Set();
  for(const seed of [1,2,8192,65536]) {
    let state=seed;
    const rng=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
    const used=[],seen=new Set();
    for(let n=0;n<60;n++) {
      const {ticket}=pickTicket(bank,used,rng);
      const series=Number(ticket.number)<=30?1:2;
      if(n===0) starts.add(series);
      assert.ok(!used.includes(ticket.id));
      const repeats=(item)=>item.lexemes.filter((id)=>seen.has(id)).length;
      if(n<30) {
        assert.equal(series,Number(used[0]?.slice(-3)??ticket.number)<=30?1:2);
        assert.equal(repeats(ticket),0);
      } else {
        assert.equal(repeats(ticket),Math.min(...bank.tickets.filter((item)=>!used.includes(item.id)).map(repeats)));
      }
      used.push(ticket.id);
      for(const id of ticket.lexemes) seen.add(id);
    }
    assert.equal(seen.size,80);
    assert.equal(pickTicket(bank,used,rng).ticket,undefined);
  }
  assert.deepEqual(starts,new Set([1,2]));
});

test('Final session: second series survives pause, replace, defer and backup; export identifies exact snapshot',async()=>{
  const roster={id:'final-fixture',name:'8А',archived:false,revision:0,updatedAt:0,
    students:Array.from({length:35},(_,i)=>({id:'s'+i,fullName:'Фикстуров Ученик '+i,displayName:'',active:true}))};
  let session=createSession(roster,bank,{title:'Итоговая проба',date:'2026-12-21',present:roster.students.map((s)=>s.id),
    topics:bank.topics,settings:{delivery:'auto',reading:10,answer:60,planned:60,nameMode:'number'}},()=>.9);
  const step=(type,extra={},value=.9)=>{session=transition(session,{type,...extra},bank,{now:session.updatedAt+400,elapsed:300,rng:()=>value});};
  step('begin');
  assert.ok(Number(session.usedTicketIds[0].slice(-3))>30);
  step('replace',{reason:'technical'},0);
  step('defer',{},0);
  for(let i=0;i<8;i++) step('grade',{grade:4},0);
  step('pause');
  const saved=await parseBackup(JSON.stringify(await backup({classes:[roster],sessions:[session],banks:[bank]})),[bank]);
  assert.deepEqual(saved.sessions[0],JSON.parse(JSON.stringify(session)));
  assert.deepEqual(saved.banks,[bank]);
  session=saved.sessions[0];
  const attempt=session.currentAttemptId;
  step('begin',{},0);
  assert.equal(session.currentAttemptId,attempt);
  while(session.state==='active') step('grade',{grade:5},0);
  assert.equal(session.results.length,35);
  assert.equal(new Set(session.usedTicketIds.slice(0,30).flatMap((id)=>bank.tickets.find((t)=>t.id===id).lexemes)).size,60);
  const sheets=tables(session,bank),summary=Object.fromEntries(sheets.Сводка);
  assert.deepEqual([summary.Главы,summary['Версия банка'],summary['ID банка'],summary['SHA-256 банка']],['I–XIV','2.0.0',bank.id,bank.hash]);
  assert.ok(resultsCsv(session,bank,sheets.Ведомость).includes(bank.hash));
});
