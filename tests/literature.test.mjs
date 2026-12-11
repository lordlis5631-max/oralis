import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {adaptBank,combineBanks,parsePublicBank,publicBankFile,publicTicket,sealBank} from '../js/bank.js';
import {bankChapters,chapterRange,literatureRubric,sameChapters,sessionContext,standardZero,ticketChapters} from '../js/bank-context.js';
import {createSession,selection,transition} from '../js/session.js';
import {backup,parseBackup,resultsCsv,tables} from '../js/results.js';
import {files} from '../tools/runtime-files.mjs';
import {bankFixture,books,catalog,sha256,sourceFile} from './literature-fixtures.mjs';

const russian=await bankFixture('ru-7-participle');
const inputs=await Promise.all(books.map(async (book)=>({
  ...await bankFixture(book.id),book,poolBytes:await readFile(sourceFile(book,'pool')),
  publicBytes:await readFile(sourceFile(book,'public'))
})));
const cfg=(bank,pupils)=>({present:pupils.map((p)=>p.id),title:'Синтетическая проверочная',
  date:'2026-12-08',topics:bank.topics,settings:{reading:bank.reading,answer:bank.answer,planned:50,nameMode:'number'}});

test('L01: catalogue and source checksums, untouched pairs, wording and semantic labels',()=>{
  assert.deepEqual(catalog.map(({id,count})=>[id,count]),[[russian.bank.id,120],...books.map((book)=>[book.id,48])]);
  assert.equal(russian.bank.hash,'267ab2f38adadbb2624e8555cc799990757e1e7fdede65a555fce71ff36df91d');
  for (const {bank,raw,book,poolBytes,publicBytes} of inputs) {
    assert.equal(bank.hash,book.hash);
    assert.equal(sha256(poolBytes),book.poolHash);
    assert.equal(sha256(publicBytes),book.publicHash);
    assert.equal(bank.version,'2.0.0');
    assert.deepEqual(bank.tickets,raw.tickets);
    assert.deepEqual(bankChapters(bank),book.chapters);
    const pool=JSON.parse(poolBytes);
    assert.equal(pool.questions.length,96);
    assert.equal(pool.tickets.length,48);
    const byId=new Map(pool.questions.map((question)=>[question.id,question]));
    const allQuestions=new Set(pool.tickets.flatMap((ticket)=>ticket.question_ids));
    assert.equal(allQuestions.size,96);
    for (const [i,ticket] of bank.tickets.entries()) {
      const pair=pool.tickets[i];
      assert.deepEqual([ticket.id,ticket.number],[pair.id,pair.number]);
      assert.ok(sameChapters(ticketChapters(ticket),book.chapters));
      assert.deepEqual(ticket.blocks.map((block)=>block.label),['А','Б']);
      const original=pair.question_ids.map((id)=>byId.get(id));
      assert.deepEqual(ticket.lexemes,original.map((q)=>q.semantic_family));
      assert.equal(ticket.family,ticket.lexemes.join(' | '));
      ticket.blocks.forEach(({items:[item]},index)=>{
        const source=original[index];
        assert.deepEqual([item.prompt,item.answer],[source.prompt,source.answer]);
        assert.deepEqual(Object.keys(publicTicket(ticket).blocks[index].items[0]),['prompt','request']);
      });
    }
  }
});

test('L01 L03: wrong or duplicate chapter, wrong number, and missing ticket are rejected',()=>{
  for (const {meta,raw} of inputs) {
    for (const changed of [
      (copy)=>{copy.tickets[0].blocks[1].title=copy.tickets[0].blocks[0].title;},
      (copy)=>{copy.tickets[0].blocks[0].title='Глава I';},
      (copy)=>{copy.tickets[0].id='other';},
      (copy)=>{copy.tickets.pop();}
    ]) {
      const copy=structuredClone(raw);
      changed(copy);
      assert.throws(()=>adaptBank(meta,copy),/неверный состав литературного комплекта/);
    }
  }
});

test('L04 L05 L08: reserve, clock, 48 unique issues, exhaustion and a round-trip of an unfinished session',async ()=>{
  for (const [index,{bank}] of inputs.entries()) {
    const pupils=Array.from({length:32+index*3},(_,i)=>({id:'s'+i,fullName:'Фикстуров Ученик '+i,displayName:'',active:true}));
    const roster={id:'literature-class',name:'7А',students:pupils,archived:false,revision:0,updatedAt:0};
    assert.deepEqual([bank.reading,bank.answer],[10,50]);
    assert.deepEqual(bank.grading,{2:'0–1 балл',3:'2 балла',4:'3 балла',5:'4 балла'});
    assert.match(selection(bank,bank.topics,{reading:10,answer:50},49),/Уникальных билетов меньше/);
    let s=createSession(roster,bank,cfg(bank,pupils),()=>0.5,0);
    const command=(type,extra={})=>{s=transition(s,{type,...extra},bank,{now:s.updatedAt+500,elapsed:100,rng:()=>0});};
    command('begin');
    const before=s.currentAttemptId;
    command('pause');
    command('begin');
    assert.equal(s.currentAttemptId,before);
    command('grade',{grade:5});
    const marks=structuredClone(s.results);
    while (s.usedTicketIds.length<48) command('replace',{reason:'technical'});
    command('replace',{reason:'technical'});
    assert.equal(new Set(s.usedTicketIds).size,48);
    assert.equal(s.blocked,true);
    assert.deepEqual(s.results,marks);
    command('unfinished');
    const packet=await backup({classes:[roster],sessions:[s],banks:[bank]},'oralis-session');
    assert.equal(packet.context.work,books[index].name);
    assert.deepEqual(packet.context.chapters,books[index].chapters);
    const restored=await parseBackup(JSON.stringify(packet),[russian.bank,bank]);
    assert.deepEqual(restored.sessions,[JSON.parse(JSON.stringify(s))]);
    assert.equal(restored.banks[0].snapshotHash,bank.snapshotHash);
    const sheets=tables(s,bank);
    assert.ok(sheets.Сводка.some(([field,value])=>field==='Произведение'&&value===books[index].name));
    assert.match(resultsCsv(s,bank,sheets.Ведомость),new RegExp(chapterRange(books[index].chapters)));
  }
});

test('L07: all supplied scoring criteria, original public snapshots and conflicting reimports',async ()=>{
  let partial=0, indivisible=0, individualZero=0;
  for (const {bank,publicBytes,poolBytes} of inputs) {
    const publicFile=JSON.parse(publicBytes);
    const publicBank=await parsePublicBank(publicBytes.toString('utf8'));
    assert.deepEqual(publicBank,bank);
    assert.equal(combineBanks([bank,publicBank]).length,1);
    assert.deepEqual(await publicBankFile(bank),publicFile);
    const pool=JSON.parse(poolBytes);
    const byId=new Map(pool.questions.map((question)=>[question.id,question]));
    for (const [i,ticket] of bank.tickets.entries()) {
      ticket.blocks.forEach(({items:[item]},block)=>{
        const question=byId.get(pool.tickets[i].question_ids[block]);
        const criteria=literatureRubric(item.details);
        assert.equal(criteria.full,question.scoring[2]);
        assert.equal(criteria.zero,question.scoring[0]);
        if (question.partial_allowed) {
          assert.equal(criteria.partial,question.scoring[1]);
          partial++;
        } else {
          assert.equal(criteria.partial,undefined);
          assert.equal(criteria.explanation,question.scoring[1]);
          indivisible++;
        }
        if (criteria.zero!==standardZero) individualZero++;
      });
    }
    const altered=structuredClone(publicFile);
    altered.bank.tickets[0].blocks[0].items[0].answer+=' подмена';
    await assert.rejects(parsePublicBank(JSON.stringify(altered)),/контрольная сумма/);
    delete altered.bank.snapshotHash;
    delete altered.bank.snapshotVersion;
    altered.bank=await sealBank(altered.bank);
    const conflict=await parsePublicBank(JSON.stringify(altered));
    assert.throws(()=>combineBanks([bank,conflict]),/разные снимки/);
  }
  assert.equal(partial+indivisible,192);
  assert.ok(partial>0&&indivisible>0);
  assert.equal(individualZero,0,'В обоих поставленных банках общий критерий нулевого ответа');
  const sample=literatureRubric('2 балла: Полный ответ.\n1 балл: Один признак.\n0 баллов: Перепутаны герои.');
  assert.equal(sample.zero,'Перепутаны герои.');
  assert.equal(literatureRubric('Ключ старого формата'),null);
});

test('L08 L09: legacy subject without fabricated chapters and runtime without authoring sources',async ()=>{
  const context=sessionContext({bankId:russian.bank.id,bankVersion:'2.0.0',topics:['Причастие'],
    settings:{reading:10,answer:80}},null);
  assert.equal(context.subject,'Русский язык');
  assert.deepEqual(context.chapters,[]);
  const runtime=await files();
  assert.ok(catalog.every(({path})=>runtime.includes(path.slice(2))));
  assert.ok(runtime.every((path)=>!/(pool|public|reference|fixtures|copy)/.test(path)));
});
