import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {combineBanks,parsePublicBank,publicBankFile,publicTicket} from '../js/bank.js';
import {pickTicket} from '../js/session.js';
import {files} from '../tools/runtime-files.mjs';
import {bankFixture,catalog,oge2Baseline} from './literature-fixtures.mjs';

const id='ru-8-oge-2';
const {meta,raw,bank}=await bankFixture(id);
const {bank:legacy}=await bankFixture(id,oge2Baseline);

test('ОГЭ № 2: исходный банк, номера, условия, распределение и шкала',()=>{
  assert.deepEqual(meta,{id,version:'1.1.0',format:'blocks-v1',subject:'Русский язык',grade:8,
    topics:['ОГЭ № 2. Грамматические основы'],count:60,path:'./data/Oralis_OGE2_8_v1_1_blocks.json'});
  assert.equal(catalog.filter((entry)=>entry.id===id).length,1);
  assert.equal(new Set(catalog.map(({id,version})=>id+'@'+version)).size,catalog.length);
  assert.equal(new Set(catalog.map(({path})=>path)).size,catalog.length);
  assert.equal(bank.hash,'040d66fa4bb4249e2ea74b04c3cba4bb293343093b5ff993e871eca3d64b46ee');
  assert.deepEqual(bank.tickets,raw.tickets);
  assert.deepEqual([bank.reading,bank.answer,bank.tickets.length],[10,60,60]);
  assert.deepEqual(bank.grading,{2:'0–5 баллов',3:'6–7 баллов',4:'8–9 баллов',5:'10–12 баллов'});
  const sentences=new Set(),positions=[0,0,0],predicates={ПГС:0,СГС:0,СИС:0};
  const replaced={ПГС:0,СГС:0,СИС:0};
  let longTickets=0,unchanged=0,conditional=0;
  for (const [index,ticket] of bank.tickets.entries()) {
    const number=String(index+1).padStart(3,'0');
    assert.deepEqual([ticket.id,ticket.number,ticket.topic],['OGE2-8-'+number,number,meta.topics[0]]);
    assert.equal(ticket.blocks.length,1);
    const [block]=ticket.blocks;
    const old=legacy.tickets[index];
    assert.deepEqual([ticket.id,ticket.number,ticket.topic],[old.id,old.number,old.topic]);
    assert.equal(block.items.length,3);
    assert.equal(block.instruction,'Найдите грамматические основы. Укажите, чем выражены подлежащие, и определите виды сказуемых.');
    const publicItems=publicTicket(ticket).blocks[0].items;
    let longCount=0,changed=0,totalWords=0;
    for (const [position,item] of block.items.entries()) {
      assert.deepEqual(publicItems[position],{prompt:item.prompt,request:undefined});
      assert.equal(item.sign,'4 балла');
      assert.ok(item.details&&item.alternatives.length);
      const predicate=/ (ПГС|СГС|СИС)\.$/.exec(item.answer);
      assert.ok(predicate,item.answer);
      predicates[predicate[1]]++;
      sentences.add(item.prompt);
      const before=old.blocks[0].items[position];
      const words=item.prompt.trim().split(/\s+/u).length;
      totalWords+=words;
      assert.ok(words<=20);
      assert.equal(words>=12,before.prompt.trim().split(/\s+/u).length>=12);
      if (words>=12) {positions[position]++;longCount++;}
      if (item.prompt!==before.prompt) {
        changed++;
        replaced[predicate[1]]++;
        assert.ok(before.answer.endsWith(' — '+predicate[1]+'.'));
      } else {
        unchanged++;
        assert.deepEqual(item,before);
      }
      if (item.answer.split('; ')[1].split(' ').includes('бы')) {
        conditional++;
        assert.equal(predicate[1],'СГС');
        assert.match(item.reason,/«бы» обязательно/iu);
      }
    }
    assert.ok(longCount<=1);
    assert.ok(changed<=1);
    assert.ok(totalWords>=16&&totalWords<=28);
    longTickets+=longCount;
  }
  assert.equal(sentences.size,180);
  assert.equal(longTickets,48);
  assert.equal(unchanged,144);
  assert.equal(conditional,10);
  assert.deepEqual(replaced,{ПГС:12,СГС:12,СИС:12});
  assert.deepEqual(positions,[16,15,17]);
  assert.deepEqual(predicates,{ПГС:60,СГС:60,СИС:60});
});

test('ОГЭ № 2: новая версия выдаёт все 60 билетов без повторов',()=>{
  const issued=[];
  for (let i=0;i<bank.tickets.length;i++) issued.push(pickTicket(bank,issued,()=>0).ticket.id);
  assert.deepEqual(new Set(issued),new Set(bank.tickets.map((ticket)=>ticket.id)));
  assert.equal(pickTicket(bank,issued,()=>0).ticket,undefined);
});

test('ОГЭ № 2: публичный снимок, импорт и включение в автономную сборку',async ()=>{
  assert.equal(bank.snapshotVersion,1);
  assert.equal(bank.snapshotHash,'4f35114859363213e8a71e13661a560237da5fc812c2de04033312d43d1acd65');
  assert.equal(legacy.hash,'e1e77cfe31bc5668a264b1c9a53908b398d7ac273b4ee8afc0e0437b72bb247e');
  assert.equal(legacy.snapshotHash,'b8b2e92bf24901165d5c36b03deba634c65be5375555013bab031b5463023931');
  assert.notEqual(legacy.key,bank.key);
  const source=await publicBankFile(bank);
  const reread=await parsePublicBank(JSON.stringify(source));
  assert.deepEqual(reread,bank);
  assert.deepEqual(combineBanks([bank],[legacy,reread]),[bank,legacy]);
  if (process.env.ORALIS_OGE2_PUBLIC_FILE) {
    const supplied=await readFile(process.env.ORALIS_OGE2_PUBLIC_FILE,'utf8');
    assert.deepEqual(await parsePublicBank(supplied),bank);
    assert.deepEqual(JSON.parse(supplied),source);
  }
  source.bank.tickets[0].blocks[0].items[0].reason+='!';
  await assert.rejects(parsePublicBank(JSON.stringify(source)),/контрольная сумма/);
  assert.equal((await files()).filter((path)=>path===meta.path.slice(2)).length,1);
  assert.ok(!(await files()).includes(oge2Baseline.path.slice(2)));
});
