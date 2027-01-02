import {h,btn,card,labels,formatDate,modal} from './ui.js';
import {causes} from './session.js';
import {segment,countSegment,duration,deliveryText} from './lesson.js';
import {responseDate} from './rotation.js';

// У меню нет места в раскладке таблицы. Открываем его со свободной стороны кнопки.
export function actionMenu(label,...items) {
  const actions=items.filter(Boolean);
  if (!actions.length) return null;
  const trigger=h('summary',{'aria-label':'Действия · '+label,title:'Действия · '+label},
    h('span',{'aria-hidden':'true',class:'action-dots'}));
  const panel=h('div',{class:'result-actions-list',role:'group','aria-label':label},
    h('strong',{class:'action-target'},label),actions);
  const menu=h('details',{class:'result-actions',name:'sheet-actions'},trigger,panel);
  function place(){
    const rect=trigger.getBoundingClientRect();
    const gap=6,edge=10;
    const {clientWidth:w,clientHeight:h}=document.documentElement;
    const below=h-rect.bottom-gap-edge,above=rect.top-gap-edge;
    const up=below<panel.scrollHeight+2&&above>below;
    panel.style.maxHeight=Math.min(h-2*edge,Math.max(144,up?above:below))+'px';
    panel.style.top=Math.max(edge,Math.min(h-edge-panel.offsetHeight,
      up?rect.top-panel.offsetHeight-gap:rect.bottom+gap))+'px';
    panel.style.left=Math.max(edge,Math.min(rect.right,w-edge)-panel.offsetWidth)+'px';
  }
  function dismiss(focus){
    menu.open=false;
    if(focus) trigger.focus({preventScroll:true});
  }
  let listeners;
  menu.addEventListener('toggle',()=>{
    listeners?.abort();
    if(!menu.open||!menu.isConnected)return;
    place();
    listeners=new AbortController();
    const {signal}=listeners;
    const outside=e=>{if(!menu.contains(e.target))dismiss(false);};
    document.addEventListener('pointerdown',outside,{signal,capture:true});
    document.addEventListener('focusin',outside,{signal});
    window.addEventListener('resize',place,{signal});
    document.addEventListener('scroll',e=>{
      if(panel.contains(e.target))return;
      const box=trigger.getBoundingClientRect();
      const viewport=trigger.closest('.results-table')?.getBoundingClientRect();
      if(box.bottom<=0||box.top>=innerHeight||viewport&&(box.bottom<=viewport.top||box.top>=viewport.bottom)) dismiss(false);
      else place();
    },{signal,capture:true});
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&menu.open){e.preventDefault();dismiss(true);}
    },{signal});
  });
  menu.addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key))return;
    e.preventDefault();
    if(!menu.open){menu.open=true;place();}
    const index=actions.indexOf(document.activeElement);
    const next=e.key==='ArrowDown'?(index+1)%actions.length:index<=0?actions.length-1:index-1;
    actions[next].focus({preventScroll:true});
    actions[next].scrollIntoView({block:'nearest'});
  });
  // Диалог возвращает фокус на видимую кнопку, включая отмену операции.
  panel.addEventListener('click',e=>{if(e.target.closest('button'))dismiss(true);},true);
  return menu;
}

export function attemptsButton(s,r,bank) {
  if(!r.attempts.length)return null;
  const show=()=>{
    const events=s.events.filter(e=>e.studentId===r.student.id&&['undo','grade','result_annulled'].includes(e.type)&&e.prior!=null);
    const list=h('ol',{class:'attempt-list'},r.attempts.map(a=>{
      const ticket=bank.tickets.find(t=>t.id===a.ticketId);
      const index=s.usedTicketIds.indexOf(a.ticketId);
      const part=(s.segments?.findLastIndex(p=>p.first<=index)??-1)+1;
      const day=responseDate(a.endedAt);
      const reason=s.events.find(e=>e.type==='replace'&&e.attemptId===a.id)?.reason;
      const note=[day?formatDate(day):'Дата ответа неизвестна',part?'Часть '+part:'',
        a.accurate&&Number.isFinite(a.answerMs)?'Ответ '+duration(a.answerMs/1000):''].filter(Boolean);
      return h('li',{},h('div',{class:'row between'},h('strong',{},'Билет '+(ticket?.number??'—')),
        h('span',{class:'pill'+(a.id===r.result?.attemptId?' success':'')},labels[a.status]??a.status)),
        h('p',{class:'small muted'},note.join(' · ')),causes[reason]&&h('p',{class:'small'},'Причина замены · '+causes[reason]));
    }));
    const changes=events.map(e=>h('p',{class:'small'},
      e.type==='result_annulled'?'Ответ аннулирован · прежняя отметка '+e.prior:
      e.type==='undo'?'Отмена отметки '+e.prior:e.prior+' → '+e.value+(e.reason?' · '+e.reason:'')));
    const content=h('div',{class:'attempt-content'},h('strong',{},r.name),
      h('p',{class:'muted small'},[r.position&&'Вызов № '+r.position,'Замен '+r.replacements,
        r.corrected&&'Исправлено '+formatDate(r.corrected)].filter(Boolean).join(' · ')),
      list,changes.length?h('div',{class:'attempt-edits'},h('h3',{},'Изменения отметки'),changes):null);
    modal('Попытки',content,()=>null,'Закрыть').classList.add('attempt-dialog');
  };
  return btn(h('span',{},h('span',{class:'attempt-caption'},'Попытки '),h('span',{class:'attempt-count'},r.attempts.length)),show,
    'quiet result-attempts',{'aria-label':'Попытки · '+r.name+' · '+r.attempts.length,title:'Показать попытки'});
}

const elapsed=ms=>ms===null?'Нет данных':duration(ms/1000);
const group=(name,pairs)=>h('section',{class:'summary-group'},h('h3',{},name),
  h('dl',{},pairs.map(([title,value])=>h('div',{},h('dt',{},title),h('dd',{},value)))));

export function summaryCard(s,m,quality) {
  const part=segment(s);
  const dist=s.settings.distribution;
  const chart=h('section',{class:'summary-chart'},h('h3',{},'Распределение отметок'),
    [5,4,3,2].map(grade=>{
      const count=m.distribution[grade];
      const bar=h('span',{});
      bar.style.width=(m.checked?100*count/m.checked:0)+'%';
      return h('div',{class:'grade-bar'},h('strong',{},grade),
        h('div',{'aria-hidden':'true'},bar),h('span',{},count));
    }),
    h('p',{class:'small muted'},'Доля 4–5 среди оценённых · ',h('strong',{},quality)));
  const attendance=group('Участие',[
    ['С отметкой',m.checked+' из '+m.present],['Без отметки',m.ungraded],
    ...([['Не сегодня',m.today],['Отложены',m.deferred],['Ушли без оценки',m.left]].filter(([,count])=>count)),
    ['Отсутствовали',m.absent]
  ]);
  const pace=group('Темп опроса',[
    ...(part?[
      ['За последнюю часть опроса',m.fact+' из '+(part.target??part.capacity)],['Время этой части',elapsed(m.activeMs)],
      ['На одну отметку',elapsed(m.perMark)]
    ]:[]),
    ['Средний ответ за всю работу',elapsed(m.answerMean)],['Попыток с точным временем',m.answerCount]
  ]);
  const extras=h('details',{class:'work-extras'},h('summary',{},'Проведение и замены'),
    h('div',{class:'summary-groups'},
      group('План и очередь',[
        ['Как открывали билет',deliveryText(s)],['Распределение',dist?.mode==='balanced'?'Равномерно':'Случайно'],
        ...(dist?.mode==='balanced'?[['Учитывать с',formatDate(dist.since)]]:[]),
        ['План последней части',part?part.target??'Весь класс':'—'],
        ['Время на опрос',part?part.minutes?part.minutes+' мин':'Без лимита':'—'],
        ['«Не сегодня» до начала',s.events.filter(e=>e.type==='preset_today').length]]),
      group('Вызовы',[
        ['Вызвано до показа',m.calls],['Пропусков до показа',m.skips],
        ['Отложить',m.byAction.postpone],['Отсутствует',m.byAction.absent],['Не сегодня',m.byAction.today],
        ['Отложено после показа билета',m.after],['Прервано попыток',m.interrupted]]),
      group('Причины замен',Object.entries(m.replacementReasons).map(([id,n])=>[causes[id],n]))));
  const segments=s.segments?.length>1&&h('details',{class:'work-extras'},h('summary',{},'Части опроса'),
    s.segments.map((p,i)=>h('p',{},'Часть '+(i+1)+' · '+countSegment(s,p)+' из '+(p.target??p.capacity)+
      ' · '+elapsed(p.accurate?p.spent:null))));
  const view=card(h('h2',{},'Сводка работы'),h('div',{class:'summary-groups'},chart,attendance,pace),extras,segments);
  view.classList.add('work-summary','numeric');
  return view;
}
