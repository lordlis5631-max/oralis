import {reviewTarget,scoreMarks,setReview} from './oge9-review.js';
import {editReview} from './oge9-review-ui.js';
import {h,btn,link,row,card,heading,field,input,select,labels,muted,notice,modal,formatDate,today} from './ui.js';
import {causes,recoverableGrade,canContinue,transition,uid,isLive} from './session.js';
import {deleteSession,saveSession,getOne,localGet,localSet,readAll} from './storage.js';
import {publicBankFile} from './bank.js';
import {contextCaption,literatureSubject,sessionContext} from './bank-context.js';
import {segment,countSegment,lessonProgress,deliveryText} from './lesson.js';
import {lessonFields,historyClasses,filterHistory,calculate,rowsFor,gradeSheet,csv,tables,resultsCsv,backup,download} from './results.js';
import {studentButton} from './student-history-ui.js';
import {journalPage,correctionNotice} from './journal-ui.js';
import {xlsx,writeWorkbook} from './workbook.js';

const describe=(context)=>contextCaption(context)+' · v'+context.version+' · '+context.reading+' + '+context.answer+' с';

export function historyList(sessions,banks=[],deleteEntry) {
  const byKey=new Map(banks.map((bank)=>[bank.key,bank]));
  const sorted=[...sessions].sort((a,b)=>b.updatedAt-a.updatedAt);
  return sorted.length?h('div',{class:'history-list'},sorted.map((s)=>h('article',{class:'history-item'},
    h('div',{},h('h3',{},s.classSnapshot.name+' · '+s.title),
      h('p',{class:'muted small'},formatDate(s.date)+' · '+describe(sessionContext(s,byKey.get(s.bankKey)))),
      h('p',{class:'small'},deliveryText(s)+' · '+lessonProgress(s))),
    h('span',{class:'pill '+(s.state==='completed'?'success':canContinue(s)?'warning':'')},labels[s.state]),
    row(link('Ведомость','./history.html?id='+encodeURIComponent(s.id),'quiet'),deleteEntry&&
      actionMenu('Проверочная '+s.classSnapshot.name+' · '+s.title,btn('Удалить проверочную',()=>deleteEntry(s),'danger')))))):
    muted('Проверочных пока нет.');
}
function actionMenu(label,...actions) {
  return h('details',{class:'result-actions'},h('summary',{'aria-label':'Действия · '+label},'Действия'),
    h('div',{class:'result-actions-list'},actions));
}

function transferWarning(session,studentId) {
  const marked=session.results.some(r=>r.inJournal&&(!studentId||r.studentId===studentId));
  return marked&&notice('Перенос в журнал уже отмечен. Изменения в электронный журнал нужно внести вручную.');
}

function confirmSessionDeletion(db,session,after) {
  const title=session.classSnapshot.name+' · '+session.title+' · '+formatDate(session.date);
  const message=h('div',{'aria-live':'polite'});
  const confirm=btn('Удалить проверочную окончательно',async ()=>{
    confirm.disabled=true;
    const remove=()=>deleteSession(db,session.id,session.revision);
    try {
      if (isLive(session)&&navigator.locks) await navigator.locks.request('oralis-assessment',{ifAvailable:true},async (lock)=>{
        if (!lock) throw new Error('Закройте вкладку проведения и повторите удаление.');
        await remove();
      });
      else await remove();
      dialog.close();
      after(session.id);
    } catch (e) {message.replaceChildren(notice(e.message,'danger'));}
    finally {confirm.disabled=false;}
  },'danger');
  const dialog=modal('Удалить проверочную?',h('div',{class:'stack'},h('strong',{},title),transferWarning(session),
    muted('Будут удалены ведомость, оценки и попытки этой проверочной. Действие необратимо.'),message),()=>confirm);
}

const number=new Intl.NumberFormat('ru',{maximumFractionDigits:2});
const percent=new Intl.NumberFormat('ru',{style:'percent',maximumFractionDigits:1});
const empty='Нет данных';
const metric=(title,value,note)=>h('div',{class:'metric'},h('span',{},title),h('strong',{},value),h('small',{},note));
const fmt=(value,format=number)=>value===null?empty:format.format(value);

function archive(db,data) {
  let entries=data.sessions;
  const listing=card();
  const corrections=h('div');
  const status=h('div',{'aria-live':'polite'});
  const banks=new Map(data.banks.map(bank=>[bank.key,bank]));
  const subjectOf=s=>banks.get(s.bankKey)?.subject??sessionContext(s).subject;
  const subjects=[...new Set(entries.map(subjectOf))].sort((a,b)=>a.localeCompare(b,'ru'));
  const saved=history.state?.oralisArchive??{};
  const group=select([['','Все классы'],...historyClasses(entries,data.classes)],saved.classId,change,{id:'history-class'});
  const subject=select([['','Все предметы'],...subjects.map(name=>[name,name])],saved.subject,change,{id:'history-subject'});
  const from=input(saved.from,{type:'date',id:'history-from',oninput:change});
  const to=input(saved.to,{type:'date',id:'history-to',oninput:change});
  const reset=btn('Сбросить',()=>{
    group.value=subject.value=from.value=to.value='';
    change();
    group.focus();
  },'quiet');
  const tally=h('span',{class:'small muted numeric',role:'status'});
  const filters=h('div',{class:'archive-filters'},
    field('Класс',group),h('div',{class:'history-subject'},field('Предмет',subject)),
    field('Дата с',from),field('Дата по',to),h('div',{class:'row'},tally,reset));

  function change() {
    status.replaceChildren();
    draw();
  }
  function draw() {
    const options={classId:group.value,subject:subject.value,from:from.value,to:to.value};
    const invalid=from.validity.badInput||to.validity.badInput;
    const reversed=from.value&&to.value&&from.value>to.value;
    const active=invalid||Object.values(options).some(Boolean);
    reset.hidden=tally.hidden=!active;
    if (invalid||reversed) {
      tally.textContent='';
      listing.replaceChildren(notice(invalid?'Укажите полную дату.':'Дата начала периода позже даты окончания.'));
      return;
    }
    // Восстановить выбор при возврате из ведомости, не добавляя данные в адрес страницы.
    try {history.replaceState({...history.state,oralisArchive:options},'');}
    catch { /* Фильтры работают и при запрете записи истории браузера. */ }
    const matches=filterHistory(entries,options,subjectOf);
    tally.textContent=matches.length+' из '+entries.length;
    listing.replaceChildren(matches.length?historyList(matches,data.banks,remove):
      muted(active?'По выбранным условиям проверочных нет.':'Проверочных пока нет.'));
  }
  function warnings() {
    const alert=correctionNotice(entries);
    corrections.hidden=!alert;
    corrections.replaceChildren(...(alert?[alert]:[]));
  }
  function remove(session) {
    confirmSessionDeletion(db,session,id=>{
      entries=entries.filter(item=>item.id!==id);
      warnings();
      draw();
      status.replaceChildren(notice('Проверочная удалена из истории.','success'));
    });
  }
  draw();
  warnings();
  return [heading('История проверочных','Архив',link('Для журнала','./history.html?journal=1'),link('Новая проверочная','./assessment.html','primary')),
    corrections,filters,status,listing];
}

export function historyPage(db,data,id) {
  const journal=new URLSearchParams(location.search).get('journal');
  if (!id&&journal) return journalPage(db,data,journal);
  let s=data.sessions.find((item)=>item.id===id);
  if (!s) return archive(db,data);
  const bank=data.banks.find((b)=>b.key===s.bankKey);
  if (!bank) return [heading('Ведомость','История'),notice('Снимок банка недоступен. Восстановите сеанс из резервной копии.','danger')];
  let order='name';
  let compact=localGet('history-density')==='compact';
  let writing=false;
  const root=h('div',{class:'stack'});
  const error=h('div',{'aria-live':'polite'});
  const search=input('',{type:'search',placeholder:'Фамилия, имя или №'});
  const period=select([['all','Вся проверочная'],['graded','Только с оценками'],['today','Сегодня'],
    ...(segment(s)?[['latest','Последний отрезок']]:[]),['date','Выбрать дату']],'all',drawRows,{id:'grade-period'});
  const date=input(today(),{type:'date',id:'grade-date',oninput:drawRows});
  const dayField=field('Дата ответа',date);
  const selection=h('p',{class:'small muted','aria-live':'polite'});
  const selectedPeriod=()=>period.value==='today'?today():period.value==='date'?date.value:period.value;
  const subset=()=>period.value!=='all'||!!search.value.trim();
  const table=h('div',{class:'table-scroll results-table',tabindex:'0','aria-label':'Таблица результатов'});
  search.addEventListener('input',drawRows);
  function drawRows() {
    dayField.hidden=period.value!=='date';
    const rows=rowsFor(s,bank,order,search.value,selectedPeriod());
    selection.hidden=!subset();
    selection.textContent='Строк в выборке — '+rows.length+'. XLSX и CSV — по выборке. JSON и сводка — вся работа.';
    table.scrollTop=0;
    const getNumber=(attempt)=>bank.tickets.find((t)=>t.id===attempt.ticketId)?.number??'';
    const columns=compact?['ФИ','Отметка']:['ФИ','Отметка','Статус','Билет','Вызов','Ответ, с','Замены','Подробности'];
    table.replaceChildren(h('table',{},
      h('thead',{},h('tr',{},columns.map((name)=>h('th',{scope:'col'},name)))),
      h('tbody',{},rows.map((r)=>{
        const prior=recoverableGrade(s,r.student.id);
        const target=reviewTarget(s,bank,r.result);
        const review=target?.review;
        const detail=target&&btn(target.pending?'Сверить разбор':review?'Изменить разбор':'Разобрать ответ',
          ()=>editReview(r,target,(marks,close,message)=>updateResult(
            {type:'review',resultId:r.result.id,studentId:r.student.id,marks},close,message)),
          'quiet',{'data-review':r.student.id});
        const status=review&&h('span',{class:'small muted review-status'},
          target.pending?'Сверить разбор':'Разобрано '+scoreMarks(review.marks).checked+'/6');
        const actions=s.state==='completed'?actionMenu(r.name,detail,
          !prior&&btn('Исправить отметку',()=>correct(r),'quiet',{disabled:!r.result}),
          btn('Аннулировать ответ',()=>confirmResultChange(r,'annulResult'),'',{disabled:!r.result}),
          btn('Удалить результат',()=>confirmResultChange(r,'purgeResult'),'danger',{disabled:!r.attempts.length})):detail?actionMenu(r.name,detail):null;
        const details=r.attempts.length?h('details',{class:'result-attempts'},
          h('summary',{},'Попытки ('+r.attempts.length+')'),
          r.result&&h('p',{},(r.day?'Ответ '+formatDate(r.day):'Дата ответа неизвестна')+
            (r.part?' · Отрезок '+r.part:'')+(r.corrected?' · Исправлено '+formatDate(r.corrected):'')),
          h('ul',{},r.attempts.map((a)=>h('li',{},getNumber(a)+' · '+(labels[a.status]??a.status)+
            (causes[a.reason]?' · '+causes[a.reason]:'')))),
          s.events.filter((e)=>e.studentId===r.student.id&&['undo','grade','result_annulled'].includes(e.type)&&e.prior!=null)
            .map((e)=>h('p',{class:'small'},e.type==='result_annulled'?'Ответ аннулирован · прежняя отметка '+e.prior:
              e.type==='undo'?'Отмена отметки '+e.prior:e.prior+' → '+e.value+' · '+e.reason)),
          s.state!=='completed'&&r.result&&btn('Исправить отметку',()=>correct(r),'quiet')):null;
        const mark=h('td',{class:'grade'},prior?btn('Восстановить',()=>restore(r,prior),'quiet'):r.result?.grade??'');
        const person=studentButton(db,s.classId,s.classSnapshot.name,r.student,r.name);
        const rowProps={'data-result-row':r.student.id};
        return compact?
          h('tr',rowProps,h('td',{class:'compact-person'},h('div',{},person),
            h('div',{class:'compact-person-meta'},h('span',{class:'muted small'},labels[r.status]),details,status,actions)),mark):
          h('tr',rowProps,h('td',{},person),mark,h('td',{},labels[r.status]),h('td',{class:'numeric'},r.number??''),
            h('td',{},r.position??''),h('td',{},r.seconds??''),h('td',{},r.replacements),h('td',{},details,status,actions));
      }))));
    if (!rows.length) table.append(muted(period.value==='date'&&!date.value?'Выберите дату ответа.':'По запросу ничего не найдено.'));
  }
  async function updateResult(command,close,message,confirmation) {
    if (writing) return;
    writing=true;
    try {
      const review=command.type==='review';
      const next=review?setReview(s,bank,command.resultId,command.marks):transition(s,command,bank);
      next.lastOperation=uid();
      s=await saveSession(db,next,s.revision);
      close();
      if (review) {
        const top=table.scrollTop,left=table.scrollLeft;
        drawRows();
        table.scrollTo(left,top);
        const item=[...table.querySelectorAll('[data-result-row]')].find(el=>el.dataset.resultRow===command.studentId);
        item?.querySelector('.result-actions summary')?.focus({preventScroll:true});
        return;
      }
      render();
      error.replaceChildren(notice(confirmation,'success'));
    } catch(e){message.replaceChildren(notice(e.message,'danger'));}
    finally {writing=false;}
  }
  function restore(rowData,prior) {
    const message=h('div');
    modal('Восстановить отметку?',h('div',{class:'stack'},h('strong',{},rowData.name),
      muted('Прежняя отметка — '+prior.grade+'. Исправление не было завершено. В ведомость вернётся результат исходного ответа.'),message),
      close=>btn('Восстановить отметку',()=>updateResult({type:'recoverGrade',studentId:rowData.student.id},
        close,message,'Отметка восстановлена.'),'primary'));
  }
  function confirmResultChange(rowData,type) {
    const purge=type==='purgeResult';
    const title=purge?'Удалить индивидуальный результат?':'Аннулировать ответ?';
    const pupil=s.classSnapshot.name+' · '+s.title+' · '+formatDate(s.date)+' · '+rowData.name;
    const message=h('div',{'aria-live':'polite'});
    modal(title,h('div',{class:'stack'},h('strong',{},pupil),transferWarning(s,rowData.student.id),muted(purge?
      'В этой проверочной будут удалены отметки, все попытки ученика и связанные записи. Действие необратимо.':
      'Отметка перестанет учитываться в ведомости и статистике. История попытки сохранится.'),message),(close)=>
      btn(purge?'Удалить результат окончательно':'Подтвердить аннулирование',()=>
        updateResult({type,studentId:rowData.student.id},close,message,purge?'Результат удалён.':'Ответ аннулирован.'),
      purge?'danger':'primary'));
  }
  function correct(rowData) {
    if (s.correction) {
      error.replaceChildren(notice('Сначала закончите исправление в меню учителя.'));
      return;
    }
    if (isLive(s)) {
      error.replaceChildren(notice('Сохраните проверочную как незавершённую, прежде чем исправлять оценки в ведомости.'));
      return;
    }
    const selected=select([2,3,4,5].map((n)=>[String(n),String(n)]),String(rowData.result.grade));
    const reason=input('',{maxlength:200,placeholder:'Например, ошибка ввода'});
    const message=h('div');
    modal('Исправить отметку',h('div',{class:'stack'},h('strong',{},rowData.name),
      muted('Текущая отметка '+rowData.result.grade+'. Изменение сохранится в истории.'),
      transferWarning(s,rowData.student.id),field('Новая отметка',selected),field('Причина',reason),message),(close)=>
        btn('Подтвердить изменение',()=>updateResult({type:'correct',studentId:rowData.student.id,
          grade:+selected.value,reason:reason.value},close,message,'Отметка изменена.'),'primary'));
  }
  async function exportAs(format) {
    try {
      const records=format==='json'?await readAll(db,['classes','sessions']):null;
      const current=records?records.sessions.find((item)=>item.id===s.id):await getOne(db,'sessions',s.id);
      if (!current || current.bankKey!==bank.key) throw new Error('Ведомость изменилась. Откройте её заново.');
      if (records) {
        const roster=records.classes.find((c)=>c.id===current.classId);
        download(JSON.stringify(await backup({classes:roster?[roster]:[],sessions:[current],banks:[bank]},'oralis-session'),null,2),
          'oralis-session.json','application/json');
      } else if (subset()) {
        if (current.revision!==s.revision) throw new Error('Ведомость изменилась. Обновите страницу.');
        const rows=rowsFor(current,bank,order,search.value,selectedPeriod());
        if (!rows.length) throw new Error('В выборке нет строк для выгрузки.');
        const sheet=gradeSheet(rows);
        if (format==='csv') download(csv(sheet),'oralis-vyborka.csv','text/csv;charset=utf-8');
        else download(writeWorkbook(await xlsx(),{'Ведомость':sheet}),'oralis-vyborka.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const sheets=tables(current,bank,order);
        if (format==='csv') download(resultsCsv(current,bank,sheets.Ведомость),'oralis-vedomost.csv','text/csv;charset=utf-8');
        else download(writeWorkbook(await xlsx(),sheets),'oralis-vedomost.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
    } catch (e) {error.replaceChildren(notice('Экспорт не выполнен. '+e.message,'danger'));}
  }
  async function exportBank() {
    try {
      const work=bank.subject===literatureSubject?bank.id.replace(/[^\w-]/g,'_')+'-':'';
      download(JSON.stringify(await publicBankFile(bank),null,2),'oralis-bank-'+work+'v'+bank.version+'.json','application/json');
    } catch (e) {error.replaceChildren(notice('Файл банка не создан. '+e.message,'danger'));}
  }
  function render(focusMode=false) {
    const m=calculate(s);
    root.classList.toggle('history-compact',compact);
    const density=btn(compact?'Полная ведомость':'Компактная ведомость',()=>{
      compact=!compact;
      localSet('history-density',compact?'compact':'full');
      render(true);
    },'',{'aria-pressed':String(compact)});
    const exports=row(...['xlsx','csv','json'].map((format)=>btn(format.toUpperCase(),()=>exportAs(format),format==='xlsx'?'primary':'')),
      btn('Скачать банк для ключей',exportBank,'quiet'));
    root.replaceChildren(heading(s.classSnapshot.name+' · '+s.title,formatDate(s.date)+' · '+describe(sessionContext(s,bank)),
      canContinue(s)&&link('Продолжить','./assessment.html?id='+encodeURIComponent(s.id),'primary'),link('Все проверочные','./history.html'),
      actionMenu('Проверочная '+s.title,btn('Удалить проверочную',()=>confirmSessionDeletion(db,s,()=>location.assign('./history.html')),'danger'))),
      row(h('span',{class:'pill '+(s.state==='completed'?'success':'')},labels[s.state])),error,
      correctionNotice([s])??'',
      s.correction?notice('Исправление не закончено. Продолжите проверочную, чтобы вернуть или изменить отметку.'):'',
      !compact?h('div',{class:'metrics'},
        metric('Опрошено',m.checked,'Из '+m.present+' присутствовавших'),
        metric('Средняя отметка',fmt(m.mean),'Оценено '+m.checked),
        metric('Успешность 3–5',fmt(m.success,percent),'Среди '+m.checked+' оценённых'),
        metric('Замены',m.replaced,'Из '+m.issued+' выдач · '+fmt(m.ratio,percent))):
        muted('Опрошено '+m.checked+' из '+m.present+' · Средняя отметка '+fmt(m.mean)),
      card(h('div',{class:'row between'},h('h2',{},'Ведомость'),density),
      !compact&&exports,
      h('div',{class:'grid history-filters'},field('Поиск ученика',search),
        field('Порядок',select([['name','По алфавиту'],['call','По порядку вызова']],order,(value)=>{order=value;drawRows();})),
        field('Показать',period),dayField),selection,
      table,compact&&h('details',{},h('summary',{},'Экспорт и банк для ключей'),exports)),
      card(h('h2',{},'Сводка работы'),h('strong',{},lessonProgress(s)),
        h('div',{class:'lesson-summary'},lessonFields(s,m).map(([label,value])=>h('p',{},label+' · ',h('strong',{},value)))),
        s.segments?.length>1&&h('details',{},h('summary',{},'Все отрезки'),
          s.segments.map((part,i)=>h('p',{},'Отрезок '+(i+1)+' · '+countSegment(s,part)+' из '+(part.target??part.capacity)+
            ' · '+(part.accurate?Math.round(part.spent/1000)+' с':'время недоступно')))),h('div',{class:'grid'},
        h('div',{class:'stack'},h('p',{},'Отсутствовали: '+m.absent+' · не оценены: '+m.ungraded+' · отложены: '+m.deferred),
          h('p',{},'Доля 4–5 среди '+m.checked+' оценённых: '+fmt(m.quality,percent)),
          h('p',{},'Распределение: '+Object.entries(m.distribution).map(([g,n])=>g+' — '+n).join(' · ')),
          h('p',{},'Среднее активное время: '+(m.answerMean===null?empty:fmt(m.answerMean/1000)+' с')+' · достоверных попыток: '+m.answerCount)),
        h('div',{class:'stack'},h('h3',{},'Причины замен'),Object.entries(m.replacementReasons).map(([reason,n])=>h('p',{},causes[reason]+': '+n))))));
    drawRows();
    if (focusMode) density.focus();
  }
  render();
  return root;
}
