import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {publicBankFile} from '../js/bank.js';
import {backup,parseBackup} from '../js/results.js';
import {until} from './chromium.mjs';
import {bankFixture} from './literature-fixtures.mjs';

const version='[data-bank-control="version"]';
const topic='[data-bank-control="topic"]';
const lookup='#ticket-lookup';
const visible=(page,text)=>until(()=>page.eval((text)=>document.body.innerText.includes(text),text),text);
async function shot(page,dir,name,full=false) {
  await page.eval(async ()=>{
    await new Promise((resolve)=>requestAnimationFrame(resolve));
    await Promise.allSettled(document.getAnimations().map((animation)=>animation.finished));
  });
  await page.screenshot(join(dir,'55-oge9-'+name+'.png'),full);
}
const state=(page)=>page.eval(async ()=>{
  const {readAll,openStorage}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});
async function disconnect(page) {
  await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'подготовка кэша');
  await page.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
}

async function keys(chrome,base,temp,dir,bank) {
  const phone=await chrome.tab(await chrome.context());
  const file=process.env.ORALIS_OGE9_PUBLIC_FILE??join(temp,'oge9-public.json');
  if (!process.env.ORALIS_OGE9_PUBLIC_FILE) await writeFile(file,JSON.stringify(await publicBankFile(bank)));
  try {
    await phone.size(390,844,true);
    await phone.goto(base+'keys.html');
    await phone.eval(()=>{document.querySelector('.bank-disclosure').open=true;});
    await phone.value(topic,bank.topics[0]);
    await phone.value(lookup,'1');
    await visible(phone,'Билет 001');
    await phone.click('Далее');
    await visible(phone,'Билет 002');
    await phone.click('Назад');
    await visible(phone,'Билет 001');
    await phone.value(lookup,'061');
    await visible(phone,'Номер не найден');
    assert.equal(await phone.eval(()=>!!document.querySelector('.key-card')),false);

    await phone.value(topic,'ОГЭ № 2. Грамматические основы');
    await phone.value(lookup,'049');
    await visible(phone,'не был бы готов отвечать');
    await phone.eval(()=>{document.querySelector('.key-import').open=true;});
    await phone.upload('.key-import input[type=file]',file);
    await visible(phone,'Версия банка доступна на этом устройстве');
    assert.equal(await phone.eval(()=>document.querySelector('#ticket-lookup').value),'');
    await phone.value(lookup,'049');
    await visible(phone,bank.tickets[48].blocks[0].items[0].answer);
    assert.deepEqual((await state(phone)).banks,[bank]);
    await phone.goto(base+'keys.html');
    assert.equal(await phone.eval((s)=>document.querySelector(s).value,version),bank.key);

    const sizes=[[320,640],[360,640],[390,844],[430,932]];
    for (const [width,height] of sizes) {
      await phone.size(width,height,true);
      if (width===390) {
        await disconnect(phone);
        await phone.goto(base+'keys.html');
        await visible(phone,'Офлайн · готово');
        assert.equal(await phone.eval((s)=>document.querySelector(s).value,version),bank.key);
      }
      const failures=await phone.eval((bank)=>{
        const input=document.querySelector('#ticket-lookup'),failures=[];
        for (const mode of ['brief','detail']) {
          const detailed=mode==='detail';
          document.querySelector('[data-mode="'+mode+'"]').click();
          for (const ticket of bank.tickets) {
            input.value=ticket.number;
            input.dispatchEvent(new Event('input',{bubbles:true}));
            const key=document.querySelector('.key-card');
            const rows=[...key.querySelectorAll('.key-item')];
            const items=ticket.blocks[0].items;
            const matches=rows.length===3&&items.every((item,i)=>{
              const row=rows[i];
              return row.querySelector('strong')?.textContent===item.answer&&row.textContent.includes(item.reason)&&
                row.querySelector('.key-sign')?.textContent.includes(item.sign)&&
                (detailed?row.querySelector('.key-prompt')?.textContent===item.prompt+' — '+item.request&&
                  item.alternatives.every((alt)=>row.textContent.includes(alt)):!row.querySelector('.key-prompt,.key-detail'));
            });
            const rubric=[...key.querySelectorAll('.rubric p')].map((p)=>p.textContent);
            const grades=Object.entries(bank.grading).map(([grade,label])=>grade+' — '+label);
            const clipped=[...key.querySelectorAll('.key-item,p')].some((el)=>el.scrollWidth>el.clientWidth+1);
            if (!matches||key.dataset.keyMode!==mode||key.querySelector('.ticket-number').textContent!=='Билет '+ticket.number||
              key.querySelector('.pill').textContent!=='v'+bank.version||key.querySelector('.oge2-key-item')||
              key.textContent.split(items[0].details).length!==(detailed?2:1)||rubric.join()!==grades.join()||
              clipped||document.documentElement.scrollWidth>innerWidth) failures.push({number:ticket.number,mode,matches,clipped});
          }
        }
        return failures;
      },bank);
      assert.deepEqual(failures,[],'Мобильные ключи при '+width+' px');
      await phone.click(width===360||width===430?'Подробно':'Кратко');
      await phone.value(lookup,width===390?'018':'008');
      await phone.eval(()=>{document.activeElement.blur();window.scrollTo(0,0);});
      await shot(phone,dir,'keys-'+width,true);
    }
    assert.ok(await phone.eval(async (bank)=>{
      const {keyBody}=await import('./js/tickets-ui.js');
      const ticket=bank.tickets[0],items=ticket.blocks[0].items;
      items[1].details='Индивидуальный критерий';
      const rows=keyBody(ticket,bank,'detail').querySelectorAll('.key-item');
      return items.every((item,index)=>rows[index].querySelector('.key-detail')?.textContent===item.details);
    },bank));
    assert.deepEqual(phone.issues,[]);
  } finally {await phone.close();}
  console.log('PASS ОГЭ № 9: импорт, выбор после перезагрузки, 480 отображений ключей, 320/360 онлайн и 390/430 офлайн, критерии и варианты');
}

async function projectorLayout(chrome,base,dir,bank) {
  const page=await chrome.tab(await chrome.context());
  try {
    await page.goto(base+'bank.html');
    await page.value(topic,bank.topics[0]);
    await page.value(lookup,'001');
    await visible(page,bank.tickets[0].blocks[0].items[0].prompt);
    assert.ok(await page.eval((answer)=>{
      const key=document.querySelector('.key-card');
      if (key.closest('details').open||key.checkVisibility()||document.body.innerText.includes(answer)) return false;
      key.closest('details').querySelector('summary').click();
      return key.checkVisibility()&&document.body.innerText.includes(answer);
    },bank.tickets[0].blocks[0].items[0].answer));
    const sizes=[[1024,768],[1024,660],[1366,768],[1366,660],[1280,720],[819,614]];
    for (const [width,height] of sizes) {
      await page.size(width,height);
      const longest=await page.eval(async (bank)=>{
        const {createSession,transition}=await import('./js/session.js');
        const {projector}=await import('./js/projector.js');
        const roster={id:'demo',name:'8А',students:[{id:'s',fullName:'Тестовый Ученик',active:true}]};
        const draft=createSession(roster,bank,{title:bank.title,topics:bank.topics,present:['s'],date:'2026-12-13',
          settings:{delivery:'auto',reading:10,answer:60,planned:70,nameMode:'number'}});
        const show=(index)=>{
          const session=transition(draft,{type:'begin'},bank,{rng:()=>(index+.5)/bank.tickets.length});
          const view=projector(session,bank,{});
          document.querySelector('#app').replaceChildren(view.node);
          view.measure();
          return view.node;
        };
        let max=0,longest=0;
        for (const [index,ticket] of bank.tickets.entries()) {
          const node=show(index),body=node.querySelector('.ticket-body'),block=ticket.blocks[0];
          const expected=block.items.map(({prompt,request})=>prompt+' — '+request);
          const shown=[...body.querySelectorAll('ol.task-text li')].map((li)=>li.textContent);
          const hidden=[ticket.family,...ticket.lexemes,...block.items.flatMap((i)=>[i.answer,i.details,i.reason,i.sign,...i.alternatives])];
          if (node.querySelector('.ticket-number').textContent!=='Билет '+ticket.number+' · v'+bank.version||
            body.textContent!==block.label+block.title+block.instruction+expected.join('')||
            shown.length!==3||shown.some((s,i)=>s!==expected[i])||hidden.some((s)=>node.textContent.includes(s))||
            node.querySelector('.key-card,.key-item,td.grade,[data-points]')||document.documentElement.scrollWidth>innerWidth||
            parseFloat(getComputedStyle(body.querySelector('.task-text')).fontSize)<18||
            body.getBoundingClientRect().bottom>innerHeight) throw new Error('Билет '+ticket.number+' при '+innerWidth);
          if (expected.join('').length>max) {max=expected.join('').length;longest=index;}
        }
        show(longest);
        return bank.tickets[longest].number;
      },bank);
      if (height===768) await shot(page,dir,'projector-'+width+'-'+longest);
    }
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS ОГЭ № 9: 360 отображений на проекторе, только три условия с целевой связью, без обрезания и ключей');
}

async function assessment(chrome,base,dir,bank) {
  const page=await chrome.tab(await chrome.context());
  const names=(await readFile('tests/fixtures/8a_paste.txt','utf8')).trim().split(/\r?\n/).slice(0,6);
  try {
    await page.size(1366,768);
    await page.goto(base+'classes.html');
    const classId=await page.eval(async (names)=>{
      const {openStorage,readAll,saveClass}=await import('./js/storage.js');
      const db=await openStorage();
      try {
        const roster=(await readAll(db,['classes'])).classes.find((c)=>c.name==='8А');
        const students=names.map((fullName,i)=>({id:'fixture-'+i,fullName,displayName:'',active:true}));
        return (await saveClass(db,{...roster,students},roster.revision)).id;
      } finally {db.close();}
    },names);
    await disconnect(page);
    await page.goto(base+'assessment.html');
    await page.value('select:has(option[value="'+classId+'"])',classId);
    const toggle=(prefix)=>page.eval((prefix)=>[...document.querySelectorAll('input[data-bank-control^="topic-"]')]
      .find((el)=>el.closest('label').textContent.startsWith(prefix)).click(),prefix);
    await toggle('Причастие');
    await toggle('ОГЭ № 2');
    await toggle('ОГЭ № 9');
    await visible(page,'Нет готового банка');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('button')].find((b)=>b.textContent==='Начать проверочную').disabled));
    await toggle('ОГЭ № 2');
    await visible(page,'Регламент — 10 + 60 с · 70 с на билет');
    await visible(page,'6 из 6');
    assert.equal(await page.eval((s)=>document.querySelector(s).value,version),bank.key);
    assert.ok(await page.eval(()=>[...document.querySelectorAll('button')].some((b)=>b.textContent==='Начать проверочную'&&!b.disabled)));
    await shot(page,dir,'setup',true);
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await visible(page,'Вызвать первого ученика');
    const url=await page.eval(()=>location.href);
    const current=async ()=>(await state(page)).sessions[0];
    const label=()=>page.eval(()=>document.querySelector('.projector .ticket-number')?.textContent);
    await page.click('Вызвать первого ученика');
    await visible(page,'Ознакомление');
    const first=await current();
    assert.equal(first.bankKey,bank.key);
    assert.deepEqual([first.attempts[0].clock.reading,first.attempts[0].clock.answer],[10000,60000]);
    await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Ответ'&&
      document.querySelector('.timer')?.textContent==='01:00'),'переход с 10 на 60 секунд',13000);
    assert.equal((await current()).results.length,0);
    const before=await label();
    await page.key('r','KeyR');
    await until(async ()=>{const text=await label();return text&&text!==before;},'замена');
    assert.equal((await current()).currentStudentId,first.currentStudentId);
    const marks=[5,4,3,2,5,4];
    for (const [i,grade] of marks.entries()) {
      assert.equal(await page.eval(()=>document.querySelectorAll('dialog[open],.review-body,[data-review],.student-skills').length),0);
      const shown=await label();
      if (i===1) {
        await page.key(' ','Space');
        await visible(page,'Проверочная приостановлена');
        await page.goto(url);
        await visible(page,'Восстановление проверочной');
        await page.click('Продолжить ответ');
        await until(async ()=>await label()===shown,'продолжение прежнего билета');
        assert.equal((await current()).results[0].grade,marks[0]);
      }
      await wait(460);
      await page.key(String(grade),'Digit'+grade);
      if (i+1<marks.length) await until(async ()=>{const text=await label();return text&&text!==shown;},'смена отвечающего');
    }
    await visible(page,'Проверочная завершена');
    const snapshot=await state(page),[finished]=snapshot.sessions;
    assert.equal(finished.attempts.some(a=>'oge9' in a),false);
    assert.deepEqual(finished.results.map(({grade})=>grade),marks);
    assert.equal(new Set(finished.usedTicketIds).size,7);
    assert.deepEqual(snapshot.banks,[bank]);
    const restored=await parseBackup(JSON.stringify(await backup(snapshot)),[bank]);
    assert.deepEqual(restored.sessions,[finished]);
    await page.goto(base+'history.html?id='+finished.id);
    await visible(page,bank.topics[0]);
    await visible(page,'v'+bank.version);
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('td.grade')].map((td)=>Number(td.textContent)).sort()),marks.toSorted());
    await shot(page,dir,'history',true);
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS ОГЭ № 9: офлайн, 6 учеников, 10 → 60 с, замена, пауза, перезагрузка, 7 билетов, 6 отметок, копия и ведомость');
}

export async function oge9Browser(chrome,base,temp,screenshots) {
  const {bank}=await bankFixture('ru-8-oge-9');
  await keys(chrome,base,temp,screenshots,bank);
  await projectorLayout(chrome,base,screenshots,bank);
  await assessment(chrome,base,screenshots,bank);
}
