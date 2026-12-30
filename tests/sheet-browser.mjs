import assert from 'node:assert/strict';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const show=(p,q)=>until(()=>p.eval(q=>!!document.querySelector(q)?.getClientRects().length,q),q);
const click=(p,q)=>p.eval(q=>{const el=document.querySelector(q);el.focus({preventScroll:true});el.click();},q);
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try{return await readAll(db,['classes','sessions']);}finally{db.close();}
});
async function seed(p){
  return p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {loadBanks}=await import('./js/bank.js');
    const {createSession,transition}=await import('./js/session.js');
    const db=await openStorage();
    const bank=(await loadBanks()).find(b=>b.id==='ru-7-n-nn');
    const old=await getOne(db,'classes','class-0');
    const names=['Альфа Даниил','Бета Дарья','Бета Дарья','Вектор Артём','Гамма Анна','Дельта Михаил','Единица Алексей',
      'Звёздная-Синтетическая Александра','Индекс Пётр'];
    const students=Array.from({length:32},(_,i)=>({id:'r'+i,fullName:names[i]??'Пример Ученик '+i,
      displayName:'',number:i+1,active:true}));
    const roster=await saveClass(db,{...old,students},old.revision);
    const rng=()=>.999;
    let s=createSession(roster,bank,{topics:bank.topics,title:bank.topics[0],date:'2026-09-14',
      present:students.slice(0,31).map(st=>st.id),notToday:['r30'],settings:{reading:10,answer:60,nameMode:'number'}},
      rng,+new Date(2026,8,14,9));
    function step(type,time,fields={}){s=transition(s,{type,...fields},bank,{now:s.updatedAt+time,elapsed:time,rng});}
    step('begin',0);
    for(let i=0;i<29;i++){
      step('open',1000);
      if(i===0){step('replace',15000,{reason:'technical'});step('replace',13000,{reason:'interference'});}
      step('grade',36000+(i%6)*5000,{grade:[4,3,5,4,3,4,2][i%7]});
    }
    step('completed',1000);
    await saveSession(db,s,undefined,bank);
    db.close();localSet('history-density','compact');
    return s.id;
  });
}

export async function sheetBrowser(chrome,base,dir){
  const p=await chrome.tab(await chrome.context());
  const target='[data-result-row="r0"] ';
  const shot=name=>p.screenshot(join(dir,'76-'+name+'.png'));
  const bounds=()=>p.eval(()=>[...document.querySelectorAll('.results-table tr')].map(el=>{
    const {x,y,height,width}=el.getBoundingClientRect();return [x,y,width,height];
  }));
  try{
    await p.size(1366,768);await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    const id=await seed(p);
    const before=await state(p);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await p.goto(base+'history.html?id='+id);
    eq(await p.eval(()=>document.querySelectorAll('[data-result-row]').length),32);
    eq(await p.eval(()=>!!document.querySelector('.history-compact')),false);
    eq(await p.eval(()=>!!document.querySelector('[data-result-row="r31"] .result-actions')),false);
    eq(await p.eval(()=>document.querySelectorAll('.grade-bar').length),4);
    eq(await p.eval(()=>[...document.querySelectorAll('.grade-bar')].map(el=>Number(el.lastChild.textContent))),[4,13,8,4]);
    for(const w of [1366,1024,980,979,768,680,540,390,360,320]){
      await p.size(w,w<600?724:768,w<600);
      await p.eval(()=>document.querySelector('.sheet').scrollIntoView());
      eq(await p.eval(()=>[document.documentElement,...document.querySelectorAll('.sheet,.results-table,.sheet-person,.summary-groups,.work-summary,.sheet-tools')]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth])),[],String(w));
      eq(await p.eval(()=>[...document.querySelectorAll('.results-table tr[data-result-row]')].every(el=>{
        const badge=el.querySelector('.grade span');if(!badge)return true;
        const gap=el.querySelector('.student-name').getBoundingClientRect().left-badge.getBoundingClientRect().right;
        return gap>=0&&gap<=34;
      })),true,'близость оценки '+w);
      if([1366,680,360].includes(w))await shot('sheet-'+w);
      const geometry=await bounds();
      await click(p,target+'.result-actions summary');
      await show(p,target+'.result-actions[open] .result-actions-list');
      await until(()=>p.eval(()=>document.querySelector('.result-actions[open] .result-actions-list')?.style.top),'положение меню '+w);
      eq(await bounds(),geometry,'колонки стабильны при открытии '+w);
      eq(await p.eval(()=>{
        const r=document.querySelector('.result-actions[open] .result-actions-list').getBoundingClientRect();
        return r.left>=0&&r.top>=0&&r.right<=document.documentElement.clientWidth&&r.bottom<=innerHeight;
      }),true,'меню внутри экрана '+w);
      if([1366,360].includes(w))await shot('actions-'+w);
      await p.key('Escape');
      eq(await p.eval(()=>document.activeElement===document.querySelector('[data-result-row="r0"] summary')),true);
      eq(await p.eval(()=>document.querySelectorAll('.result-actions[open]').length),0);
      await click(p,target+'.result-attempts');await show(p,'dialog.attempt-dialog');
      eq(await p.eval(()=>document.querySelectorAll('.attempt-list li').length),3);
      eq(await p.eval(()=>document.querySelector('.attempt-dialog').scrollWidth<=document.querySelector('.attempt-dialog').clientWidth),true);
      eq(await p.eval(()=>[...document.querySelectorAll('.attempt-list li')].map(el=>el.lastElementChild.textContent.startsWith('Причина замены')?
        el.lastElementChild.textContent:null)),['Причина замены · Техника','Причина замены · Подсказка / вмешательство',null]);
      if([1366,360].includes(w))await shot('attempts-'+w);
      await p.click('Закрыть');
      await until(()=>p.eval(()=>!document.querySelector('dialog')),'закрытие попыток');
      eq(await bounds(),geometry,'колонки стабильны после попыток '+w);
    }
    console.log('PASS UI01–UI03: 32 строки, 10 ширин, отметка рядом с именем, меню в границах экрана, три попытки без сдвига таблицы');
    await p.size(1366,768);
    await p.eval(()=>document.querySelector('.work-summary').scrollIntoView());
    await click(p,'.work-extras summary');await p.eval(()=>window.scrollTo(0,document.documentElement.scrollHeight));
    await shot('summary-1366');
    assert.match(await p.eval(()=>document.querySelector('.work-extras').innerText),/Техника/);
    await p.size(360,800,true);
    await p.eval(()=>document.querySelector('.work-summary').scrollIntoView());
    await shot('summary-360');
    await p.size(1366,768);
    await p.eval(()=>document.querySelector('.sheet').scrollIntoView());
    await click(p,target+'.result-actions summary');
    await show(p,'.result-actions[open]');
    await p.key('ArrowDown');
    eq(await p.eval(()=>document.activeElement.textContent),'Исправить отметку');
    await p.key('ArrowDown');
    eq(await p.eval(()=>document.activeElement.textContent),'Аннулировать ответ');
    await p.eval(()=>document.querySelector('input[type=search]').focus());
    eq(await p.eval(()=>document.querySelectorAll('.result-actions[open]').length),0);
    await p.click('Для журнала');
    await show(p,'.journal-row');
    eq(await p.eval(()=>[document.querySelector('#journal-date').value,document.querySelector('#journal-class').value,
      document.querySelectorAll('.journal-row').length]),['2026-09-14','class-0',29]);
    await shot('journal-1366');
    await p.goto(base+'keys.html');
    for(const w of [1366,360,320]){
      await p.size(w,w<600?760:768,w<600);
      eq(await p.eval(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(w===360)await shot('keys-360');
    }
    await p.click('На главную');await show(p,'.home');
    eq(await state(p),before);
    await p.size(1366,768);
    await p.goto(base+'history.html?id='+id);
    const tail='[data-result-row="r27"] ';
    await p.eval(q=>{
      document.querySelector('.results-table').scrollIntoView({block:'end'});
      document.querySelector(q).scrollIntoView({block:'end'});
    },tail);
    const scroll=()=>p.eval(()=>document.querySelector('.results-table').scrollTop);
    const offset=await scroll();
    assert.ok(offset>0);
    await click(p,tail+'.result-actions summary');
    await until(()=>p.eval(()=>document.querySelector('.result-actions[open] .result-actions-list')?.style.top),'меню в последней строке');
    eq(await p.eval(()=>{const m=document.querySelector('.result-actions[open]');return m.lastElementChild.getBoundingClientRect().bottom<=m.firstElementChild.getBoundingClientRect().top;}),true);
    eq(await p.eval(()=>[...document.querySelectorAll('.result-actions-list button')].filter(b=>b.getClientRects().length&&b.textContent==='Исправить отметку').map(b=>b.closest('tr').dataset.resultRow)),['r27']);
    await p.click('Исправить отметку');
    assert.match(await p.eval(()=>document.querySelector('dialog').innerText),/Пример Ученик 27/);
    await p.value('dialog select','5');
    await p.value('dialog input','Проверка позиции');await p.click('Подтвердить изменение');
    await until(()=>p.eval(()=>!!document.querySelector('.notice.success, dialog [role=alert]')),'завершение исправления');
    eq(await p.eval(q=>[document.querySelector(q+'.grade').textContent,document.querySelector('dialog [role=alert]')?.innerText??''],tail),['5','']);
    eq(await scroll(),offset);
    eq(await p.eval(q=>document.activeElement===document.querySelector(q+'.result-actions summary'),tail),true);
    eq(await p.eval(()=>[...document.querySelectorAll('.grade-bar')].map(el=>Number(el.lastChild.textContent))),[5,13,8,3]);
    eq(p.issues,[]);
    console.log('PASS UI08: меню открыто вверх, исправление внизу таблицы, позиция и фокус сохранены, распределение пересчитано');
    console.log('PASS UI04–UI06: распределение 4/13/8/4, клавиатура, переход в журнал 7А за 14.09, возврат из ключей офлайн, исходные данные идентичны');
  }finally{await p.close();}
}
