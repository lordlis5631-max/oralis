import {h,btn,row,link} from './ui.js';
import {neutral} from './projector.js';
import {studentLabels} from './student-names.js';
import {nextDay,canReturn} from './lesson.js';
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

export function stopScreen(s,bank,{act,confirmClose,menuGate,lock}) {
  const titles={plan:'План выполнен',time:'Время опроса закончилось',round:'Все вызовы отложены',empty:'Нет доступных вызовов'};
  const left=bank.tickets.length-s.usedTicketIds.length;
  const canExtend=left>0&&(s.queue.length>0||Object.values(s.attendance).some(canReturn));
  const saved=s.state==='unfinished'||nextDay(s);
  return neutral(titles[s.stop],left?'Очередь и результаты сохранены.':
    'Свободных билетов больше нет. Повторять их нельзя.',
    canExtend&&saved&&btn('Следующий урок',()=>newLesson(s,bank,act),'primary'),
    s.state==='unfinished'?link('На главную','./index.html'):
      btn('Сохранить незавершённой',()=>act({type:'unfinished',reason:'Конец урока'},'saved'),saved&&canExtend?'':'primary'),
    s.stop==='round'&&btn('Вернуться к отложенным',()=>act({type:'round'})),
    canExtend&&!saved&&btn('Продолжить',()=>newLesson(s,bank,act,true)),
    btn('Завершить проверочную',()=>confirmClose('completed','Завершить проверочную')),
    s.lastSkip&&s.state!=='unfinished'&&undoButton(s,act),
    btn('Управление',menuGate,'quiet'),lock);
}
