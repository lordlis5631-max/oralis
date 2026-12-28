import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {combineBanks,matchingBanks,parsePublicBank,publicBankFile,publicTicket} from '../js/bank.js';
import {backup,parseBackup,resultsCsv,tables} from '../js/results.js';
import {createSession,pickTicket,transition} from '../js/session.js';
import {files} from '../tools/runtime-files.mjs';
import {bankFixture,catalog,sha256} from './literature-fixtures.mjs';

const {meta,raw,bank}=await bankFixture('ru-8-oge-9');
const {bank:oge2}=await bankFixture('ru-8-oge-2');
const topic='ОГЭ № 9. Словосочетания';
const instruction='Определите исходный вид связи. Замените словосочетание синонимичным со связью, указанной справа.';

test('ОГЭ № 9: отдельный банк, исходные 60 билетов и только открытые условия на проекторе',()=>{
  assert.deepEqual(meta,{id:'ru-8-oge-9',version:'1.0.0',format:'blocks-v1',subject:'Русский язык',
    grade:8,topics:[topic],count:60,path:'./data/Oralis_OGE9_8_v1_blocks.json'});
  assert.equal(catalog.filter(({id})=>id===meta.id).length,1);
  assert.deepEqual(matchingBanks([oge2,bank],[topic]),[bank]);
  assert.deepEqual(matchingBanks([oge2,bank],[topic,...oge2.topics]),[]);
  assert.equal(bank.hash,'7bd2225241ad74a538256e36858902d381d6cf5ac9b054f6bacc8ab3ce5946d4');
  assert.deepEqual([bank.reading,bank.answer,bank.tickets.length],[10,60,60]);
  assert.deepEqual(bank.grading,{2:'0–2 балла',3:'3 балла',4:'4 балла',5:'5–6 баллов'});
  assert.deepEqual(bank.tickets,raw.tickets);
  const prompts=new Set(),answers=new Set(),directions={};
  for (const [i,ticket] of bank.tickets.entries()) {
    const number=String(i+1).padStart(3,'0');
    assert.deepEqual([ticket.id,ticket.number,ticket.topic,ticket.blocks.length],['OGE9-8-'+number,number,topic,1]);
    const {items}=ticket.blocks[0];
    assert.equal(items.length,3);
    assert.deepEqual(publicTicket(ticket),{number,blocks:[{label:'А',title:'Словосочетания',instruction,
      items:items.map(({prompt,request})=>({prompt,request}))}]});
    for (const item of items) {
      const [source,answer]=item.answer.split('; ');
      assert.match(source,/^(Согласование|Примыкание|Управление)$/u);
      assert.match(item.request,/^(согласование|примыкание|управление)$/u);
      assert.equal(item.sign,'2 балла');
      assert.ok(answer&&item.reason&&item.details.includes('Критерии независимы.'));
      prompts.add(item.prompt);
      answers.add(answer);
      const direction=source[0]+item.request[0].toUpperCase();
      directions[direction]=(directions[direction]??0)+1;
    }
  }
  assert.deepEqual([prompts.size,answers.size],[180,180]);
  assert.deepEqual(directions,{УС:60,СУ:42,УП:38,ПУ:38,ПС:1,СП:1});
});

test('ОГЭ № 9: снимок, контроль подмены, повторный импорт и файлы офлайн',async ()=>{
  assert.equal(bank.snapshotHash,'ca4785c3733b11b9c7eee9ce2b143916cb443f2d4aaf130090ec84437ee2e45e');
  const exported=await publicBankFile(bank);
  const supplied=process.env.ORALIS_OGE9_PUBLIC_FILE;
  const bytes=supplied?await readFile(supplied):Buffer.from(JSON.stringify(exported));
  if (supplied) assert.equal(sha256(bytes),'21cf24132fe72ef5099c2ac23646fbe73075b9c95fb1258a02e181517744bc1c');
  assert.deepEqual(JSON.parse(bytes),exported);
  const reread=await parsePublicBank(bytes.toString('utf8'));
  assert.deepEqual(reread,bank);
  assert.deepEqual(combineBanks([oge2,bank],[reread]),[oge2,bank]);
  exported.bank.tickets[0].blocks[0].items[0].request='управление';
  await assert.rejects(parsePublicBank(JSON.stringify(exported)),/контрольная сумма/);
  const runtime=await files();
  assert.deepEqual(runtime.filter((path)=>path.startsWith('data/')).sort(),
    ['data/catalog.json',...catalog.map(({path})=>path.slice(2))].sort());
  assert.ok(!runtime.some((path)=>/items\.(csv|json)|audit|verify\.mjs|_public\.json|preview\.html/i.test(path)));
});

test('ОГЭ № 9: выдача без повторов, совместная копия и раздельные ведомости ОГЭ № 2 и № 9',async ()=>{
  const used=[];
  for (let i=0;i<60;i++) used.push(pickTicket(bank,used,()=>0).ticket.id);
  assert.equal(new Set(used).size,60);
  assert.equal(pickTicket(bank,used,()=>0).ticket,undefined);
  const fixtures=JSON.parse(await readFile('tests/fixtures/demo_classes.json','utf8'));
  const group=fixtures.classes.find((c)=>c.name==='8А');
  const students=group.students.slice(0,6).map(({id,displayName})=>({id,fullName:displayName,displayName:'',active:true}));
  const roster={...group,students,archived:false,revision:0,updatedAt:0};
  const sessions=[oge2,bank].map((b)=>{
    let session=createSession(roster,b,{present:students.map(({id})=>id),title:b.title,date:'2026-12-13',
      topics:b.topics,settings:{delivery:'auto',reading:b.reading,answer:b.answer,planned:70,nameMode:'number'}},()=>0,0);
    for (const cmd of [{type:'begin'},{type:'replace',reason:'technical'},{type:'defer'},
      ...[5,3,4,2,5,4].map((grade)=>({type:'grade',grade}))]) {
      session=transition(session,cmd,b,{now:session.updatedAt+500,elapsed:100,rng:()=>0});
    }
    assert.equal(session.state,'completed');
    assert.equal(new Set(session.usedTicketIds).size,8);
    assert.equal(session.results.length,6);
    const sheets=tables(session,b);
    assert.equal(sheets.Сводка.find(([field])=>field==='Тема банка')[1],b.topics[0]);
    assert.ok(resultsCsv(session,b,sheets.Ведомость).includes(b.topics[0]));
    return session;
  });
  const payload={classes:[roster],sessions,banks:[oge2,bank]};
  const copy=await parseBackup(JSON.stringify(await backup(payload)),[oge2,bank]);
  assert.deepEqual(copy.sessions,JSON.parse(JSON.stringify(sessions)));
  assert.deepEqual(copy.banks,payload.banks);
  assert.deepEqual(copy.sessions.map((s)=>s.bankKey),[oge2.key,bank.key]);
});
