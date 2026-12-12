import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {combineBanks,matchingBanks,parsePublicBank,publicBankFile,publicTicket} from '../js/bank.js';
import {pickTicket} from '../js/session.js';
import {files} from '../tools/runtime-files.mjs';
import {bankFixture,catalog,sha256} from './literature-fixtures.mjs';

const {meta,raw,bank}=await bankFixture('ru-7-n-nn');
const instruction='Укажите Н или НН на месте пропуска. Кратко обоснуйте написание.';
const grading={2:'0–2,5 балла',3:'3–3,5 балла',4:'4–4,5 балла',5:'5–6 баллов'};

test('Н/НН: неизменные билеты, безопасная проекция, шкала, веса и регламент',()=>{
  assert.deepEqual(meta,{id:'ru-7-n-nn',version:'1.0.0',format:'blocks-v1',subject:'Русский язык',grade:7,
    topics:['Н и НН в прилагательных и причастиях'],count:60,path:'./data/Oralis_N_NN_7_v1_blocks.json'});
  assert.equal(bank.hash,'5b3fe70c5bffaaa961ae8723bfc6eb722ef7c7ea825389f62aa7cd0eb45d7178');
  assert.deepEqual(bank.tickets,raw.tickets);
  assert.deepEqual([bank.reading,bank.answer,bank.tickets.length],[10,60,60]);
  assert.deepEqual(bank.grading,grading);
  const prompts=new Set();
  const counts={Н:0,НН:0};
  for (const [index,ticket] of bank.tickets.entries()) {
    const number=String(index+1).padStart(3,'0');
    assert.deepEqual([ticket.id,ticket.number,ticket.topic,ticket.blocks.length],['NN7-'+number,number,meta.topics[0],1]);
    const {label,title,items}=ticket.blocks[0];
    assert.equal(items.length,5);
    assert.deepEqual(publicTicket(ticket),{number,blocks:[{label,title,instruction,
      items:items.map(({prompt})=>({prompt,request:undefined}))}]});
    assert.notEqual(items[0].details,items[1].details);
    for (const [i,item] of items.entries()) {
      assert.equal(item.request,undefined);
      assert.equal(item.prompt.match(/\(н\/нн\)/g)?.length,1);
      const key=/^(НН?) — (.+)$/u.exec(item.answer);
      assert.ok(key,item.answer);
      assert.ok(item.prompt.replace('(н/нн)',key[1].toLowerCase()).toLowerCase().includes(key[2]));
      assert.ok(item.reason&&item.details);
      assert.equal(item.sign,i===0?'2 балла':'1 балл');
      assert.ok(item.details.startsWith(item.sign+' — '));
      if(i>0) assert.equal(item.details,items[1].details);
      prompts.add(item.prompt.toLowerCase());
      counts[key[1]]++;
    }
  }
  assert.equal(prompts.size,300);
  assert.deepEqual(counts,{Н:165,НН:135});
});

test('Н/НН: импорт снимка, отказ при подмене и состав автономной сборки',async ()=>{
  assert.equal(bank.snapshotHash,'bea1c7cd1b40837fc2551acb1b1429774980c63e96bf8d83740a81f5524deaf6');
  const exported=await publicBankFile(bank);
  const supplied=process.env.ORALIS_NN_PUBLIC_FILE;
  const bytes=supplied?await readFile(supplied):Buffer.from(JSON.stringify(exported));
  if (supplied) assert.equal(sha256(bytes),'7ef63d28be8499ef069da00e52ef61853d205ff2e1f7fb4fb5e44541e5266d46');
  assert.deepEqual(JSON.parse(bytes),exported);
  const reread=await parsePublicBank(bytes.toString('utf8'));
  assert.deepEqual(reread,bank);
  assert.deepEqual(combineBanks([bank],[reread]),[bank]);
  exported.bank.tickets[0].blocks[0].items[0].details+='.';
  await assert.rejects(parsePublicBank(JSON.stringify(exported)),/контрольная сумма/);
  const runtime=await files();
  assert.deepEqual(runtime.filter((path)=>path.startsWith('data/')).sort(),
    ['data/catalog.json',...catalog.map(({path})=>path.slice(2))].sort());
  assert.ok(!runtime.some((path)=>/items\.(csv|json)|audit|verify\.mjs|_public\.json|preview\.html/i.test(path)));
});

test('Н/НН: отдельная тема и 60 уникальных выдач без повтора при исчерпании',async ()=>{
  const others=await Promise.all(catalog.filter(({id})=>id!==meta.id).map(async ({id})=>(await bankFixture(id)).bank));
  for (const old of others) assert.deepEqual(matchingBanks([old,bank],[...bank.topics,...old.topics]),[]);
  assert.deepEqual(matchingBanks([...others,bank],bank.topics),[bank]);
  const issued=[];
  for (let i=0;i<60;i++) issued.push(pickTicket(bank,issued,()=>0).ticket.id);
  assert.deepEqual(new Set(issued),new Set(bank.tickets.map(({id})=>id)));
  assert.equal(pickTicket(bank,issued,()=>0).ticket,undefined);
});
