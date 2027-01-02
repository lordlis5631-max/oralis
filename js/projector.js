import {h,btn,row,notice} from './ui.js';
import {ticketBody} from './tickets-ui.js';
import {currentAttempt} from './session.js';
import {attendanceCounts} from './lesson.js';
import {clockText,readClock} from './timer.js';
import {studentLabels} from './student-names.js';
import {contextScope,literatureSubject,sessionContext} from './bank-context.js';

export function neutral(title,description,...actions) {
  return h('main',{class:'neutral',id:'main'},h('section',{class:'neutral-content'},
    h('img',{src:'./oralis.svg',width:40,height:40,alt:''}),h('h1',{tabindex:'-1'},title),
    description && h('p',{},description),row(actions)));
}
export function publicTitle(session,bank) {
  const context=sessionContext(session,bank);
  const literary=context.subject===literatureSubject;
  const topic=literary?[context.work,contextScope(context)].filter(Boolean).join(' · '):context.topic;
  return session.classSnapshot.name+' · '+topic;
}
export function projector(session,bank,actions) {
  const attempt=currentAttempt(session);
  const ticket=bank.tickets.find((t)=>t.id===attempt.ticketId);
  const literary=sessionContext(session,bank).subject===literatureSubject;
  const name=studentLabels(session.classSnapshot.students,session.settings.nameMode).get(attempt.studentId);
  const number=h('strong',{class:'timer','aria-label':'Осталось времени'});
  const phase=h('span',{class:'timer-phase'});
  const clock=h('div',{class:'status-clock'},number,phase);
  const fill=h('div');
  const progress='Опрошено '+Object.values(session.attendance).filter(v=>v==='graded').length+
    ' из '+attendanceCounts(session).present;
  const indicator=h('span',{class:'muted numeric',role:'status'});
  const last=btn([h('kbd',{'aria-hidden':'true'},'L'),'Последний ответ'],actions.toggleLast,'last-action',
    {'aria-label':'Последний ответ','aria-keyshortcuts':'L',title:'После ответа сохранить опрос без следующего вызова'});
  function setLast(enabled) {
    last.setAttribute('aria-pressed',String(!!enabled));
    indicator.classList.toggle('last-indicator',!!enabled);
    indicator.textContent=enabled?'Последний ответ':progress;
  }
  setLast(attempt.lastAnswer);
  let panel;
  const toggle=btn('Управление',()=>{
    if (panel) {
      panel.remove();
      panel=null;
      node.querySelector('h1').focus({preventScroll:true});
    } else {
      panel=row(btn('Приостановить',actions.pause),btn('Заменить билет',actions.replace),
        btn('Отложить',actions.defer),last,btn('Полный экран',actions.fullscreen),btn('Меню учителя',actions.menu),actions.lock,
        ...[2,3,4,5].map((grade)=>btn(String(grade),()=>actions.grade(grade),'',{'aria-label':'Поставить '+grade})));
      panel.append(h('span',{class:'small muted'},'2–5 — отметка · R — замена · S — отложить · Пробел — пауза'));
      controls.append(panel);
    }
    toggle.setAttribute('aria-expanded',String(!!panel));
  },'quiet',{'aria-expanded':'false'});
  const controls=h('div',{class:'controls'},actions.budget,toggle);
  const hint=h('p',{class:'scroll-hint',hidden:true},'Для продолжения условия прокрутите экран вниз.');
  const node=h('main',{class:'projector',id:'main'},h('div',{class:'projector-inner'},
    h('header',{class:'projector-head'},
      h('div',{class:'projector-meta'},h('strong',{},publicTitle(session,bank)),
        h('span',{class:'ticket-number'},'Билет '+ticket.number+' · v'+bank.version),
        indicator),
      h('div',{class:'projector-status'},h('h1',{class:'projector-name',tabindex:'-1'},'Отвечает: '+name),clock),
      h('div',{class:'time-track','aria-hidden':'true'},fill)),hint,ticketBody(ticket,literary),controls));
  function measure() { hint.hidden=node.querySelector('.ticket-body').getBoundingClientRect().bottom+window.scrollY<=window.innerHeight; }
  function update(value) {
    const reading=readClock(value);
    number.textContent=clockText(reading.remainingMs);
    phase.textContent=reading.phase;
    clock.className='status-clock'+(reading.phase==='Ознакомление'?'':reading.remainingMs<=10000?' late':reading.remainingMs<=20000?' warning':'');
    fill.style.width=(100*reading.remainingMs/(reading.phase==='Ознакомление'?value.reading:value.answer+value.extra))+'%';
  }
  update(attempt.clock);
  return {node,update,measure,toggle,setLast};
}
export function privacyWarning() {
  return notice('При дублировании экрана класс увидит список учеников и оценки. Отключите или погасите проектор перед входом в меню.');
}
