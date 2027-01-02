import {h,btn,row,link} from './ui.js';
import {publicTitle} from './projector.js';
import {studentLabels} from './student-names.js';
import {nextDay,canReturn,canAddOne,delivery,lessonSummary,duration} from './lesson.js';
import {newLesson} from './next-lesson-ui.js';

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

export function endScreen(s,bank,title,note,actions,secondary=[]) {
  const {answered,total,size,waiting,spent}=lessonSummary(s);
  const metric=(label,value)=>h('div',{},h('dt',{},label),h('dd',{class:'numeric'},value));
  return h('main',{class:'neutral lesson-end',id:'main'},h('section',{class:'neutral-content'},
    h('header',{},h('p',{class:'context'},h('img',{src:'./oralis.svg',alt:'',width:24,height:24}),publicTitle(s,bank)),
      h('h1',{tabindex:'-1'},title)),
    h('div',{class:'lesson-totals'},
      h('dl',{},metric('За урок',answered),metric('Всего опрошено',total+' из '+size),['completed','cancelled'].includes(s.state)?metric('Без отметки',size-total):metric('В очереди',waiting)),
      spent!==null&&h('p',{class:'muted small numeric'},'Активное время опроса · '+duration(spent/1000))),
    note&&h('p',{class:'muted small'},note),
    h('div',{class:'end-actions'},row(actions),secondary.length?row(secondary):null)));
}

export function stopScreen(s,bank,{act,confirmClose,menuGate,lock,saveLesson}) {
  const titles={plan:'План выполнен',time:'Время опроса закончилось',round:'Все вызовы отложены',empty:'Нет доступных вызовов'};
  const left=bank.tickets.length-s.usedTicketIds.length;
  const canExtend=left>0&&(s.queue.length>0||Object.values(s.attendance).some(canReturn));
  const saved=s.state==='unfinished'||nextDay(s);
  const quick=canAddOne(s,bank);
  const note=!left?'Свободных билетов больше нет. Повторять их нельзя.':
    quick&&delivery(s)==='auto'?'«Ещё один» сразу откроет следующий билет.':null;
  return endScreen(s,bank,titles[s.stop],note,[
    canExtend&&saved&&btn('Следующий урок',()=>newLesson(s,bank,act),'primary'),
    s.state==='unfinished'?link('На главную','./index.html'):
      btn('Сохранить и закончить урок',saveLesson,saved&&canExtend?'':'primary'),
    quick&&btn('Ещё один',()=>act({type:'oneMore'},'ticket')),
    s.stop==='round'&&btn('Вернуться к отложенным',()=>act({type:'round'})),
    canExtend&&!saved&&btn('Продолжить',()=>newLesson(s,bank,act,true))
  ],[
    btn('Завершить проверочную',()=>confirmClose('completed','Завершить проверочную'),'quiet'),
    s.lastSkip&&s.state!=='unfinished'&&undoButton(s,act),
    btn('Управление',menuGate,'quiet'),lock
  ]);
}
