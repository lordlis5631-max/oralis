import {combineBanks,normalizeNumber,parsePublicBank,publicTicket} from './bank.js';
import {h,btn,row,card,field,input,select,logo,muted,notice} from './ui.js';
import {localGet,localSet,saveBank} from './storage.js';
import {appVersion} from './offline.js';

function promptText({prompt,request}) {
  return request?prompt+' — '+request:prompt;
}

export function ticketBody(ticket) {
  return h('article',{class:'ticket-body','aria-label':'Условия билета'},publicTicket(ticket).blocks.map((block)=>
    h('section',{class:'ticket-block'},h('span',{class:'letter','aria-hidden':'true'},block.label),
      h('div',{},h('h2',{},block.title),h('p',{class:'instruction'},block.instruction),
        block.items.length===1 ? h('p',{class:'task-text'},promptText(block.items[0])) :
          h('ol',{class:'task-text'},block.items.map(({prompt,request})=>
            h('li',{},h('strong',{},prompt),request && ' — '+request)))))));
}

export function keyBody(ticket,bank,mode='brief') {
  const detailed=mode==='detail';
  return h('article',{class:'key-card card','data-key-mode':mode},
    h('div',{class:'key-heading'},h('h2',{class:'ticket-number'},'Билет '+ticket.number),h('span',{class:'pill'},'v'+bank.version)),
    ticket.blocks.map((block)=>h('section',{class:'key-block'},h('h3',{},block.label+'. '+block.title),block.items.map((item,index)=>{
      const alternatives=item.alternatives.filter((answer)=>answer!==item.answer);
      return h('div',{class:'key-item'},
        detailed&&h('p',{class:'muted key-prompt'},promptText(item)),
        h('p',{},block.items.length>1 ? (index+1)+'. ' : '',h('strong',{},item.answer),
          !item.answer.startsWith(item.sign)&&h('span',{class:'key-sign'},' · '+item.sign),
          item.reason&&' — '+item.reason),
        detailed&&item.details&&![item.answer,item.reason].includes(item.details)&&h('p',{class:'key-detail'},item.details),
        detailed&&alternatives.length>0&&h('p',{class:'key-detail'},'Варианты ответа · '+alternatives.join('; ')));
    }))),
    h('details',{class:'rubric'},h('summary',{},'Памятка оценивания 2–5'),
      Object.entries(bank.grading).map(([grade,text])=>h('p',{},h('strong',{},grade+' — '),text))));
}

export function lookup(banks,mobile,offline,db) {
  let bank=banks.find((b)=>b.key===localGet('key-bank')) ?? banks[0];
  let mode=!mobile||localGet('keys-mode')==='detail'?'detail':'brief';
  let importing=false;
  const output=h('div',{class:'stack','aria-live':'polite'});
  const meta=h('p',{class:'muted'});
  const number=input('',{inputmode:'numeric',id:'ticket-lookup',autocomplete:'off',placeholder:'Например, 047'});
  const filter=select([['','Все темы'],...[...new Set(banks.flatMap((b)=>b.topics))].map((t)=>[t,t])],'',render);
  const versions=select([],bank?.key,selectBank);
  const clear=btn('Очистить',()=>{number.value='';render();number.focus();});
  const prev=btn('Назад',()=>move(-1));
  const next=btn('Далее',()=>move(1));
  const modeButtons=[['brief','Кратко'],['detail','Подробно']].map(([value,label])=>
    btn(label,()=>{mode=value;localSet('keys-mode',mode);render();},'',{'data-mode':value,'aria-pressed':String(value===mode)}));
  const importNotice=h('div',{'aria-live':'polite'});
  const file=input('',{type:'file',accept:'.json,application/json',onchange:importBank});
  function refreshVersions() {
    versions.replaceChildren(...banks.map((b)=>h('option',{value:b.key,selected:b.key===bank?.key},
      b.topics.join(', ')+(b.grade?' · '+b.grade+' класс':'')+' · v'+b.version)));
  }
  function selectBank(key) {
    bank=banks.find((b)=>b.key===key);
    localSet('key-bank',key);
    render();
  }
  function availableTickets() {
    return bank?.tickets.filter((t)=>mobile||!filter.value||t.topic===filter.value)??[];
  }
  function move(delta) {
    const available=availableTickets();
    const index=available.findIndex((t)=>t.number===normalizeNumber(number.value));
    const ticket=available[index+delta];
    if (ticket) {number.value=ticket.number;render();}
  }
  async function importBank() {
    const selected=file.files[0];
    if (!selected||importing) return;
    importing=true;
    file.disabled=true;
    importNotice.replaceChildren();
    try {
      if (selected.size>20*1024*1024) throw new Error('Файл банка больше 20 МБ.');
      const imported=await parsePublicBank(await selected.text());
      const combined=combineBanks(banks,[imported]);
      if (db) await saveBank(db,imported);
      banks=combined;
      selectBank(imported.key);
      refreshVersions();
      importNotice.replaceChildren(notice(db?'Версия банка доступна на этом устройстве.':'Версия банка доступна до закрытия страницы.','success'));
    } catch (e) {importNotice.replaceChildren(notice(e.message,'danger'));}
    finally {importing=false;file.value='';file.disabled=false;}
  }
  function render() {
    output.replaceChildren();
    for (const button of modeButtons) button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
    const available=availableTickets();
    const index=available.findIndex((t)=>t.number===normalizeNumber(number.value));
    prev.disabled=index<1;
    next.disabled=index===available.length-1||!available.length;
    clear.disabled=!number.value;
    number.setAttribute('aria-invalid',String(!!number.value&&index<0));
    if (!bank) {
      output.append(notice('Нет доступных банков. Проверьте подключение или откройте файл банка.','danger'));
      return;
    }
    meta.textContent=bank.subject+' · '+bank.tickets.length+' билетов · v'+bank.version;
    if (index>=0) {
      if (!mobile) {
        const keys=h('details',{class:'card'},h('summary',{},'Показать ключ'),keyBody(available[index],bank,'detail'));
        output.append(ticketBody(available[index]),keys);
      } else output.append(keyBody(available[index],bank,mode));
    } else if (number.value) output.append(notice('Номер не найден. Введите номер билета из выбранного банка.','danger'));
    else if (!mobile) output.append(card(h('h2',{},'Билеты'),h('div',{class:'catalog-numbers'},available.map((t)=>
      btn(t.number,()=>{number.value=t.number;render();number.focus();},'quiet')))));
    else output.append(card(h('h2',{},'Поиск по номеру'),muted('Введите номер с экрана проверочной и сверьте версию банка.')));
  }
  number.addEventListener('input',render);
  refreshVersions();
  render();
  return [mobile&&h('header',{class:'key-top'},logo(),offline),
    h('div',{class:mobile?'key-main stack':'stack'},
      mobile?h('div',{class:'row between'},h('h1',{},'Ключи к билетам'),
        h('small',{class:'muted','data-app-version':appVersion},'Oralis '+appVersion)):h('h1',{},'Банк билетов'),
      h('section',{class:mobile?'card key-search':'card'},field('Тема и версия банка',versions),!mobile&&meta,
        !mobile&&muted('Редакция для учителя. Равноценность билетов проверяется во время школьной апробации.'),
        !mobile&&field('Тема',filter),
        mobile?h('div',{class:'key-input-row'},field('Номер билета',number),clear):field('Номер билета',number),
        mobile?h('div',{class:'key-toolbar'},row(prev,next),h('div',{class:'row key-modes',role:'group','aria-label':'Режим ключей'},modeButtons)):row(prev,next,clear)),
      output,
      mobile&&h('details',{class:'key-import'},h('summary',{},'Открыть файл банка'),
        muted('Если нужной версии нет в списке, скачайте публичный банк из ведомости на ноутбуке и откройте его здесь.'),
        field('Публичный файл банка Oralis',file),importNotice))];
}
