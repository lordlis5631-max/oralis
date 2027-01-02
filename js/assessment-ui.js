import {lessonProgress,nextDay,ticketTimeShort,runningClock,remainingTime,delivery,deliveryText,lessonSummary} from './lesson.js';
import {newLesson} from './next-lesson-ui.js';
import {callScreen,stopScreen,endScreen} from './call-ui.js';
import {h,btn,link,row,card,heading,field,input,select,notice,muted,modal,labels} from './ui.js';
import {saveSession,getOne} from './storage.js';
import {currentAttempt,lastGrade,canContinue,causes,transition,uid} from './session.js';
import {projector,neutral,privacyWarning} from './projector.js';
import {tick,readClock,clockText} from './timer.js';
import {backup,download} from './results.js';
import {studentLabels,numberStudents} from './student-names.js';
import {studentFilter,menuGroups} from './student-filter.js';
import {lockButton} from './security-ui.js';

const debounce=420;
const backgroundWrite=type=>type==='checkpoint'||type==='toggleLast';
const focusedEditor=()=>!!document.activeElement?.closest('input,textarea,select,[contenteditable]');
const historyUrl=(id)=>'./history.html?id='+encodeURIComponent(id);
const messages={pause:'Проверочная приостановлена',ready:'Готовы начать проверочную?',restored:'Восстановление проверочной',
  done:'Проверочная завершена',exhausted:'Билеты закончились',correction:'Исправление результата',saved:'Проверочная сохранена'};

function holdLock(name) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve,reject)=>{
    navigator.locks.request(name,{ifAvailable:true},(lock)=>{
      resolve(!!lock);
      if (lock) return new Promise(()=>{});
    }).catch(reject);
  });
}

export async function assessmentPage(root,db,initial,bank,security,updateNotice) {
  if (!bank) {root.replaceChildren(neutral('Снимок банка недоступен','Восстановите проверочную из резервной копии.',link('История',historyUrl(initial.id))));return;}
  if (!await holdLock('oralis-assessment')) {
    root.replaceChildren(neutral('Проверочная открыта в другой вкладке','Закройте другую вкладку и повторите открытие здесь.',
      btn('Проверить снова',()=>location.reload(),'primary'),link('На главную','./index.html')));
    return;
  }
  let s=await getOne(db,'sessions',initial.id);
  if (!s || s.bankKey!==bank.key) {
    root.replaceChildren(neutral('Данные проверочной обновились','Перезагрузите страницу.',btn('Перезагрузить',()=>location.reload(),'primary')));
    return;
  }
  let view=s.state==='draft'?'ready':canContinue(s)?'restored':'done';
  let anchor=performance.now();
  let projected;
  let error;
  let pending;
  let running;
  let runningType;
  let queued=false;
  let lastSaved=anchor;
  let preventGradeUntil=0;
  let lastMove='',lastMoveAt=-Infinity;
  let budget;
  let fullscreenEntered=false;
  let rememberedScroll=0;
  let restoreScroll=false;
  let securityClosing=false;
  const held=new Set();
  const saveStatus=h('span',{class:'save-status',role:'status'},'Сохранено');
  function saving(slow) {
    const text=slow?'Сохранение…':'Сохранено';
    if (saveStatus.textContent===text) return;
    saveStatus.classList.toggle('writing',slow);
    saveStatus.textContent=text;
  }

  security?.prepare(async ()=>{
    securityClosing=true;
    await running;
    if (runningClock(s)&&!error) await act({type:'pause',reason:'Блокировка приложения'},'pause');
  });
  const elapsed=()=>Math.max(0,performance.now()-anchor);
  async function auditSnapshot() {
    try {
      const current=await getOne(db,'sessions',s.id).catch((error)=>{
        if (canContinue(s)) return s;
        throw error;
      });
      if (!current||current.bankKey!==bank.key) throw new Error('Проверочная изменилась. Откройте её заново.');
      const copy=await backup({classes:[],sessions:[current],banks:[bank]},'oralis-session');
      download(JSON.stringify(copy,null,2),'oralis-session.json','application/json');
    } catch (e) {
      root.querySelector('.neutral-content,[data-error]')?.append(notice(e.message,'danger'));
    }
  }
  function focusScreen() {
    root.querySelector('h1[tabindex]')?.focus({preventScroll:true});
  }
  function mount(node) {
    if (node.matches('.projector')) node.querySelector('.controls').prepend(saveStatus);
    if (node.matches('.call-screen')) node.querySelector('.neutral-content>.row').prepend(saveStatus);
    if (!error&&updateNotice&&(view==='saved'||view==='last'||view==='done')) node.querySelector('.neutral-content')?.append(updateNotice);
    root.replaceChildren(node);
    if (!restoreScroll) window.scrollTo(0,0);
    focusScreen();
  }
  function updateBudget() {
    if (!budget) return;
    const time=remainingTime(s,elapsed());
    const short=ticketTimeShort(s,time);
    const text=time===0?'Время опроса закончилось'+(s.state==='active'?' · Завершите ответ':''):
      short?'Осталось '+clockText(time)+' · На полный билет нужно '+clockText((s.settings.reading+s.settings.answer)*1000):
      'До конца опроса · '+clockText(time);
    budget.classList.toggle('short-time',short);
    if (budget.textContent!==text) budget.textContent=text;
  }
  function move(reason) {
    const now=performance.now();
    if (reason===lastMove&&now-lastMoveAt<debounce) return;
    lastMove=reason;lastMoveAt=now;
    if (s.state==='calling') void act({type:'skip',reason});
    else if (projected&&reason==='postpone') void act({type:'defer'});
  }
  const menuGate=()=>{view='gate';show();};
  function show() {
    budget=null;
    projected=null;
    if (error) {
      const reason=error.name==='QuotaExceededError'?'Недостаточно места в браузере. Скачайте сохранённый снимок и освободите место.':
        error instanceof DOMException?'Браузер прервал запись. Повторите сохранение, не закрывая вкладку.':error.message;
      mount(neutral('Не удалось сохранить данные',h('span',{role:'alert',class:'save-failed'},reason),
        pending&&btn('Повторить сохранение',retry,'primary'),
        btn('Скачать сохранённый снимок',auditSnapshot),
        btn('Перезагрузить',()=>location.reload())));
      return;
    }
    if (view==='admin') {
      const previous=root.querySelector('.list');
      const scroll=window.scrollY,inside=previous?.scrollTop;
      mount(menu());
      if (previous) {
        root.querySelector('.list').scrollTop=inside;
        window.scrollTo(0,scroll);
      }
      return;
    }
    menuSearch={};
    if (s.blocked && !['saved','gate','blank'].includes(view) && canContinue(s)) view='exhausted';
    if (runningClock(s)&&remainingTime(s)!==null) {
      budget=h('span',{class:'lesson-clock numeric'});
      updateBudget();
    }
    const lock=security&&lockButton(security);
    if (s.state==='calling') {mount(callScreen(s,{act,move,budget,fullscreen,lock}));return;}
    if (s.state==='active'&&currentAttempt(s)) {
      projected=projector(s,bank,{toggleLast:()=>act({type:'toggleLast'}),pause:()=>act({type:'pause',reason:'Пауза'},'pause'),replace:()=>replace(),defer:()=>move('postpone'),budget,
        lock:security&&lockButton(security),
        fullscreen,menu:()=>act({type:'pause',reason:'Меню учителя'},'gate'),grade:mark});
      mount(projected.node);
      if (restoreScroll) {window.scrollTo(0,rememberedScroll);restoreScroll=false;}
      projected.measure();
      return;
    }
    if (view==='gate') {
      mount(neutral(messages.pause,privacyWarning(),
        btn('Открыть меню учителя',()=>{view='admin';show();},'primary'),
        btn('Назад',()=>{view='pause';show();})));
      return;
    }
    if (view==='blank') {
      mount(neutral(messages.pause,null,btn('Вернуть экран',()=>{view='pause';show();},'primary')));
      return;
    }
    if (!canContinue(s)||view==='saved'||view==='last') {
      const saved=s.state==='unfinished';
      const note=s.correction?'Сохранено незавершённое исправление. Продолжите проверочную, чтобы закончить его.':
        'Перед открытием ведомости отключите или погасите проектор.';
      const title=saved?messages.saved:s.state==='cancelled'?'Проверочная отменена':messages.done;
      mount(endScreen(s,bank,title,note,[
        link('На главную','./index.html',saved?'primary':''),
        link('Открыть ведомость',historyUrl(s.id),saved?'':'primary')]));
      return;
    }
    if (s.stop) {mount(stopScreen(s,bank,{act,confirmClose,menuGate,lock,saveLesson}));return;}
    if (s.correction) {
      mount(neutral(messages.correction,'Последняя отметка отменена. Для исправления откройте меню учителя после отключения проектора.',
        btn('К предупреждению',menuGate,'primary')));
      return;
    }
    const a=currentAttempt(s);
    if (view==='exhausted') {
      const remaining=a?'Текущая попытка сохранена. Можно отозвать запрос замены, если ученик может продолжать ответ самостоятельно.':
        'Результаты и очередь сохранены. Для оставшихся учеников можно организовать отдельную проверочную.';
      mount(neutral(messages.exhausted,'Все уникальные билеты этой версии уже выданы. '+remaining,
        a&&btn('Отозвать запрос замены',confirmWithdrawal,'primary'),
        btn('Завершить с текущими результатами',()=>confirmClose('completed','Завершить проверочную')),
        btn('Сохранить незавершённой',()=>act({type:'unfinished',reason:'Исчерпан банк'},'saved')),
        btn('Меню учителя',()=>{view='gate';show();}),
        btn('Скачать проверочную в JSON',auditSnapshot)));
      return;
    }
    const remaining=a?readClock(a.clock):null;
    const ready=view==='ready';
    const current=remainingTime(s);
    const later=!a&&!ready&&nextDay(s);
    const saved=!a&&(s.state==='unfinished'||later);
    const nextLesson=()=>newLesson(s,bank,act);
    const resumeText=ready?'Вызвать первого ученика':saved?'Продолжить с паузы':a?'Продолжить ответ':'Продолжить вызов';
    const caption=ready?(delivery(s)==='call'?'Билет откроется только по Enter. ':'Билет откроется после команды учителя. ')+'Банк v'+bank.version+'.':
      (remaining?'Билет уже был показан. Остаток фазы «'+remaining.phase+'» — '+clockText(remaining.remainingMs)+'.':
        later?'На следующем уроке можно проверить состав и начать отсчёт заново.':
        saved?'Очередь и план сохранены. Для нового занятия выберите «Следующий урок».':'Очередь сохранена.')+
        (current===null?'':' Остаток опроса — '+clockText(current)+'.');
    const paused=s.state==='paused'&&!ready;
    const main=row(later&&btn('Следующий урок',nextLesson,'primary'),
      btn(resumeText,resume,later?'':'primary'),
      saved&&!later&&btn('Следующий урок',nextLesson),
      paused&&btn('Сохранить и закончить урок',saveLesson));
    const secondary=row(btn('Меню учителя',menuGate,'quiet'),btn('Полный экран',fullscreen,'quiet'),lock);
    mount(neutral(messages[view]??messages.pause,(a?.lastAnswer?'Последний ответ. ':'')+caption,
      h('div',{class:'end-actions'},main,secondary)));
  }
  function confirmWithdrawal() {
    modal('Продолжить текущий ответ?',muted('Подтвердите, что ученик может самостоятельно продолжить работу с прежним условием. Таймер возобновится с сохранённого остатка.'),(close)=>
      btn('Продолжить с текущим билетом',()=>{close();void act({type:'withdrawReplacement',confirmed:true},'ticket');},'primary'));
  }
  function changeView(next,command) {
    view=s.state==='completed'||s.state==='cancelled'?'done':
      s.state==='unfinished'&&['grade','correct','restoreGrade','defer'].includes(command.type)?'last':next;
    if (command.type==='undoSkip') lastMove='';
    if (s.state==='active'||command.type==='undo') {
      preventGradeUntil=performance.now()+debounce;
    }
    show();
  }
  async function commit(operation) {
    const {next,previous,nextView,command,observed}=operation;
    // Даже при долгой записи не менять текущий экран до завершения транзакции.
    const delay=setTimeout(()=>saving(true),250);
    try {
      const continuing=backgroundWrite(command.type)&&!error&&runningClock(next);
      s=await saveSession(db,next,previous);
      saving(false);
      pending=undefined;
      error=undefined;
      anchor=continuing?observed:performance.now();
      lastSaved=performance.now();
      if (continuing&&command.type==='toggleLast') {
        projected.setLast(currentAttempt(s).lastAnswer);
        projected.measure();
      }
      if (!continuing) changeView(nextView,command.type==='checkpoint'?{type:'restore'}:command);
      return true;
    } catch (e) {
      pending=operation;
      error=e;
      show();
      return false;
    } finally {clearTimeout(delay);}
  }
  function retry() {
    if (pending && !running) {
      runningType=pending.command.type;
      running=commit(pending).finally(()=>{running=undefined;runningType=undefined;});
    }
  }
  async function act(command,nextView=view) {
    if (error||queued||securityClosing&&command.type!=='pause') return false;
    if (running) {
      if (!backgroundWrite(runningType)) return false;
      const phase=s.state;
      queued=true;
      await running;
      queued=false;
      if (error||phase!==s.state||securityClosing&&command.type!=='pause') return false;
    }
    let next;
    const timestamp=performance.now();
    const previous=s.revision;
    try {
      next=transition(s,command,bank,{elapsed:runningClock(s)?elapsed():0});
      if (next===s) return true;
      next.lastOperation=uid();
    } catch(e) {
      const current=root.querySelector('[data-error]');
      if (current) current.replaceChildren(notice(e.message,'danger'));
      else if (command.type==='undo' && !s.results.length) return false;
      else if (projected) {
        const warning=notice(e.message,'danger');
        projected.node.querySelector('.controls').append(warning);
      }
      return false;
    }
    if (command.type==='replace'&&next.currentAttemptId===s.currentAttemptId&&!next.blocked) nextView=view;
    if (command.type!=='checkpoint') rememberPosition(command);
    runningType=command.type;
    running=commit({next,previous,nextView,command,observed:timestamp}).finally(()=>{running=undefined;runningType=undefined;});
    return running;
  }
  function rememberPosition(command) {
    if (command.type==='pause'&&projected) rememberedScroll=window.scrollY;
    if (command.type!=='pause'&&command.type!=='begin'&&command.type!=='extra') rememberedScroll=0;
  }
  function resume() {
    if (error||s.blocked||s.correction||!canContinue(s)) return;
    restoreScroll=!!currentAttempt(s);
    void act({type:'begin'},'ticket');
  }
  function mark(grade) {
    if (!projected || performance.now()<preventGradeUntil || queued || (running && !backgroundWrite(runningType))) return;
    preventGradeUntil=performance.now()+debounce;
    void act({type:'grade',grade},'ticket');
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) return;
      await document.documentElement.requestFullscreen();
    } catch {
      const node=notice('Полноэкранный режим недоступен. Билет можно читать и прокручивать в обычном окне.');
      const target=root.querySelector('.controls,.neutral-content,[data-error]');
      if (target&&!target.querySelector('.notice')) target.append(node);
    }
  }
  function replace(reason='interference') {
    void act({type:'replace',reason},'ticket');
  }
  function saveLesson() {
    if (s.state==='unfinished') {view='saved';show();return;}
    void act({type:'unfinished',reason:'Конец урока'},'saved');
  }
  function confirmClose(type,caption) {
    const finish=close=>btn(caption,()=>{close();void act({type,reason:'Решение учителя'},'done');},'danger');
    if (type==='cancelled') {
      modal(caption,muted('Проверочная останется в истории со статусом «Отменена».'),finish);
      return;
    }
    const {total,size,waiting}=lessonSummary(s);
    const body=h('div',{class:'close-facts'},
      h('strong',{class:'numeric'},'Опрошено '+total+' из '+size+' · В очереди '+waiting),
      currentAttempt(s)&&muted('Начатый ответ останется без отметки. Показанный билет уже использован.'),
      h('p',{},'После завершения продолжить эту проверочную будет нельзя.'));
    const dialog=modal(caption+'?',body,close=>[
      btn('Сохранить для продолжения',()=>{close();saveLesson();},'primary'),finish(close)
    ],'Назад');
    dialog.classList.add('close-work');
  }
  let menuSearch={};
  function menu() {
    const a=currentAttempt(s);
    const list=numberStudents(s.classSnapshot.students);
    const filter=studentFilter({groups:menuGroups,state:menuSearch,
      status:id=>s.queue.includes(id)?'waiting':s.attendance[id]});
    const names=studentLabels(list,'full',{includeShortMatches:true});
    const actions=h('div',{'data-error':''});
    const rows=h('div',{class:'list'},list.map((p)=>{
      const state=s.attendance[p.id];
      return h('div',{class:'row between'},h('div',{},names.get(p.id),' ',h('span',{class:'pill'},labels[state])),
        row(s.queue.includes(p.id)&&btn('Вызвать следующим',()=>act({type:'order',studentId:p.id},'admin'),'quiet'),
          ['waiting','deferred','answering'].includes(state)&&!s.correction&&btn('Ушёл',()=>act({type:'leave',studentId:p.id},'admin'),'quiet'),
          ['absent','left_ungraded','today'].includes(state)&&btn('Добавить в очередь',()=>act({type:'arrive',studentId:p.id},'admin'),'quiet')));
    }));
    filter.bind(list,rows.children);
    const correction=s.correction && card(h('h2',{},'Исправление оценки'),
      h('strong',{},names.get(s.currentStudentId)),
      row(muted('Прежняя отметка — '+s.correction.prior),
        btn('Вернуть прежнюю отметку',()=>act({type:'restoreGrade'},'ticket'))),
      field('Причина исправления',input('Исправление ошибочной отметки',{id:'correction-reason'})),
      row(...[2,3,4,5].map((grade)=>btn('Поставить '+grade,()=>act({type:'correct',grade,studentId:s.currentStudentId,
        reason:document.querySelector('#correction-reason').value},'ticket'))),
      btn('Выдать новый билет',()=>act({type:'retryAnswer'},'ticket'),'',{
        disabled:s.blocked||remainingTime(s)===0||s.usedTicketIds.length>=bank.tickets.length})));
    const replacement=select(Object.entries(causes),'interference');
    const expired=remainingTime(s)===0;
    const seconds=input('15',{type:'number',min:1,max:300});
    const reason=input('',{maxlength:200});
    return h('main',{class:'container',id:'main'},heading('Меню учителя',s.classSnapshot.name+' · '+s.title,
      btn('К нейтральному экрану',()=>{view='pause';show();}),!s.correction&&!s.blocked&&!s.stop&&btn('Возобновить',resume,'primary')),
      actions,h('div',{class:'row between'},h('strong',{},deliveryText(s)+' · '+lessonProgress(s)),saveStatus),card(privacyWarning(),row(
        btn('Сохранить и закончить урок',saveLesson,'primary'),
        btn('Завершить с текущими результатами',()=>confirmClose('completed','Завершить проверочную'),'',{disabled:!!s.correction}),
        btn('Отменить проверочную',()=>confirmClose('cancelled','Отменить проверочную'),'danger',{disabled:!!s.correction}),
        !!lastGrade(s)&&!s.correction&&!s.blocked&&btn('Отменить последнюю отметку',()=>act({type:'undo'},'admin')),
        btn('Скачать проверочную в JSON',auditSnapshot),security&&lockButton(security))),
      correction,a&&!s.blocked&&h('div',{class:'grid'},
        card(h('h2',{},'Текущий ответ'),field('Причина замены',replacement),
          row(expired?notice('Время опроса закончилось. Завершите текущий ответ.'):btn('Заменить билет',()=>void replacePaused(replacement.value),'primary'),
            btn('Отложить ответ',()=>act({type:'defer'},'admin')))),
        card(h('h2',{},'Дополнительное время'),field('Секунды',seconds),field('Обоснование',reason),
          btn('Добавить время',()=>act({type:'extra',seconds:seconds.valueAsNumber,reason:reason.value},'admin')))),
      card(h('h2',{},'Посещаемость и очередь'),filter.node,rows));
  }
  async function replacePaused(reason) { await act({type:'replace',reason,fromPause:true},'ticket'); }
  function hotkey(event) {
    if (event.defaultPrevented||securityClosing||view==='saved'||focusedEditor()||document.querySelector('dialog[open]')||view==='admin'||error) return;
    const live=runningClock(s);
    const calling=s.state==='calling';
    const code=event.code||event.key;
    const enter=code==='Enter'||code==='NumpadEnter';
    const backspace=code==='Backspace'&&!event.altKey&&!event.ctrlKey&&!event.metaKey;
    if (backspace) event.preventDefault();
    if (event.repeat||held.has(code)||queued||(running&&!backgroundWrite(runningType))) {
      if (enter||code==='Space') event.preventDefault();
      return;
    }
    const focused=document.activeElement;
    if ((enter||code==='Space')&&focused?.matches('button,a')) {
      if (enter&&!event.altKey&&!event.ctrlKey&&!event.metaKey) {
        held.add(code);
        event.preventDefault();
        focused.click();
      }
      return;
    }
    const digit=/^(?:Digit|Numpad)?([2-5])$/.exec(code);
    let command;
    if ((event.ctrlKey||event.metaKey)&&code==='KeyZ'&&(view==='last'||s.state!=='unfinished'&&(live||s.stop||view==='pause'||view==='done'))&&!s.blocked&&!s.correction&&view!=='blank'&&view!=='gate'&&view!=='saved') command=()=>{if (lastGrade(s)) void act({type:'undo'},'pause');};
    else if (event.ctrlKey||event.metaKey||event.altKey||view==='last') return;
    else if (calling&&enter) command=()=>act({type:'open'});
    else if (calling&&code==='KeyA') command=()=>move('absent');
    else if (calling&&(code==='KeyD'||code==='KeyN')) command=()=>move('today');
    else if (backspace&&s.lastSkip) {
      const undo=root.querySelector('button[aria-keyshortcuts="Backspace"]:enabled');
      if (undo) command=()=>undo.click();
    }
    else if (digit&&projected) command=()=>mark(+digit[1]);
    else if (code==='KeyL'&&projected) command=()=>act({type:'toggleLast'});
    else if (code==='KeyR'&&projected) command=()=>replace();
    else if (code==='KeyS'&&live) command=()=>move('postpone');
    else if (code==='Space'&&(live||['pause','restored'].includes(view))&&!s.stop&&!s.correction&&!s.blocked) {
      if (!projected && document.activeElement?.matches('button,a')) return;
      command=()=>live?act({type:'pause',reason:'Пробел'},'pause'):
        !currentAttempt(s)&&nextDay(s)?newLesson(s,bank,act):resume();
    } else if (code==='KeyB'&&canContinue(s)) command=()=>{
      if(live) return act({type:'pause',reason:'Скрытие экрана'},'blank');
      view=view==='blank'?'pause':'blank';show();
    };
    else if (code==='Escape'&&canContinue(s)) command=()=>{
      if(live) return act({type:'pause',reason:'Escape'},'gate');
      view='gate';show();
    };
    else if (code==='KeyF') command=fullscreen;
    if (command) {
      held.add(code);
      event.preventDefault();
      command();
    }
  }
  root.addEventListener('click',event=>{
    if (event.detail>1&&event.target.closest('button')) {
      event.preventDefault();
      event.stopPropagation();
    }
  },true);
  document.addEventListener('keydown',hotkey);
  document.addEventListener('keyup',(e)=>held.delete(e.code||e.key));
  window.addEventListener('blur',()=>held.clear());
  document.addEventListener('fullscreenchange',()=>{
    if (document.fullscreenElement) fullscreenEntered=true;
    else if (fullscreenEntered && runningClock(s)) void act({type:'pause',reason:'Выход из полноэкранного режима'},'gate');
    projected?.measure();
  });
  window.addEventListener('resize',()=>projected?.measure());
  function checkpoint() {
    if (!securityClosing&&!error&&!running&&!queued&&runningClock(s)) void act({type:'checkpoint'},'ticket');
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint();});
  window.addEventListener('pagehide',checkpoint);
  setInterval(()=>{
    if (!runningClock(s)||error) return;
    const a=currentAttempt(s);
    if (a&&projected) projected.update(tick(a.clock,elapsed()));
    updateBudget();
    if (performance.now()-lastSaved>=950||(!a&&remainingTime(s,elapsed())===0)) checkpoint();
  },125);
  if (runningClock(s)) {
    anchor=performance.now();
    const next=transition(s,{type:'recover'},bank);
    next.lastOperation=uid();
    await commit({next,previous:s.revision,nextView:'restored',command:{type:'recover'},observed:anchor});
  } else show();
}
