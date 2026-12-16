import {h,btn,link,row,card,heading,field,input,select,notice,muted,modal,labels} from './ui.js';
import {saveSession,getOne} from './storage.js';
import {currentAttempt,canContinue,causes,transition,uid} from './session.js';
import {projector,neutral,privacyWarning} from './projector.js';
import {tick,readClock,clockText} from './timer.js';
import {backup,download} from './results.js';
import {studentLabels} from './student-names.js';
import {lockButton} from './security-ui.js';

const debounce=420;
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

export async function assessmentPage(root,db,initial,bank,security) {
  if (!bank) {root.replaceChildren(neutral('Снимок банка недоступен','Восстановите сеанс из резервной копии.',link('История',historyUrl(initial.id))));return;}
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
  let view=s.state==='draft'?'ready':s.state==='unfinished'||s.state==='active'||s.state==='paused'?'restored':'done';
  let anchor=performance.now();
  let projected;
  let error;
  let pending;
  let running;
  let runningType;
  let queued=false;
  let lastSaved=anchor;
  let preventGradeUntil=0;
  let fullscreenEntered=false;
  let rememberedScroll=0;
  let restoreScroll=false;
  let securityClosing=false;
  const held=new Set();

  security?.prepare(async ()=>{
    securityClosing=true;
    await running;
    if (s.state==='active'&&!error) await act({type:'pause',reason:'Блокировка приложения'},'pause');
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
    root.replaceChildren(node);
    if (!restoreScroll) window.scrollTo(0,0);
    focusScreen();
  }
  function show() {
    projected=null;
    if (error) {
      mount(neutral('Не удалось сохранить данные',error.message,
        pending&&btn('Повторить сохранение',retry,'primary'),
        btn('Скачать сохранённый снимок',auditSnapshot),
        btn('Перезагрузить',()=>location.reload())));
      return;
    }
    if (view==='admin') {mount(menu());return;}
    if (s.blocked && !['saved','gate','blank'].includes(view) && canContinue(s)) view='exhausted';
    if (view==='ticket' && s.state==='active' && currentAttempt(s)) {
      projected=projector(s,bank,{pause:()=>act({type:'pause',reason:'Пауза'},'pause'),replace:()=>replace(),defer:()=>act({type:'defer'},'ticket'),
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
    if (s.correction && !s.blocked) {
      mount(neutral(messages.correction,'Последняя отметка отменена. Для исправления откройте меню учителя после отключения проектора.',
        btn('К предупреждению',()=>{view='gate';show();},'primary')));
      return;
    }
    if (view==='done'||!canContinue(s)||view==='saved') {
      mount(neutral(view==='saved'?messages.saved:s.state==='cancelled'?'Проверочная отменена':messages.done,
        'Перед открытием ведомости отключите или погасите проектор.',
        link('Открыть ведомость',historyUrl(s.id),'primary'),link('На главную','./index.html')));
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
        btn('Скачать сеанс JSON',auditSnapshot)));
      return;
    }
    const remaining=a?readClock(a.clock):null;
    const caption=view==='ready'?'Билет откроется после команды учителя. Банк v'+bank.version+'.':
      remaining?'Билет сохранён. Остаток фазы «'+remaining.phase+'» — '+clockText(remaining.remainingMs)+'.':
        'Очередь и выданные билеты сохранены.';
    mount(neutral(view==='blank'?messages.pause:messages[view]??messages.pause,
      view==='blank'?null:caption,
      view==='blank'?btn('Вернуть экран',()=>{view='pause';show();},'primary'):
        btn(view==='ready'?'Вызвать первого ученика':'Продолжить ответ',()=>resume(),'primary'),
      view!=='blank'&&btn('Меню учителя',()=>{view='gate';show();}),
      view!=='blank'&&btn('Полный экран',fullscreen),security&&lockButton(security)));
  }
  function confirmWithdrawal() {
    modal('Продолжить текущий ответ?',muted('Подтвердите, что ученик может самостоятельно продолжить работу с прежним условием. Таймер возобновится с сохранённого остатка.'),(close)=>
      btn('Продолжить с текущим билетом',()=>{close();void act({type:'withdrawReplacement',confirmed:true},'ticket');},'primary'));
  }
  function changeView(next,command) {
    if (command.type==='checkpoint') return;
    view=s.state==='completed'||s.state==='cancelled'?'done':next;
    if (command.type==='grade'||command.type==='correct'||command.type==='begin'||command.type==='undo'||command.type==='replace'||command.type==='withdrawReplacement') {
      preventGradeUntil=performance.now()+debounce;
    }
    show();
  }
  async function commit(operation) {
    const {next,previous,nextView,command,observed}=operation;
    try {
      s=await saveSession(db,next,previous);
      pending=undefined;
      error=undefined;
      anchor=command.type==='checkpoint' && projected?observed:performance.now();
      lastSaved=performance.now();
      if (command.type!=='checkpoint'||!projected) changeView(command.type==='checkpoint'?'ticket':nextView,{type:command.type==='checkpoint'?'begin':command.type});
      return true;
    } catch (e) {
      pending=operation;
      error=e;
      show();
      return false;
    }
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
      if (runningType!=='checkpoint') return false;
      queued=true;
      await running;
      queued=false;
      if (error||securityClosing&&command.type!=='pause') return false;
    }
    let next;
    const timestamp=performance.now();
    const previous=s.revision;
    try {
      next=transition(s,command,bank,{elapsed:s.state==='active'?elapsed():0});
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
    if (!projected || performance.now()<preventGradeUntil || queued || (running && runningType!=='checkpoint')) return;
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
  function confirmClose(type,caption) {
    modal(caption,muted(type==='cancelled'?'Сеанс останется в истории со статусом «Отменена».':'Оставшиеся ученики сохранятся без отметок.'),(close)=>
      btn(caption,()=>{close();void act({type,reason:'Решение учителя'},'done');},type==='cancelled'?'danger':'primary'));
  }
  function menu() {
    const a=currentAttempt(s);
    const list=s.classSnapshot.students;
    const names=studentLabels(list,'full',{includeShortMatches:true});
    const actions=h('div',{'data-error':''});
    const rows=h('div',{class:'list'},list.map((p)=>{
      const state=s.attendance[p.id];
      return h('div',{class:'row between'},h('div',{},names.get(p.id),' ',h('span',{class:'pill'},labels[state])),
        row(s.queue.includes(p.id)&&btn('Вызвать следующим',()=>act({type:'order',studentId:p.id},'admin'),'quiet'),
          ['waiting','deferred','answering'].includes(state)&&!s.correction&&btn('Ушёл',()=>act({type:'leave',studentId:p.id},'admin'),'quiet'),
          ['absent','left_ungraded'].includes(state)&&btn('Добавить в очередь',()=>act({type:'arrive',studentId:p.id},'admin'),'quiet')));
    }));
    const correction=s.correction && card(h('h2',{},'Исправление оценки'),
      muted(names.get(s.currentStudentId)??''),
      field('Причина исправления',input('Исправление ошибочной отметки',{id:'correction-reason'})),
      row(...[2,3,4,5].map((grade)=>btn('Поставить '+grade,()=>act({type:'correct',grade,studentId:s.currentStudentId,
        reason:document.querySelector('#correction-reason').value},'ticket'))),
      btn('Выдать новый билет',()=>act({type:'retryAnswer'},'ticket'))));
    const replacement=select(Object.entries(causes),'interference');
    const seconds=input('15',{type:'number',min:1,max:300});
    const reason=input('',{maxlength:200});
    return h('main',{class:'container',id:'main'},heading('Меню учителя',s.classSnapshot.name+' · '+s.title,
      btn('К нейтральному экрану',()=>{view='pause';show();}),!s.correction&&!s.blocked&&btn('Возобновить',resume,'primary')),
      actions,card(privacyWarning(),row(
        btn('Сохранить и закончить урок',()=>act({type:'unfinished',reason:'Конец урока'},'saved'),'primary'),
        btn('Завершить с текущими результатами',()=>confirmClose('completed','Завершить проверочную')),
        btn('Отменить проверочную',()=>confirmClose('cancelled','Отменить проверочную'),'danger'),
        s.results.some((r)=>r.supersededAt===null)&&!s.correction&&btn('Отменить последнюю отметку',()=>act({type:'undo'},'admin')),
        btn('Скачать сеанс JSON',auditSnapshot),security&&lockButton(security))),
      correction,a&&!s.blocked&&h('div',{class:'grid'},
        card(h('h2',{},'Текущий ответ'),field('Причина замены',replacement),
          row(btn('Заменить билет',()=>void replacePaused(replacement.value),'primary'),
            btn('Отложить ответ',()=>act({type:'defer'},'admin')))),
        card(h('h2',{},'Дополнительное время'),field('Секунды',seconds),field('Обоснование',reason),
          btn('Добавить время',()=>act({type:'extra',seconds:seconds.valueAsNumber,reason:reason.value},'admin')))),
      card(h('h2',{},'Посещаемость и очередь'),rows));
  }
  async function replacePaused(reason) { await act({type:'replace',reason,fromPause:true},'ticket'); }
  function hotkey(event) {
    if (securityClosing||event.repeat||focusedEditor()||document.querySelector('dialog[open]')||view==='admin'||error) return;
    const code=event.code||event.key;
    if (held.has(code)) return;
    const digit=/^(?:Digit|Numpad)?([2-5])$/.exec(code);
    let command;
    if ((event.ctrlKey||event.metaKey)&&code==='KeyZ'&&(projected||view==='pause'||view==='done')) command=()=>act({type:'undo'},'pause');
    else if (event.ctrlKey||event.metaKey||event.altKey) return;
    else if (digit&&projected) command=()=>mark(+digit[1]);
    else if (code==='KeyR'&&projected) command=()=>replace();
    else if (code==='KeyS'&&projected) command=()=>act({type:'defer'},'ticket');
    else if (code==='Space'&&(projected||['pause','restored'].includes(view))&&!s.correction&&!s.blocked) {
      if (!projected && document.activeElement?.matches('button,a')) return;
      command=()=>projected?act({type:'pause',reason:'Пробел'},'pause'):resume();
    } else if (code==='KeyB'&&canContinue(s)) command=()=>{
      if(projected) return act({type:'pause',reason:'Скрытие экрана'},'blank');
      view=view==='blank'?'pause':'blank';show();
    };
    else if (code==='Escape'&&canContinue(s)) command=()=>{
      if(projected) return act({type:'pause',reason:'Escape'},'gate');
      view='gate';show();
    };
    else if (code==='KeyF') command=fullscreen;
    if (command) {
      held.add(code);
      event.preventDefault();
      command();
    }
  }
  document.addEventListener('keydown',hotkey);
  document.addEventListener('keyup',(e)=>held.delete(e.code||e.key));
  window.addEventListener('blur',()=>held.clear());
  document.addEventListener('fullscreenchange',()=>{
    if (document.fullscreenElement) fullscreenEntered=true;
    else if (fullscreenEntered && projected) void act({type:'pause',reason:'Выход из полноэкранного режима'},'gate');
    projected?.measure();
  });
  window.addEventListener('resize',()=>projected?.measure());
  function checkpoint() {
    if (!securityClosing&&projected&&!error&&!running&&!queued&&s.state==='active') void act({type:'checkpoint'},'ticket');
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint();});
  window.addEventListener('pagehide',checkpoint);
  setInterval(()=>{
    if (!projected||error) return;
    const a=currentAttempt(s);
    if (!a) return;
    projected.update(tick(a.clock,elapsed()));
    if (performance.now()-lastSaved>=950 && a.clock.spent<a.clock.reading+a.clock.answer+a.clock.extra) checkpoint();
  },125);
  if (s.state==='active') {
    anchor=performance.now();
    const next=transition(s,{type:'recover'},bank);
    next.lastOperation=uid();
    await commit({next,previous:s.revision,nextView:'restored',command:{type:'recover'},observed:anchor});
  } else show();
}
