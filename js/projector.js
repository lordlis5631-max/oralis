import {h,btn,row,notice} from './ui.js';
import {ticketBody} from './tickets-ui.js';
import {currentAttempt} from './session.js';
import {clockText,readClock} from './timer.js';
import {studentLabels} from './student-names.js';
import {contextScope,literatureSubject,sessionContext} from './bank-context.js';

export function neutral(title,description,...actions) {
  return h('main',{class:'neutral',id:'main'},h('section',{class:'neutral-content'},
    h('img',{src:'./oralis.svg',width:40,height:40,alt:''}),h('h1',{tabindex:'-1'},title),
    description && h('p',{},description),row(actions)));
}
export function projector(session,bank,actions) {
  const attempt=currentAttempt(session);
  const ticket=bank.tickets.find((t)=>t.id===attempt.ticketId);
  const context=sessionContext(session,bank);
  const literary=context.subject===literatureSubject;
  const topic=literary?[context.work,contextScope(context)].filter(Boolean).join(' · '):context.topic;
  const name=studentLabels(session.classSnapshot.students,session.settings.nameMode).get(attempt.studentId);
  const number=h('strong',{class:'timer','aria-label':'Осталось времени'});
  const phase=h('span',{class:'timer-phase'});
  const clock=h('div',{class:'status-clock'},number,phase);
  const fill=h('div');
  let panel;
  const toggle=btn('Управление',()=>{
    if (panel) {
      panel.remove();
      panel=null;
    } else {
      panel=row(btn('Приостановить',actions.pause),btn('Заменить билет',actions.replace),
        btn('Отложить',actions.defer),btn('Полный экран',actions.fullscreen),btn('Меню учителя',actions.menu),actions.lock,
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
      h('div',{class:'projector-meta'},h('strong',{},session.classSnapshot.name+' · '+topic),
        h('span',{class:'ticket-number'},'Билет '+ticket.number+' · v'+bank.version),
        h('span',{class:'muted numeric'},'Опрошено '+Object.values(session.attendance).filter((s)=>s==='graded').length+
          ' из '+Object.values(session.attendance).filter((s)=>!['absent','left_ungraded'].includes(s)).length)),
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
  return {node,update,measure,toggle};
}
export function privacyWarning() {
  return notice('При дублировании экрана класс увидит список учеников и оценки. Отключите или погасите проектор перед входом в меню.');
}
