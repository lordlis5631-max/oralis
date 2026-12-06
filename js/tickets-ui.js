import {normalizeNumber,publicTicket} from './bank.js';
import {h,btn,row,card,field,input,select,logo,muted,notice} from './ui.js';
import {localGet,localSet} from './storage.js';

export function ticketBody(ticket) {
  return h('article',{class:'ticket-body','aria-label':'Условия билета'},publicTicket(ticket).blocks.map((block)=>
    h('section',{class:'ticket-block'},h('span',{class:'letter','aria-hidden':'true'},block.label),
      h('div',{},h('h2',{},block.title),h('p',{class:'instruction'},block.instruction),
        block.items.length===1 ? h('p',{class:'task-text'},block.items[0].prompt) :
          h('ol',{class:'task-text'},block.items.map(({prompt,request})=>
            h('li',{},h('strong',{},prompt),request && ' — '+request)))))));
}
export function keyBody(ticket,bank,showPrompts=false) {
  return h('article',{class:'key-card card'},h('div',{class:'key-heading'},h('h2',{class:'ticket-number'},'Билет '+ticket.number),
    h('span',{class:'pill'},'v'+bank.version)),ticket.blocks.map((block)=>
    h('section',{class:'key-block'},h('h3',{},block.label+'. '+block.title),block.items.map((item,index)=>
      h('div',{class:'key-item'},showPrompts && muted(item.prompt+(item.request?' — '+item.request:'')),
        h('p',{},block.items.length>1 ? (index+1)+'. ' : '',h('strong',{},item.answer),
          item.reason && ' — '+item.reason),
        !item.answer.startsWith(item.sign) && h('span',{class:'key-sign'},item.sign),
        (item.alternatives.length || (item.details && item.details!==item.reason && item.details!==item.answer))
          ? h('details',{},h('summary',{},'Подробности'),item.details && muted(item.details),
            item.alternatives.length>0 && h('ul',{},item.alternatives.map((a)=>h('li',{},a)))) : null)))),
    h('details',{class:'rubric'},h('summary',{},'Памятка оценивания 2–5'),
      Object.entries(bank.grading).map(([grade,text])=>h('p',{},h('strong',{},grade+' — '),text))));
}
export function lookup(banks,mobile,offline) {
  let bank=banks.find((b)=>b.key===localGet('key-bank')) ?? banks[0];
  const output=h('div',{class:'stack','aria-live':'polite'});
  const meta=h('p',{class:'muted'});
  const number=input('',{inputmode:'numeric',id:'ticket-lookup',autocomplete:'off',placeholder:'Например, 047'});
  const filter=select([['','Все темы'],...[...new Set(banks.flatMap((b)=>b.topics))].map((t)=>[t,t])],'',render);
  const versions=select(banks.map((b)=>[b.key,b.topics.join(', ')+' · '+b.grade+' класс · v'+b.version]),bank?.key,(key)=>{
    bank=banks.find((b)=>b.key===key);
    localSet('key-bank',key);
    render();
  });
  const clear=btn('Очистить',()=>{number.value='';render();number.focus();});
  const prev=btn('Назад',()=>move(-1));
  const next=btn('Далее',()=>move(1));
  function move(delta) {
    const available=bank?.tickets.filter((t)=>mobile||!filter.value||t.topic===filter.value)??[];
    const index=available.findIndex((t)=>t.number===normalizeNumber(number.value));
    const ticket=available[index+delta];
    if (ticket) {number.value=ticket.number;render();}
  }
  function render() {
    output.replaceChildren();
    if (!bank) {
      output.append(notice('Нет доступных банков. Проверьте подключение и повторите загрузку.','danger'));
      return;
    }
    meta.textContent=bank.subject+' · '+bank.tickets.length+' билетов · v'+bank.version;
    const available=bank.tickets.filter((t)=>mobile||!filter.value||t.topic===filter.value);
    const index=available.findIndex((t)=>t.number===normalizeNumber(number.value));
    prev.disabled=index<1;
    next.disabled=index===available.length-1||!available.length;
    clear.disabled=!number.value;
    number.setAttribute('aria-invalid',String(!!number.value&&index<0));
    if (index>=0) {
      if (!mobile) {
        const keys=h('details',{class:'card'},h('summary',{},'Показать ключ'),keyBody(available[index],bank));
        output.append(ticketBody(available[index]),keys);
      } else output.append(keyBody(available[index],bank));
    } else if (number.value) output.append(notice('Номер не найден. Введите номер билета из выбранного банка.','danger'));
    else if (!mobile) output.append(card(h('h2',{},'Билеты'),h('div',{class:'catalog-numbers'},available.map((t)=>
      btn(t.number,()=>{number.value=t.number;render();number.focus();},'quiet')))));
    else output.append(card(h('h2',{},'Поиск по номеру'),muted('Введите номер с экрана проверочной и сверьте версию банка.')));
  }
  number.addEventListener('input',render);
  render();
  return [mobile && h('header',{class:'key-top'},logo(),offline),
    h('div',{class:mobile?'key-main stack':'stack'},
      h('h1',{},mobile?'Ключи к билетам':'Банк билетов'),
      h('section',{class:mobile?'card key-search':'card'},field('Тема и версия банка',versions),!mobile && meta,
        !mobile && muted('Редакция для учителя. Равноценность билетов проверяется во время школьной апробации.'),
        !mobile && field('Тема',filter),
        mobile?h('div',{class:'key-input-row'},field('Номер билета',number),clear):field('Номер билета',number),
        mobile?row(prev,next):row(prev,next,clear)),output,
      mobile && muted('Если версии на телефоне и проекторе различаются, выберите версию с экрана проверочной.'))];
}
