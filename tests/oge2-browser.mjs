import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parsePublicBank,publicBankFile} from '../js/bank.js';
import {bankFixture,catalog,oge2Baseline} from './literature-fixtures.mjs';
import {until} from './chromium.mjs';

const id='ru-8-oge-2';
const version='[data-bank-control="version"]';
const number='#ticket-lookup';
const off={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const text=(page,fragment)=>until(()=>page.eval((fragment)=>document.body.innerText.includes(fragment),fragment),fragment);
const open=(page,selector)=>page.eval((selector)=>{document.querySelector(selector).open=true;},selector);
const selection=(page)=>page.eval((selector)=>document.querySelector(selector)?.value,version);
const shot=(page,directory,name,full=false)=>page.screenshot(join(directory,name+'.png'),full);
const state=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});

async function mobile(chrome,base,temp,screenshots,bank,legacy) {
  const phone=await chrome.tab(await chrome.context());
  const publicFile=process.env.ORALIS_OGE2_PUBLIC_FILE??join(temp,'oge2-public.json');
  if (!process.env.ORALIS_OGE2_PUBLIC_FILE) await writeFile(publicFile,JSON.stringify(await publicBankFile(bank)));
  assert.deepEqual(await parsePublicBank(await readFile(publicFile,'utf8')),bank);
  const legacyFile=join(temp,'oge2-legacy-public.json');
  await writeFile(legacyFile,JSON.stringify(await publicBankFile(legacy)));
  try {
    await phone.size(390,844,true);
    await phone.goto(base+'keys.html');
    const catalogue=await phone.eval(async ()=>(await import('./js/bank.js')).loadBanks());
    assert.deepEqual(catalogue.map(({id})=>id),catalog.map(({id})=>id));
    assert.equal(catalogue.filter((entry)=>entry.id===id).length,1);
    assert.deepEqual(catalogue.find((entry)=>entry.id===id),bank);
    await open(phone,'.bank-disclosure');
    await phone.value(version,bank.key);
    await phone.value(number,'001');
    await text(phone,'Билет 001');
    await phone.click('Далее');
    await text(phone,'Билет 002');
    await phone.click('Назад');
    await text(phone,'Билет 001');
    await phone.value(number,'060');
    await text(phone,'Билет 060');
    assert.ok(await phone.eval(()=>[...document.querySelectorAll('.key-toolbar button')].find((item)=>item.textContent==='Далее').disabled));

    await phone.value(version,catalogue[0].key);
    assert.equal(await selection(phone),catalogue[0].key);
    await text(phone,'Причастие');
    assert.ok(await phone.eval(()=>document.activeElement.id==='ticket-lookup'&&!document.activeElement.value&&!document.querySelector('.key-card')));
    await phone.value(number,'060');
    assert.ok(await phone.eval(()=>document.querySelector('.key-card .key-block')&&!document.querySelector('.oge2-key-card')));
    await phone.eval(()=>[...document.querySelectorAll('input[name="bank-subject"]')].find((item)=>item.value==='Литература').click());
    assert.ok(await phone.eval(()=>!document.querySelector('#ticket-lookup').value&&!document.querySelector('.key-card')));
    await phone.value(number,'060');
    await text(phone,'Номер не найден');
    await phone.value(number,'001');
    assert.ok(await phone.eval(()=>document.querySelector('.key-card .literature-key')&&!document.querySelector('.oge2-key-card')));

    await open(phone,'.key-import');
    await phone.upload('.key-import input[type=file]',legacyFile);
    await text(phone,'Версия банка доступна на этом устройстве');
    assert.equal(await selection(phone),legacy.key);
    await phone.value(number,'049');
    await text(phone,'не решился задать');
    for (let i=0;i<2;i++) {
      await phone.upload('.key-import input[type=file]',publicFile);
      await text(phone,'Версия банка доступна на этом устройстве');
      assert.deepEqual((await state(phone)).banks,[legacy,bank]);
      assert.equal(await selection(phone),bank.key);
      await text(phone,'не был бы готов отвечать');
    }
    await phone.goto(base+'keys.html');
    assert.equal(await selection(phone),bank.key);
    await open(phone,'.bank-disclosure');
    const options=await phone.eval((id)=>[...document.querySelectorAll('[data-bank-control="version"] option')]
      .filter((option)=>option.value.startsWith(id+'@')).map((option)=>[option.value,option.textContent.split(' · ').at(-1)]),id);
    assert.deepEqual(options,[[bank.key,'v1.1.0'],[legacy.key,'v1.0.0']]);
    await phone.value(version,legacy.key);
    await phone.value(number,'049');
    await text(phone,'не решился задать');
    await phone.value(version,bank.key);
    await text(phone,'не был бы готов отвечать');
    await phone.eval(()=>{document.querySelector('.bank-disclosure').open=false;});
    await phone.value(number,'060');
    await text(phone,'синтаксически неделимое словосочетание');
    for (const [width,height] of [[320,640],[375,667],[390,844],[430,932]]) {
      await phone.size(width,height,true);
      const failures=await phone.eval(async (id)=>{
        const {loadBanks}=await import('./js/bank.js');
        const bank=(await loadBanks()).find((entry)=>entry.id===id);
        const input=document.querySelector('#ticket-lookup');
        const failures=[];
        window.scrollTo(0,0);
        for (const mode of ['brief','detail']) {
          document.querySelector('[data-mode="'+mode+'"]').click();
          for (const ticket of bank.tickets) {
            input.value=ticket.number;
            input.dispatchEvent(new Event('input',{bubbles:true}));
            const key=document.querySelector('.oge2-key-card');
            const cards=[...key.querySelectorAll('.oge2-key-item')];
            const scale=key.querySelector('.oge2-key-rubric');
            const grades=[...scale.children].map((cell)=>[...cell.children].map((el)=>el.textContent));
            const matches=cards.length===3&&cards.every((card,index)=>{
              const item=ticket.blocks[0].items[index];
              const lines=[...card.querySelectorAll('.oge2-key-line')].map((line)=>{
                const label=line.querySelector('.oge2-key-label').textContent;
                const value=line.querySelector('strong').textContent;
                const type=line.querySelector('.oge2-key-type').textContent;
                return {label,value,type};
              });
              return lines.length===2&&lines[0].label==='Подлежащее'&&lines[1].label==='Сказуемое'&&
                lines.map(({value,type})=>value+' — '+type).join('; ')+'.'===item.answer&&
                card.querySelector('.oge2-key-note')?.textContent===item.reason&&
                (mode==='detail'?card.querySelector('.key-prompt')?.textContent===item.prompt&&
                  item.alternatives.every((alternative)=>card.textContent.includes(alternative)):
                  !card.querySelector('.key-prompt,.key-detail')&&!card.textContent.includes(item.prompt));
            });
            const clipped=[...key.querySelectorAll('.oge2-key-line,.oge2-key-type,.oge2-key-rubric')]
              .some((el)=>el.getBoundingClientRect().right>innerWidth||el.scrollWidth>el.clientWidth+1);
            if (!matches||key.dataset.keyMode!==mode||key.querySelectorAll('.rubric').length!==1||
              JSON.stringify(grades)!==JSON.stringify(['5','4','3','2'].map((grade)=>[grade,bank.grading[grade]]))||
              scale.getBoundingClientRect().bottom>innerHeight||clipped||document.documentElement.scrollWidth>innerWidth) {
              failures.push({number:ticket.number,mode,matches,clipped,scale:scale.getBoundingClientRect().bottom,viewport:innerHeight});
            }
          }
        }
        return failures;
      },id);
      assert.deepEqual(failures,[],`ОГЭ № 2 при ${width}×${height}`);
      await phone.click(width===320||width===390?'Кратко':'Подробно');
      await phone.value(number,{320:'049',375:'013',390:'031',430:'004'}[width]);
      await shot(phone,screenshots,'52-oge2-keys-'+width,true);
    }

    const fallback=await phone.eval(async (bank)=>{
      const {keyBody}=await import('./js/tickets-ui.js');
      const ticket=bank.tickets[0],item=ticket.blocks[0].items[0];
      item.answer='Ключ произвольного формата';
      const key=keyBody(ticket,bank,'detail');
      const fallback=key.querySelector('.oge2-key-item .key-item');
      return {structured:key.querySelectorAll('.oge2-key-line').length,
        retains:[item.prompt,item.answer,item.sign,item.reason,item.details,...item.alternatives].every((part)=>fallback?.textContent.includes(part))};
    },bank);
    assert.deepEqual(fallback,{structured:4,retains:true});

    await until(()=>phone.eval(()=>!!navigator.serviceWorker.controller),'активация кэша');
    await phone.call('Network.emulateNetworkConditions',off);
    await phone.goto(base+'keys.html');
    await text(phone,'Офлайн · готово');
    assert.equal(await selection(phone),bank.key);
    await phone.value(number,'060');
    await text(phone,'синтаксически неделимое словосочетание');
    await open(phone,'.bank-disclosure');
    await phone.value(version,legacy.key);
    await phone.value(number,'049');
    await text(phone,'не решился задать');
    assert.deepEqual(phone.issues,[]);
  } finally {await phone.close();}
  console.log('PASS ОГЭ № 2: 480 проверок ключей 1.1.0 (60 × 2 × 4), импорт обеих версий, выбор после перезагрузки, офлайн и прежние шаблоны');
}

async function assessment(chrome,base,screenshots,bank,legacy) {
  const page=await chrome.tab(await chrome.context());
  try {
    await page.size(1024,768);
    await page.goto(base+'classes.html');
    const classId=await page.eval(async (legacy)=>{
      const {openStorage,readAll,saveClass,saveBank}=await import('./js/storage.js');
      const db=await openStorage();
      try {
        await saveBank(db,legacy);
        const data=await readAll(db,['classes']);
        const roster=data.classes.find(({name})=>name.startsWith('8'));
        const students=['Первый','Второй'].map((name,index)=>({id:'oge2-fixture-'+index,
          fullName:'Фикстуров '+name,displayName:'',active:true}));
        return (await saveClass(db,{...roster,students},roster.revision)).id;
      } finally {db.close();}
    },legacy);
    await page.goto(base+'assessment.html');
    await page.value('select:has(option[value="'+classId+'"])',classId);
    await page.eval(()=>{
      const topic=(prefix)=>[...document.querySelectorAll('input[data-bank-control^="topic-"]')]
        .find((el)=>el.closest('label').textContent.startsWith(prefix));
      topic('Причастие').click();
      topic('ОГЭ № 2').click();
    });
    assert.equal(await selection(page),bank.key);
    assert.deepEqual(await page.eval((selector)=>[...document.querySelector(selector).options].map(({value})=>value),version),[bank.key]);
    await text(page,'Регламент — 10 + 60 с · 70 с на билет');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('.metric')]
      .some((metric)=>metric.querySelector('span')?.textContent==='Билеты'&&metric.querySelector('strong')?.textContent==='60')));
    await shot(page,screenshots,'53-oge2-setup');
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await text(page,'Вызвать первого ученика');
    const url=await page.eval(()=>location.href);
    const sessionId=new URL(url).searchParams.get('id');
    const current=async ()=>(await state(page)).sessions.find((session)=>session.id===sessionId);
    const visualTicket=()=>page.eval(()=>document.querySelector('.projector .ticket-number')?.textContent);
    await page.click('Вызвать первого ученика');
    await text(page,'Ознакомление');
    const issued=await current();
    const ticket=bank.tickets.find(({id})=>id===issued.attempts[0].ticketId);
    assert.equal(issued.bankKey,bank.key);
    assert.deepEqual([issued.attempts[0].clock.reading,issued.attempts[0].clock.answer],[10000,60000]);
    const firstTicketLabel='Билет '+ticket.number+' · v'+bank.version;
    assert.equal(await visualTicket(),firstTicketLabel);
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('.ticket-body li')].map((el)=>el.textContent)),
      ticket.blocks[0].items.map((item)=>item.prompt));
    assert.ok(await page.eval(()=>!document.querySelector('.key-card,[data-points],td.grade,[aria-label^="Поставить"]')&&
      document.querySelector('.ticket-body').getBoundingClientRect().bottom<=innerHeight));
    for (const item of ticket.blocks[0].items) {
      const hints=[item.answer,item.reason].filter(Boolean);
      assert.ok(await page.eval((hints)=>hints.every((hint)=>!document.body.innerText.includes(hint)),hints));
    }
    await shot(page,screenshots,'54-oge2-projector');
    await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Ответ'&&
      document.querySelector('.timer')?.textContent==='01:00'),'переход 10 → 60 секунд',13000);
    assert.equal((await current()).results.length,0);
    await page.key('5','Digit5');
    const second=await until(async ()=>{
      const session=await current();
      return session.results.length===1&&session.currentAttemptId!==issued.currentAttemptId&&session;
    },'второй ученик после отметки');
    const otherTicket=await until(async ()=>{
      const shown=await visualTicket();
      return shown&&shown!==firstTicketLabel&&shown;
    },'другой билет');
    await page.key(' ','Space');
    await text(page,'Проверочная приостановлена');
    await page.goto(url);
    await text(page,'Восстановление проверочной');
    await page.click('Продолжить ответ');
    await until(async ()=>await visualTicket()===otherTicket,'сохранённый билет');
    assert.equal((await current()).currentAttemptId,second.currentAttemptId);
    await wait(435);
    await page.key('4','Digit4');
    await text(page,'Проверочная завершена');
    const finished=await current();
    assert.equal(finished.bankKey,bank.key);
    assert.deepEqual(finished.results.map(({grade})=>grade),[5,4]);
    assert.equal(new Set(finished.usedTicketIds).size,2);
    await page.goto(base+'history.html?id='+sessionId);
    await text(page,'v'+bank.version);
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('td.grade')].map((cell)=>cell.textContent).sort()),['4','5']);
    assert.deepEqual((await state(page)).banks,[legacy,bank]);
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS ОГЭ № 2: отдельный банк, проектор без ответов и отметок, фазы 10 → 60, две уникальные выдачи, оценки и возобновление после перезагрузки');
}

export async function oge2Browser(chrome,base,temp,screenshots) {
  const {bank}=await bankFixture(id);
  const {bank:legacy}=await bankFixture(id,oge2Baseline);
  await mobile(chrome,base,temp,screenshots,bank,legacy);
  await assessment(chrome,base,screenshots,bank,legacy);
}
