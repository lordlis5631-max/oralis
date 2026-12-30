import {combineBanks,normalizeNumber,parsePublicBank,publicTicket} from './bank.js';
import {bankContext,contextScope,contextCaption,literatureRubric,literatureSubject,standardZero} from './bank-context.js';
import {bankPicker} from './bank-picker.js';
import {h,btn,row,card,field,input,logo,muted,notice,link} from './ui.js';
import {localGet,localSet,saveBank} from './storage.js';

function promptText({prompt,request}) {
  return request?prompt+' — '+request:prompt;
}

export function ticketBody(ticket,literary=false) {
  const {blocks}=publicTicket(ticket);
  const common=literary&&blocks.length>1&&blocks.every((block)=>block.instruction===blocks[0].instruction)
    ? blocks[0].instruction:null;
  return h('article',{class:'ticket-body'+(literary?' literature-ticket':''),'aria-label':'Условия билета'},
    common&&h('p',{class:'instruction ticket-instruction'},common),
    blocks.map((block)=>h('section',{class:'ticket-block'},h('span',{class:'letter','aria-hidden':'true'},block.label),
      h('div',{},h('h2',{},block.title),!common&&h('p',{class:'instruction'},block.instruction),
        block.items.length===1 ? h('p',{class:'task-text'},promptText(block.items[0])) :
          h('ol',{class:'task-text'},block.items.map(({prompt,request})=>
            h('li',{},h('strong',{},prompt),request && ' — '+request)))))));
}

function keyItem(item,detailed,number,sharedDetails=false) {
  return h('div',{class:'key-item'},
    detailed&&h('p',{class:'muted key-prompt'},promptText(item)),
    h('p',{},number,h('strong',{},item.answer),
      !item.answer.startsWith(item.sign)&&h('span',{class:'key-sign'},' · '+item.sign),
      item.reason&&' — '+item.reason),
    detailed&&!sharedDetails&&item.details&&![item.answer,item.reason].includes(item.details)&&h('p',{class:'key-detail'},item.details),
    detailed&&alternatives(item));
}

function alternatives(item) {
  const variants=item.alternatives.filter((answer)=>answer!==item.answer);
  return variants.length>0&&h('p',{class:'key-detail'},'Варианты ответа · '+variants.join('; '));
}

function literatureKeyItem(item,detailed,number) {
  const rubric=literatureRubric(item.details,item.answer);
  if (!rubric) return keyItem(item,detailed,number);
  const line=(points,label,text)=>h('p',{'data-points':points},h('strong',{class:'key-sign'},label),text&&' — '+text);
  return h('div',{class:'key-item literature-key'},
    detailed&&h('p',{class:'muted key-prompt'},promptText(item)),
    h('p',{'data-points':'2'},number,h('span',{class:'key-sign'},'2 балла'), ' — ',h('strong',{},item.answer),
      item.reason&&' · '+item.reason),
    detailed&&rubric.full!==item.answer&&h('p',{class:'key-detail'},rubric.full),
    rubric.partial?line('1','1 балл',rubric.partial):line('1','1 балл не предусмотрен',detailed&&rubric.explanation),
    (detailed||rubric.zero!==standardZero)&&line('0','0 баллов',rubric.zero),
    detailed&&alternatives(item));
}

function keyHeading(ticket,bank) {
  return h('div',{class:'key-heading'},h('h2',{class:'ticket-number'},'Билет '+ticket.number),h('span',{class:'pill'},'v'+bank.version),
    h('p',{class:'muted key-bank-caption'},contextCaption(bankContext(bank,[ticket.topic]))));
}

function oge2KeyItem(item,detailed,number) {
  const parsed=/^([^;\r\n]+?) — ([^;\r\n]+?); ([^;\r\n]+?) — (ПГС|СГС|СИС)\.?$/u.exec(item.answer);
  const heading=h('div',{class:'oge2-key-item-head'},h('strong',{},'Предложение '+number),parsed&&h('span',{},item.sign));
  if (!parsed) return h('section',{class:'oge2-key-item'},heading,keyItem(item,detailed,''));
  const [,subject,subjectType,predicate,predicateType]=parsed;
  const line=(label,value,type)=>h('div',{class:'oge2-key-line'},
    h('div',{class:'oge2-key-main'},h('span',{class:'oge2-key-label'},label),h('strong',{},value)),
    h('span',{class:'oge2-key-type'},type));
  return h('section',{class:'oge2-key-item'},heading,
    detailed&&h('p',{class:'muted key-prompt'},promptText(item)),
    line('Подлежащее',subject,subjectType),line('Сказуемое',predicate,predicateType),
    item.reason&&h('p',{class:'oge2-key-note'},item.reason),detailed&&alternatives(item));
}

function oge2KeyBody(ticket,bank,mode) {
  const items=ticket.blocks.flatMap((block)=>block.items);
  return h('article',{class:'key-card card oge2-key-card','data-key-mode':mode},keyHeading(ticket,bank),
    h('div',{class:'oge2-key-rubric','role':'group','aria-label':'Шкала оценивания'},['5','4','3','2'].map((grade)=>
      h('div',{},h('strong',{},grade),h('span',{},bank.grading[grade])))),
    h('div',{class:'oge2-key-items'},items.map((item,index)=>oge2KeyItem(item,mode==='detail',index+1))),
    h('details',{class:'rubric'},h('summary',{},'Критерии · 12 баллов'),
      h('p',{},'По 1 баллу за каждый элемент: подлежащее целиком, способ выражения подлежащего, сказуемое целиком, вид сказуемого.'),
      h('p',{},'Характеристика засчитывается только при верно выделенном соответствующем главном члене. Допускаются равнозначные формулировки и сокращения ПГС, СГС, СИС.')));
}

function nnCriteria(items,detailed) {
  if (items.length!==5) return null;
  const [first,second]=items;
  if (first.sign!=='2 балла'||!first.details||!second.details||first.details===second.details||
    !items.slice(1).every(({sign,details})=>sign==='1 балл'&&details===second.details)) return null;
  return h('details',{class:'rubric nn-criteria',open:detailed?'':null},h('summary',{},'Критерии · 6 баллов'),
    h('p',{},h('strong',{},'№ 1. '),first.details),
    h('p',{},h('strong',{},'№ 2–5, каждый. '),second.details));
}

export function keyBody(ticket,bank,mode='brief') {
  if (bank.id==='ru-8-oge-2') return oge2KeyBody(ticket,bank,mode);
  const detailed=mode==='detail';
  const literary=bank.subject===literatureSubject;
  return h('article',{class:'key-card card','data-key-mode':mode},keyHeading(ticket,bank),
    ticket.blocks.map(({label,title,items})=>{
      const criteria=bank.id==='ru-7-n-nn'?nnCriteria(items,detailed):null;
      const sharedDetails=detailed&&bank.id==='ru-8-oge-9'&&items.length>1&&
        !!items[0].details&&items.every((item)=>item.details===items[0].details);
      return h('section',{class:'key-block'},h('h3',{},label+'. '+title),items.map((item,index)=>{
        const number=items.length>1?(index+1)+'. ':'';
        return literary?literatureKeyItem(item,detailed,number):keyItem(item,detailed,number,sharedDetails||!!criteria);
      }),criteria,sharedDetails&&h('section',{class:'key-block'},h('h3',{},'Критерии для каждого задания'),
        h('p',{class:'key-detail'},items[0].details)));
    }),
    h('details',{class:'rubric'},h('summary',{},'Памятка оценивания 2–5'),
      Object.entries(bank.grading).map(([grade,text])=>h('p',{},h('strong',{},grade+' — '),text))));
}

export function lookup(banks,mobile,db) {
  let mode=!mobile||localGet('keys-mode')==='detail'?'detail':'brief';
  let importing=false;
  const output=h('div',{class:'stack','aria-live':'polite'});
  const meta=h('p',{class:'muted'});
  const bankCaption=h('span',{class:'bank-disclosure-caption'});
  const picker=bankPicker(banks,{selectedKey:localGet('key-bank'),change:({bank})=>{
    const switched=mobile&&bank&&bank.id!==lastBank;
    if (bank) {
      localSet('key-bank',bank.key);
      lastBank=bank.id;
    }
    // При выборе пары глав банк может временно отсутствовать.
    // В пределах версий одного банка можно сверять один и тот же номер.
    if (switched) number.value='';
    render();
    if (switched) number.focus();
  }});
  let lastBank=picker.current.bank?.id;
  const number=input('',{inputmode:'numeric',id:'ticket-lookup',autocomplete:'off',placeholder:'Например, 047'});
  const clear=btn('Очистить',()=>{number.value='';render();number.focus();});
  const prev=btn('Назад',()=>move(-1));
  const next=btn('Далее',()=>move(1));
  const modeButtons=[['brief','Кратко'],['detail','Подробно']].map(([value,label])=>
    btn(label,()=>{mode=value;localSet('keys-mode',mode);render();},'',{'data-mode':value,'aria-pressed':String(value===mode)}));
  const importNotice=h('div',{'aria-live':'polite'});
  const file=input('',{type:'file',accept:'.json,application/json',onchange:importBank});
  function availableTickets() {
    const {bank,topicFilter}=picker.current;
    return bank?.tickets.filter((ticket)=>!topicFilter||ticket.topic===topicFilter)??[];
  }
  function move(delta) {
    const available=availableTickets();
    const index=available.findIndex((ticket)=>ticket.number===normalizeNumber(number.value));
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
      picker.openBank(banks,imported);
      importNotice.replaceChildren(notice(db?'Версия банка доступна на этом устройстве.':'Версия банка доступна до закрытия страницы.','success'));
    } catch (e) {importNotice.replaceChildren(notice(e.message,'danger'));}
    finally {importing=false;file.value='';file.disabled=false;}
  }
  function render() {
    const {bank,topics}=picker.current;
    output.replaceChildren();
    for (const button of modeButtons) button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
    const available=availableTickets();
    const index=available.findIndex((ticket)=>ticket.number===normalizeNumber(number.value));
    prev.disabled=index<1;
    next.disabled=index===available.length-1||!available.length;
    clear.disabled=!number.value;
    number.disabled=!bank;
    number.setAttribute('aria-invalid',String(!!number.value&&index<0));
    meta.hidden=!bank;
    if (!bank) {bankCaption.textContent='Выбрать банк';return;}
    const context=bankContext(bank,topics);
    bankCaption.replaceChildren(h('span',{},context.subject+' · '+(context.work||context.topic)),
      h('span',{},[contextScope(context),'v'+bank.version].filter(Boolean).join(' · ')));
    meta.textContent=contextCaption(context)+' · v'+bank.version+' · Билетов: '+available.length;
    if (index>=0) {
      if (!mobile) {
        const keys=h('details',{class:'card'},h('summary',{},'Показать ключ'),keyBody(available[index],bank,'detail'));
        output.append(ticketBody(available[index],bank.subject===literatureSubject),keys);
      } else output.append(keyBody(available[index],bank,mode));
    } else if (number.value) output.append(notice('Номер не найден. Введите номер билета из выбранного банка.','danger'));
    else if (!mobile) output.append(card(h('h2',{},'Билеты'),h('div',{class:'catalog-numbers'},available.map((ticket)=>
      btn(ticket.number,()=>{number.value=ticket.number;render();number.focus();},'quiet')))));
    else output.append(card(h('h2',{},'Поиск по номеру'),muted('Введите номер с экрана проверочной и сверьте произведение и версию банка.')));
  }
  number.addEventListener('input',render);
  render();
  const bankControls=mobile?h('details',{class:'bank-disclosure',open:picker.current.bank?null:''},
    h('summary',{},bankCaption),picker.node):picker.node;
  return [mobile&&h('header',{class:'key-top'},logo(),link('На главную','./index.html','quiet key-home')),
    h('div',{class:mobile?'key-main stack':'stack'},
      h('h1',{},mobile?'Ключи к билетам':'Банк билетов'),
      h('section',{class:mobile?'card key-search':'card'},bankControls,!mobile&&meta,
        mobile?h('div',{class:'key-input-row'},field('Номер билета',number),clear):field('Номер билета',number),
        mobile?h('div',{class:'key-toolbar'},row(prev,next),h('div',{class:'row key-modes',role:'group','aria-label':'Режим ключей'},modeButtons)):row(prev,next,clear)),
      output,
      mobile&&h('details',{class:'key-import'},h('summary',{},'Открыть файл банка'),
        muted('Если нужной версии нет в списке, скачайте публичный банк из ведомости на ноутбуке и откройте его здесь.'),
        field('Публичный файл банка Oralis',file),importNotice))];
}
