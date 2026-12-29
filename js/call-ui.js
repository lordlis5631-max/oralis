import {h,btn,row,muted,check,notice,modal} from './ui.js';
import {neutral} from './projector.js';
import {studentLabels} from './student-names.js';
import {planControls,pupils,paceNote} from './plan-ui.js';
import {planError,segment,attendanceCounts,forecast,duration} from './lesson.js';

function shortcut(key,label,action,kind='',props={}) {
  return btn([h('kbd',{'aria-hidden':'true'},key),label],action,'shortcut '+kind,
    {'aria-label':label,'aria-keyshortcuts':key,...props});
}
const undoButton=(s,act)=>shortcut('Backspace','Вернуть предыдущего',()=>act({type:'undoSkip'}),'quiet',{disabled:!s.lastSkip});

export function callScreen(s,{act,move,budget,fullscreen,lock}) {
  const name=studentLabels(s.classSnapshot.students,s.settings.nameMode).get(s.candidateId);
  return h('main',{id:'main',class:'neutral call-screen'},h('section',{class:'neutral-content'},
    h('p',{class:'context'},s.classSnapshot.name+' · '+s.title),
    h('h1',{tabindex:'-1'},name),
    shortcut('Enter','Открыть билет',()=>act({type:'open'}),'primary open-ticket'),
    h('div',{class:'call-actions'},
      shortcut('A','Отсутствует',()=>move('absent')),
      shortcut('S','Отложить',()=>move('postpone')),
      shortcut('D','Не сегодня',()=>move('today'),'',{'aria-keyshortcuts':'D N',title:'Не сегодня — D или N'})),
    undoButton(s,act),budget,
    row(btn('Управление',()=>act({type:'pause',reason:'Меню учителя'},'gate'),'quiet'),
      btn('Скрыть экран',()=>act({type:'pause',reason:'Скрытие экрана'},'blank'),'quiet'),
      btn('Полный экран',fullscreen,'quiet'),lock)));
}

export function newLesson(s,bank,act) {
  const plan=planControls(update,true);
  const {today,left:departed,absent}=attendanceCounts(s);
  const prior=segment(s);
  const repeat=prior&&(prior.target||prior.minutes)?btn('Повторить план · '+
    (prior.target?prior.target+' '+pupils(prior.target):'Весь класс')+' · '+(prior.minutes?prior.minutes+' мин':'Без лимита'),
    ()=>{plan.set(prior);update();},'quiet',{id:'repeat-plan'}):null;
  const left=bank.tickets.length-s.usedTicketIds.length;
  const info=h('div',{'aria-live':'polite'});
  let include=false;
  const confirm=btn('Начать отрезок',()=>{
    dialog.close();
    void act({type:'extend',...plan.value,returnToday:include});
  },'primary');
  function update() {
    const count=s.queue.length+(include?today:0);
    const {target,minutes}=plan.value;
    const n=target??count;
    const issue=!left?'Все уникальные билеты израсходованы.':!count?'Сначала верните учеников в очередь.':
      planError(plan.value,count,left);
    plan.capacity(count);
    confirm.disabled=!!issue;
    info.replaceChildren(muted('В очереди '+count+' · Билетов осталось '+left),
      issue?notice(issue):muted('План '+n+' · '+(minutes?minutes+' мин':'Без лимита')+' · Резерв '+(left-n)));
    if (!issue) {
      const pace=forecast([s],s.classId,s.bankKey,s.settings,n);
      info.append(muted('По регламенту со сменой — '+duration(pace.base)+
        (pace.expected?' · По этой работе — '+duration(pace.expected):'')));
      if (minutes) info.append(paceNote(pace,minutes));
    }
    if (!issue&&left<3*n) info.append(notice('Запас меньше трёх билетов на ученика. Нажмите «Начать отрезок», чтобы подтвердить.'));
  }
  const dialog=modal('Новый отрезок',h('div',{class:'stack'},
    muted('Отсутствовали '+absent+' · Ушли без оценки '+departed+' · Не сегодня '+today),
    muted('Проверьте состав в меню учителя. Очередь и оценки сохранятся.'),
    today>0&&check('Вернуть пропущенных «Не сегодня» ('+today+')',false,value=>{include=value;update();}),
    repeat,plan.node,info),()=>confirm);
  update();
}

export function stopScreen(s,bank,{act,confirmClose,menuGate,lock}) {
  const titles={plan:'План выполнен',time:'Время опроса закончилось',round:'Все вызовы отложены',empty:'Нет доступных вызовов'};
  const left=bank.tickets.length-s.usedTicketIds.length;
  const canExtend=left>0&&(s.queue.length>0||Object.values(s.attendance).includes('today'));
  return neutral(titles[s.stop],left?'Очередь и результаты сохранены. Перед продолжением проверьте посещаемость в меню учителя.':
    'Все билеты израсходованы. Повторная выдача невозможна.',
    btn('Сохранить незавершённой',()=>act({type:'unfinished',reason:'Конец урока'},'saved'),'primary'),
    s.stop==='round'&&btn('Вернуться к отложенным',()=>act({type:'round'})),
    canExtend&&btn(s.state==='unfinished'?'Новый отрезок':'Продолжить',()=>newLesson(s,bank,act)),
    btn('Завершить проверочную',()=>confirmClose('completed','Завершить проверочную')),
    s.lastSkip&&s.state!=='unfinished'&&undoButton(s,act),
    btn('Управление',menuGate,'quiet'),lock);
}
