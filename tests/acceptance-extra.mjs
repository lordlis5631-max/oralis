import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {browser,until} from './chromium.mjs';

const contains=(page,word)=>until(()=>page.eval((word)=>document.body.innerText.includes(word),word),word);
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();const result=await readAll(db);db.close();return result;
});

async function backups(chrome,source,sourceContext,base,temp) {
  const prior=await read(source);
  const target=await chrome.context();
  const clean=await chrome.tab(target);
  const out=join(temp,'backup');
  await mkdir(out,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:out,browserContextId:sourceContext});
  await source.goto(base+'backup.html');
  await source.click('Скачать резервную копию JSON');
  await until(async ()=>(await readdir(out)).includes('oralis-backup.json'),'выгрузка копии');
  await clean.goto(base+'backup.html');
  await clean.upload('input[type=file]',join(out,'oralis-backup.json'));
  await contains(clean,'Предпросмотр копии');
  await clean.value('select','restore');
  await clean.click('Применить копию');
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:out,browserContextId:target});
  const disabled=()=>clean.eval(()=>[...document.querySelectorAll('dialog[open] button')].find((b)=>b.textContent==='Подтвердить импорт').disabled);
  assert.equal(await disabled(),true);
  await clean.click('Скачать текущую копию');
  await until(async ()=>(await readdir(out)).includes('oralis-before-restore.json'),'копия перед восстановлением');
  assert.equal(await disabled(),true);
  await clean.eval(async ()=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage();
    const roster=await getOne(db,'classes','class-0');
    await saveClass(db,{...roster,name:'7А (вторая вкладка)'},roster.revision);
    db.close();
  });
  await clean.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await clean.click('Подтвердить импорт');
  await contains(clean,'Данные изменились после скачивания копии');
  assert.equal((await read(clean)).classes.find((c)=>c.id==='class-0').name,'7А (вторая вкладка)');
  await clean.click('Применить копию');
  await clean.click('Скачать текущую копию');
  await contains(clean,'Проверьте, что браузер сохранил файл');
  await clean.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await clean.click('Подтвердить импорт');
  await contains(clean,'Импорт завершён');
  assert.deepEqual(await read(clean),prior);
  const bad=join(temp,'corrupt.json');
  await writeFile(bad,'{"format":"oralis-backup","version":819}');
  await clean.upload('input[type=file]',bad);
  await contains(clean,'неподдерживаемая версия');
  assert.deepEqual(await read(clean),prior);
  const sessionFile=join(temp,'on','oralis-session.json');
  const single=await chrome.tab(await chrome.context());
  await single.goto(base+'backup.html');
  await single.upload('input[type=file]',sessionFile);
  await contains(single,'Предпросмотр копии');
  await single.click('Применить копию');
  await single.click('Подтвердить импорт');
  await contains(single,'Импорт завершён');
  assert.deepEqual((await read(single)).sessions,prior.sessions);
  await single.close();

  const s=prior.sessions[0];
  const baseline=s.results.filter((r)=>r.supersededAt===null);
  const chosen=baseline.find((r)=>r.grade===2);
  const name=s.classSnapshot.students.find((p)=>p.id===chosen.studentId).fullName;
  await clean.goto(base+'history.html?id='+s.id);
  await clean.value('input[type=search]',name);
  await clean.eval((studentId)=>{
    const row=[...document.querySelectorAll('tbody tr')].find((r)=>r.dataset.resultRow===studentId);
    if (!row||row.querySelector('.grade').textContent!=='2') throw new Error('Целевая строка с отметкой 2 не найдена');
    const menu=row.querySelector('.result-actions');
    menu.open=true;
    [...menu.querySelectorAll('button')].find((b)=>b.textContent==='Исправить отметку').click();
  },chosen.studentId);
  await contains(clean,'Текущая отметка 2');
  await clean.value('dialog[open] select','4');
  await clean.value('dialog[open] input','Сверка с ответом');
  await clean.click('Подтвердить изменение');
  await until(async ()=>(await read(clean)).sessions[0].events.some((e)=>e.reason==='Сверка с ответом'),'сохранение исправления');
  await clean.eval(id=>[...document.querySelectorAll('tbody tr')].find(r=>r.dataset.resultRow===id).querySelector('.result-attempts').click(),chosen.studentId);
  await contains(clean,'Сверка с ответом');
  await clean.click('Закрыть');
  const corrected=(await read(clean)).sessions[0];
  assert.ok(corrected.events.some((e)=>e.prior===2&&e.value===4&&e.studentId===chosen.studentId));
  assert.equal(corrected.results.filter((r)=>r.supersededAt===null).length,baseline.length);
  const roster=prior.classes.find((c)=>c.id===s.classId);
  await clean.goto(base+'classes.html');
  await clean.click('Переименовать класс');
  await clean.value('dialog[open] input','7А (сверка)');
  await clean.click('Сохранить');
  await contains(clean,'7А (сверка)');
  await clean.eval(async (id)=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage(),r=await getOne(db,'classes',id);
    r.students[0].fullName='Имя после переименования';
    await saveClass(db,r,r.revision);db.close();
  },roster.id);
  assert.deepEqual((await read(clean)).sessions[0].classSnapshot,s.classSnapshot);
  await clean.close();
  console.log('PASS B03 D09 E10 E11 G06: резервная копия целиком, JSON сеанса, повреждённая копия, исправление 2 → 4, снимок класса');
}

async function workerUpgrade(page,base) {
  const config=await page.eval(async ()=>{
    localStorage.setItem('test-other-app','keep');
    const foreign=await caches.open('test-other-app-cache');
    await foreign.put(location.origin+'/unrelated-resource',new Response('keep'));
    await new Promise((ok,fail)=>{
      const req=indexedDB.open('test-other-app-db',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('data').put('keep','value');
      req.onerror=fail;
      req.onsuccess=()=>{req.result.close();ok();};
    });
    const registration=await navigator.serviceWorker.getRegistration();
    window.originalOralisWorker=navigator.serviceWorker.controller;
    return {scope:registration.scope,keys:await caches.keys()};
  });
  assert.equal(config.scope,base);
  const before=await read(page);
  const path=resolve('dist/sw.js');
  const original=await readFile(path,'utf8');
  try {
    await writeFile(path,original.replace(/const RELEASE = "[^"]+"/,'const RELEASE = "acceptance-update"'));
    await page.eval(async ()=>{await (await navigator.serviceWorker.getRegistration()).update();});
    await until(()=>page.eval(async ()=>!!(await navigator.serviceWorker.getRegistration()).waiting),'новый worker в ожидании');
    assert.ok(await page.eval(()=>window.originalOralisWorker===navigator.serviceWorker.controller));
    assert.deepEqual(await read(page),before);
  } finally {await writeFile(path,original);}
  const foreign=await page.eval(async ()=>{
    const c=await caches.open('test-other-app-cache');
    const cache=await (await c.match(location.origin+'/unrelated-resource')).text();
    const db=await new Promise((ok,fail)=>{
      const req=indexedDB.open('test-other-app-db',1);req.onsuccess=()=>ok(req.result);req.onerror=fail;
    });
    const dbValue=await new Promise((ok,fail)=>{
      const req=db.transaction('data').objectStore('data').get('value');req.onsuccess=()=>ok(req.result);req.onerror=fail;
    });
    db.close();
    const outside=await navigator.serviceWorker.getRegistration(location.origin+'/unrelated-resource');
    return [localStorage.getItem('test-other-app'),cache,dbValue,outside?.scope??null];
  });
  assert.deepEqual(foreign,['keep','keep','keep',null]);
  console.log('PASS A02 E09 E12: новый SW ожидает, контроллер и данные не изменились, чужой scope, IDB, Cache Storage и ключ сохранены');
}

async function emptyAndUnsupported(chrome,base) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const offline={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
  await page.call('Network.emulateNetworkConditions',offline);
  const failure=await page.goto(base,false);
  assert.ok(failure.errorText);
  await page.call('Network.emulateNetworkConditions',{...offline,offline:false});
  await page.call('Page.addScriptToEvaluateOnNewDocument',{source:"ServiceWorkerContainer.prototype.register=()=>Promise.reject(new Error('blocked for acceptance'));"});
  await page.goto(base);
  await contains(page,'Офлайн недоступен');
  assert.ok(await page.eval(()=>!navigator.serviceWorker.controller));
  await page.close();
  console.log('PASS E08: первый офлайн-вход отклонён браузером, штатная страница предупреждает при блокировке SW');
}

async function timer(chrome,base,temp) {
  const page=await chrome.tab(await chrome.context());
  await page.goto(base+'classes.html');
  await page.eval(async ()=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage(),r=await getOne(db,'classes','class-0');
    r.students=[{id:'one',fullName:'Пробный Ученик',displayName:'',active:true}];
    await saveClass(db,r,r.revision);db.close();
  });
  await page.goto(base+'assessment.html');
  await page.value('input[type=number][min="0"]','0');
  await page.value('input[type=number][max="300"]','10');
  await page.click('Сразу открыть билет');
  await page.click('Начать проверочную');
  await contains(page,'Вызвать первого ученика');
  await page.click('Вызвать первого ученика');
  await contains(page,'00:10');
  const width=await page.eval(()=>document.querySelector('.timer').getBoundingClientRect().width);
  await page.call('Page.setWebLifecycleState',{state:'frozen'});
  await wait(1800);
  await page.call('Page.setWebLifecycleState',{state:'active'});
  await until(()=>page.eval(()=>document.querySelector('.timer').textContent!=='00:10'),'отсчёт после заморозки');
  await page.click('Управление');
  await page.click('Приостановить');
  await contains(page,'Проверочная приостановлена');
  await page.click('Продолжить ответ');
  await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Время истекло'),'истечение короткого регламента',13000);
  assert.equal(await page.eval(()=>document.querySelector('.timer').textContent),'00:00');
  assert.equal(await page.eval(()=>document.querySelector('.timer').getBoundingClientRect().width),width);
  assert.equal((await read(page)).sessions[0].results.length,0);
  await page.key('4','Digit4');
  await contains(page,'Проверочная завершена');
  assert.equal((await read(page)).sessions[0].results[0].grade,4);
  await page.close();
  console.log('PASS D01 D02 D03 D04 V06: 10 с, замороженная вкладка, мышь, стабильная ширина, истечение без отметки');
}

export async function projectorNamesOnResume(chrome,base,screenshots) {
  const page=await chrome.tab(await chrome.context());
  try {
    await page.size(1366,768);
    await page.goto(base+'classes.html');
    await page.eval(async ()=>{
      const {openStorage,getOne,saveClass}=await import('./js/storage.js');
      const db=await openStorage();
      try {
        const roster=await getOne(db,'classes','class-0');
        await saveClass(db,{...roster,students:[{id:'resume-pupil',fullName:'Фикстуров Алексей Петрович',
          displayName:'Алексей',active:true}]},roster.revision);
      } finally {db.close();}
    });
    const checkName=async (name)=>until(()=>page.eval((name)=>
      document.querySelector('.projector-name')?.textContent==='Отвечает: '+name,name),'имя на проекторе: '+name);
    for (const [mode,name] of [['short','Алексей'],['number','Ученик № 1'],['full','Фикстуров Алексей Петрович']]) {
      await page.goto(base+'assessment.html');
      const select='label.field:has(option[value="full"]) select';
      assert.equal(await page.eval((selector)=>document.querySelector(selector).value,select),'number');
      await page.value(select,mode);
      await page.click('Сразу открыть билет');
      await page.click('Начать проверочную');
      await contains(page,'Вызвать первого ученика');
      await page.click('Вызвать первого ученика');
      await checkName(name);
      const id=await page.eval(()=>new URLSearchParams(location.search).get('id'));
      const stored=async ()=>(await read(page)).sessions.find((session)=>session.id===id);
      const before=await stored();
      assert.equal(before.settings.nameMode,mode);
      await page.key(' ','Space');
      await contains(page,'Проверочная приостановлена');
      assert.equal(await page.eval(()=>document.querySelector('.projector-name')?.textContent),undefined);
      await page.key(' ','Space');
      await checkName(name);
      if (mode!=='full') {
        await wait(450);
        await page.key('5','Digit5');
        await contains(page,'Проверочная завершена');
        continue;
      }

      await page.goto(base+'assessment.html?id='+id);
      await contains(page,'Восстановление проверочной');
      await page.click('Продолжить ответ');
      await checkName(name);
      await page.key('Escape');
      await contains(page,'Отключите или погасите проектор');
      await page.click('Открыть меню учителя');
      await page.click('Сохранить и закончить урок');
      await contains(page,'Проверочная сохранена');
      const pending=await stored();
      assert.equal(pending.settings.nameMode,'full');
      const count=(await read(page)).sessions.length;
      await page.goto(base+'assessment.html');
      await contains(page,'Незавершённые проверочные');
      await contains(page,'На проекторе — Полное ФИ');
      const classSelect='select:has(option[value="class-0"])';
      await page.value(classSelect,'class-1');
      assert.equal(await page.eval(()=>document.body.innerText.includes('Незавершённые проверочные')),false);
      await page.value(classSelect,'class-0');
      await contains(page,'На проекторе — Полное ФИ');
      assert.equal(await page.eval((selector)=>document.querySelector(selector).value,select),'number');
      if (screenshots) await page.screenshot(join(screenshots,'32-resume-saved-name-mode.png'));
      await page.click('Продолжить проверочную');
      await contains(page,'Восстановление проверочной');
      await page.click('Продолжить ответ');
      await checkName(name);
      const after=await stored();
      assert.equal(after.state,'active');
      assert.equal(after.settings.nameMode,'full');
      assert.equal(after.currentAttemptId,before.currentAttemptId);
      assert.deepEqual(after.usedTicketIds,before.usedTicketIds);
      assert.equal((await read(page)).sessions.length,count);
    }
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS D03 E01: режим имени сохраняется при паузе, восстановлении и продолжении незавершённой проверочной из настройки');
}

async function catalogsAndZoom(chrome,base) {
  const page=await chrome.tab(await chrome.context());
  await page.goto(base+'classes.html');
  const data=await page.eval(async ()=>{
    const {openStorage,getOne,saveClass,saveSession}=await import('./js/storage.js');
    const {adaptBank,loadBanks}=await import('./js/bank.js');
    const {createSession}=await import('./js/session.js');
    const db=await openStorage(),r=await getOne(db,'classes','class-0');
    r.students=Array.from({length:35},(_,i)=>({id:'s'+i,fullName:'Синтетический Ученик '+(i+1),displayName:'',active:true}));
    await saveClass(db,r,r.revision);
    const [{snapshotHash,snapshotVersion,...main}]=await loadBanks();
    const hash='b'.repeat(64),version='2.1.0',id='testing-two-blocks';
    const alt={...adaptBank({id,version,subject:main.subject,grade:7,topics:['Тестовая тема'],format:'blocks-v1'},{
      ...main,reading:0,answer:15,tickets:main.tickets.slice(0,4).map((t)=>({...t,blocks:[
        {...t.blocks[0],items:[{...t.blocks[0].items[0],request:'Назовите исходный глагол отдельно.'}]},t.blocks[1]
      ]}))
    }),hash,key:id+'@'+version+'#'+hash};
    const s=createSession(r,alt,{present:['s0','s1','s2'],topics:alt.topics,date:'2026-12-07',title:'Тестовый банк',
      settings:{delivery:'auto',reading:0,answer:15,nameMode:'short',planned:15}},()=>0);
    s.state='unfinished';
    await saveSession(db,s,undefined,alt);db.close();
    return {bank:alt.key,id:s.id};
  });
  await page.goto(base+'assessment.html');
  await contains(page,'35 из 35');
  for(const [w,h,zoom] of [[1366,768,1.25],[1024,768,2]]) {
    await page.call('Emulation.setDeviceMetricsOverride',{width:Math.floor(w/zoom),height:Math.floor(h/zoom),
      deviceScaleFactor:zoom,mobile:false});
    assert.ok(await page.eval(()=>document.documentElement.scrollWidth<=innerWidth),'масштаб '+zoom);
    await page.key('Tab','Tab');
    assert.ok(await page.eval(()=>document.activeElement?.matches(':focus-visible')));
    assert.ok(await page.eval(()=>document.querySelector('button.primary').getClientRects().length));
  }
  async function reserve(count) {
    await page.eval(async (count)=>{
      const {loadBanks}=await import('./js/bank.js');
      const {openStorage,getOne}=await import('./js/storage.js');
      const {setupPage}=await import('./js/setup-ui.js');
      const db=await openStorage();
      const r=await getOne(db,'classes','class-0');
      r.students=r.students.slice(0,30);
      const [bank]=await loadBanks();
      document.querySelector('#app').replaceChildren(...setupPage(db,{classes:[r],sessions:[]},
        [{...bank,tickets:bank.tickets.slice(0,count)}]));
      db.close();
    },count);
  }
  await reserve(29);
  await contains(page,'Уникальных билетов меньше');
  await reserve(30);
  await contains(page,'Резерв после первой выдачи каждому: 0');
  await page.click('Сразу открыть билет');
  await page.click('Начать проверочную');
  await contains(page,'Малый резерв билетов');
  await page.click('Отмена');
  await page.goto(base+'assessment.html?id='+data.id);
  await page.click('Продолжить текущий отрезок');
  await contains(page,'v2.1.0');
  assert.equal(await page.eval(()=>document.querySelectorAll('.ticket-block').length),2);
  assert.ok(await page.eval(()=>document.querySelector('.ticket-block .task-text').textContent.includes('Назовите исходный глагол отдельно.')));
  await wait(450);
  await page.key('5','Digit5');
  await until(async ()=>(await read(page)).sessions[0].results.length===1,'результат совместимого банка');
  assert.equal((await read(page)).sessions[0].bankVersion,'2.1.0');
  await page.click('Управление');
  await page.click('Меню учителя');
  await contains(page,'При дублировании экрана');
  await page.click('Открыть меню учителя');
  await page.value('select','technical');
  await page.click('Заменить билет');
  await until(async ()=>(await read(page)).sessions[0].events.some((e)=>e.type==='replace'&&e.reason==='technical'),'замена мышью с причиной');
  await page.goto(base+'keys.html');
  await page.value('select',data.bank);
  await page.value('#ticket-lookup','001');
  await contains(page,'Билет 001');
  assert.equal(await page.eval(()=>document.querySelectorAll('.key-block').length),2);
  assert.ok(await page.eval(()=>[...document.querySelectorAll('select option')].some((option)=>option.textContent.includes('v2.0.0'))));
  assert.ok(await page.eval(()=>document.querySelector('.key-heading').innerText.includes('v2.1.0')));
  await page.close();
  console.log('PASS A07 A09 AUD-04 B06 D11 F08 V03 V09: request одиночного задания, 29/30 билетов, замена мышью, 35 учеников и viewport при 125–200 %');
}

async function allRosters(chrome,base,screenshots) {
  const page=await chrome.tab(await chrome.context());
  await page.size(1366,768);
  await page.goto(base+'classes.html');
  for(const [name,prefix,count] of [['7А','7a',30],['7Г','7g',32],['8А','8a',28],['8Б','8b',29],['8Г','8g',31]]) {
    await page.click(name+' · 0');
    await page.click('Импорт списка');
    await page.upload('dialog[open] input[type=file]','tests/fixtures/'+prefix+'_roster.csv');
    await contains(page,'Предпросмотр · '+count);
    if(await page.eval(()=>!!document.querySelector('dialog[open] .import-preview input[type=checkbox]'))) {
      await page.eval(()=>document.querySelector('dialog[open] .import-preview input[type=checkbox]').click());
    }
    await page.click('Сохранить список');
    await contains(page,name+' · '+count);
  }
  await page.click('7А · 30');
  await page.screenshot(join(screenshots,'15-classes.png'));
  const data=await read(page);
  assert.equal(data.classes.flatMap((c)=>c.students).length,150);
  assert.equal(new Set(data.classes.flatMap((c)=>c.students.map((s)=>s.id))).size,150);
  await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'кэш отдельного профиля');
  const files=await page.eval(async ()=>{
    const scope=(await navigator.serviceWorker.getRegistration()).scope;
    const cache=(await caches.keys()).find((name)=>name.startsWith('oralis-static:'+scope));
    const contents=await (await caches.open(cache)).keys();
    return contents.map((r)=>r.url);
  });
  assert.ok(files.every((url)=>!url.includes('/tests/')&&!url.includes('/reference/')));
  await page.close();
  console.log('PASS B11: пять классов и 150 синтетических учеников в отдельном профиле, фикстуры вне SW-кэша');
}

async function accessibility(chrome,base) {
  const page=await chrome.tab(await chrome.context());
  await page.goto(base+'classes.html');
  const contrast=await page.eval(()=>{
    const css=getComputedStyle(document.documentElement);
    const luma=(token)=>{
      const value=token.startsWith('#')?token:css.getPropertyValue(token).trim();
      const long=value.length===4?value.replace(/[a-f0-9]/gi,(x)=>x+x):value;
      const channels=long.slice(1).match(/../g).map((hex)=>{
        const v=parseInt(hex,16)/255;
        return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
      });
      return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
    };
    return [['--text','--surface',4.5],['--text-secondary','--bg',4.5],
      ['#fff','--accent',4.5],['--success','--success-soft',4.5],
      ['--warning','--warning-soft',4.5],['--danger','--danger-soft',4.5],
      ['--focus','--surface',3],['--control-border','--surface',3]].map(([left,right,min])=>{
        const a=luma(left),b=luma(right);
        const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        return {left,right,ratio:Math.round(ratio*100)/100,min};
      });
  });
  assert.ok(contrast.every(({ratio,min})=>ratio>=min));
  await page.key('Tab','Tab');
  assert.ok(await page.eval(()=>document.activeElement?.matches(':focus-visible')));
  await page.click('Создать класс');
  for(let i=0;i<5;i++) {
    await page.key('Tab','Tab');
    assert.ok(await page.eval(()=>!document.activeElement || document.activeElement===document.body ||
      !!document.activeElement.closest('dialog[open]')));
  }
  await page.eval(()=>document.querySelector('dialog[open] input').focus());
  await page.key('Escape','Escape');
  await until(()=>page.eval(()=>!document.querySelector('dialog[open]')&&
    document.activeElement?.textContent==='Создать класс'),'закрытие по Esc и возврат фокуса');
  await page.close();
  console.log('PASS V02 V09: контраст '+JSON.stringify(contrast)+'; видимый фокус, Tab, Esc');
}

async function persistentRestart(base,temp) {
  const profile=join(temp,'persistent-profile');
  let chrome=await browser(profile);
  try {
    let page=await chrome.tab();
    await page.goto(base+'classes.html');
    await page.eval(async ()=>{
      const {openStorage,getOne,saveClass}=await import('./js/storage.js');
      const db=await openStorage(),r=await getOne(db,'classes','class-0');
      r.students=Array.from({length:3},(_,i)=>({id:'reopen-'+i,fullName:'Синтетический Ученик '+(i+1),displayName:'',active:true}));
      await saveClass(db,r,r.revision);db.close();
    });
    await page.goto(base+'assessment.html');
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await contains(page,'Вызвать первого ученика');
    await page.click('Вызвать первого ученика');
    await contains(page,'Билет ');
    await wait(450);
    await page.key('4','Digit4');
    const before=await until(async ()=>{
      const s=(await read(page)).sessions[0];
      return s.results.length===1?s:null;
    },'первая оценка перед перезапуском');
    const url=await page.eval(()=>location.href);
    await chrome.stop();
    chrome=null;
    await wait(400);
    chrome=await browser(profile);
    page=await chrome.tab();
    await page.goto(url);
    await contains(page,'Восстановление проверочной');
    const after=(await read(page)).sessions[0];
    assert.deepEqual(after.results,before.results);
    assert.deepEqual(after.queue,before.queue);
    assert.deepEqual(after.usedTicketIds,before.usedTicketIds);
    assert.equal(after.currentAttemptId,before.currentAttemptId);
    assert.ok(after.attempts.at(-1).clock.spent<1000);
  } finally {await chrome?.stop();}
  console.log('PASS E01 E02: отдельный процесс Chromium закрыт и открыт заново с тем же профилем, сеанс восстановлен');
}

export async function extra(chrome,base,temp,online,context,screenshots) {
  await backups(chrome,online.page,context,base,temp);
  await emptyAndUnsupported(chrome,base);
  await catalogsAndZoom(chrome,base);
  await accessibility(chrome,base);
  await allRosters(chrome,base,screenshots);
  await timer(chrome,base,temp);
  await projectorNamesOnResume(chrome,base,screenshots);
  await persistentRestart(base,temp);
}
export {workerUpgrade};

