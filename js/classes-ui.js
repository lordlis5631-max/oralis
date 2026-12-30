import {h,btn,row,card,heading,field,input,select,check,muted,notice,modal} from './ui.js';
import {deleteRosterData,getOne,saveClass} from './storage.js';
import {uid} from './session.js';
import {cleanName,validName,textTable,rosterJson,previewNames,duplicates,sortNames,applyRoster} from './roster.js';
import {xlsx,readWorkbook,workbookRows} from './workbook.js';
import {download} from './results.js';
import {downloadBackup} from './backup-ui.js';
import {numberStudents} from './student-names.js';
import {studentButton} from './student-history-ui.js';
import {studentFilter} from './student-filter.js';

export function classesPage(db,initial,requested=null) {
  let classes=initial.map((roster)=>({...roster,students:numberStudents(roster.students)}));
  let active=requested===null?classes.find(c=>!c.archived)?.id??classes[0]?.id:
    classes.find(c=>!c.archived&&c.id===requested)?.id;
  let showArchive=false;
  let busy=false;
  const root=h('div',{class:'stack'});
  const error=h('div',{'aria-live':'polite'});
  async function save(next,after) {
    if (busy) return;
    busy=true;
    error.replaceChildren();
    try {
      const updated=await saveClass(db,next,next.revision);
      classes=[...classes.filter((c)=>c.id!==updated.id),updated].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
      active=updated.id;
      after?.();
      render();
    } catch (e) {error.replaceChildren(notice('Список не сохранён. '+e.message,'danger'));}
    finally {busy=false;}
  }
  function editClass(roster) {
    const name=input(roster?.name??'',{maxlength:80,required:true});
    const message=h('div');
    modal(roster?'Переименовать класс':'Создать класс',h('div',{class:'stack'},field('Название класса',name),message),(close)=>
      btn('Сохранить',()=>{
        const value=cleanName(name.value);
        if (!validName(value)) {message.replaceChildren(notice('Введите название класса.','danger'));return;}
        void save({...roster,id:roster?.id??uid(),name:value,students:roster?.students??[],archived:roster?.archived??false},close);
      },'primary'));
  }
  function editStudent(roster,student) {
    const full=input(student?.fullName??'',{maxlength:300});
    const short=input(student?.displayName??'',{maxlength:300});
    const message=h('div');
    const duplicate=check('Подтверждаю отдельную запись с совпадающим ФИ',false,()=>{});
    duplicate.hidden=true;
    modal(student?'Редактировать ученика':'Добавить ученика',
      h('div',{class:'stack'},field('ФИ',full),field('Краткое имя на проекторе',short),muted('История использует состав класса на дату начала работы.'),duplicate,message),(close)=>
        btn('Сохранить',()=>{
          const fullName=cleanName(full.value),displayName=cleanName(short.value);
          if (!validName(fullName)||(displayName&&!validName(displayName))) {
            message.replaceChildren(notice('Проверьте ФИ и краткое имя.','danger'));return;
          }
          if (duplicates([{fullName}],roster.students.filter((p)=>p.id!==student?.id)).length &&
            !duplicate.querySelector('input').checked) {duplicate.hidden=false;return;}
          const result={...student,id:student?.id??uid(),fullName,displayName,active:student?.active??true};
          const students=student?roster.students.map((p)=>p.id===student.id?result:p):[...roster.students,result];
          void save({...roster,students},close);
        },'primary'));
  }
  function confirmDeletion(roster,student) {
    if (busy) return;
    const target=student?roster.name+' · '+student.fullName+' · № '+student.number:roster.name;
    let savingCopy=false;
    const scope=h('p',{class:'muted'});
    const message=h('div',{'aria-live':'polite'});
    const checkBox=check('Подтверждаю окончательное удаление выбранных данных',false,updateConfirm);
    const control=checkBox.querySelector('input');
    const mode=select([['keep','Удалить из списка, сохранить ведомости'],['erase','Удалить из списка и истории']],'keep',()=>{
      control.checked=false;
      updateConfirm();
    });
    const copy=btn('Скачать копию перед удалением',async ()=>{
      savingCopy=true;
      copy.disabled=true;
      updateConfirm();
      try {
        await downloadBackup(db,'oralis-before-roster-deletion.json');
        message.replaceChildren(notice('Проверьте, что браузер сохранил резервную копию.'));
      } catch (e) {message.replaceChildren(notice(e.message,'danger'));}
      finally {savingCopy=false;copy.disabled=false;updateConfirm();}
    });
    const confirm=btn('Удалить окончательно',async ()=>{
      if (busy||savingCopy||!control.checked) return;
      busy=true;
      copy.disabled=true;
      mode.disabled=true;
      control.disabled=true;
      updateConfirm();
      try {
        const updated=await deleteRosterData(db,{classId:roster.id,studentId:student?.id,mode:mode.value,revision:roster.revision});
        classes=updated.map((group)=>({...group,students:numberStudents(group.students)}))
          .sort((a,b)=>a.name.localeCompare(b.name,'ru'));
        active=student?roster.id:classes.find((group)=>!group.archived||showArchive)?.id;
        dialog.close();
        error.replaceChildren(notice(student?'Ученик удалён из списка.':'Класс удалён из списка.', 'success'));
        render();
      } catch (e) {message.replaceChildren(notice(e.message,'danger'));}
      finally {busy=false;copy.disabled=false;mode.disabled=false;control.disabled=false;updateConfirm();}
    },'danger',{disabled:true});
    function updateConfirm() {
      confirm.disabled=busy||savingCopy||!control.checked;
      scope.textContent=mode.value==='keep'
        ? 'Запись будет удалена из управления классами. Исторические ведомости сохранятся.'
        : student?'Из ведомостей этого класса будут удалены сведения об ученике, его отметки и попытки.'
          :'Из истории будут удалены все ведомости, отметки и попытки этого класса.';
    }
    updateConfirm();
    const dialog=modal(student?'Удалить ученика?':'Удалить класс?',h('div',{class:'stack'},h('strong',{},target),
      field('Что удалить',mode),scope,copy,checkBox,message),()=>confirm);
  }
  async function exportRoster(id) {
    try {
      const current=await getOne(db,'classes',id);
      if (!current) throw new Error('Класс уже удалён. Откройте список заново.');
      download(JSON.stringify({format:'oralis-roster',version:1,students:current.students.filter((s)=>s.active)},null,2),
        'oralis-roster.json','application/json');
    } catch (e) {error.replaceChildren(notice(e.message,'danger'));}
  }
  function importRoster(roster) {
    let source, mode='add', confirmed=false, selectedColumn=0, head=false;
    const paste=h('textarea',{placeholder:'Один ученик на строку','aria-label':'Список из буфера'});
    const file=input('',{type:'file',accept:'.csv,.xlsx,.json,text/csv,application/json'});
    const details=h('div',{class:'stack'});
    const message=h('div');
    const confirmButton=btn('Сохранить список',async ()=>{
      const students=readPreview();
      if (!students || (duplicates(students,mode==='add'?roster.students:[]).length&&!confirmed)) return;
      await save({...roster,students:applyRoster(roster.students,students,mode)},()=>dialog.close());
    },'primary',{disabled:true});
    function readPreview() {
      try {return source && previewNames(source.rows,selectedColumn,head,source.displayColumn);}
      catch (e) { message.replaceChildren(notice(e.message,'danger'));return null; }
    }
    function preview() {
      const list=details.querySelector('.import-preview');
      confirmed=false;
      confirmButton.disabled=true;
      list.replaceChildren();
      message.replaceChildren();
      const students=readPreview();
      if (!students) return;
      const matches=duplicates(students,mode==='add'?roster.students:[]);
      list.append(...[h('h3',{},'Предпросмотр · '+students.length+' учеников'),
        h('ol',{class:'list'},students.map((s)=>h('li',{},s.fullName))),
        matches.length?notice('Совпадающие ФИ: '+matches.join(', ')+'. Записи сохраняются отдельно.'):null,
        matches.length?check('Сохранить совпадающие ФИ отдельными записями',false,(checked)=>{
          confirmed=checked;confirmButton.disabled=!checked;
        }):null].filter(Boolean));
      confirmButton.disabled=!!matches.length;
    }
    function show(rows,format,book,api,sheet) {
      source={rows,displayColumn:format==='json'?1:undefined};
      selectedColumn=0;
      head=format==='xlsx'||(format==='csv'&&/^(фи|фио|фамилия и имя)$/i.test(cleanName(rows[0]?.[0])));
      const count=rows.reduce((max,r)=>Math.max(max,r.length),0);
      if (count>100) throw new Error('В таблице слишком много столбцов.');
      const columns=Array.from({length:count},(_,i)=>[String(i),'Столбец '+(i+1)+(rows[0]?.[i]?' · '+String(rows[0][i]).slice(0,40):'')]);
      details.replaceChildren(...[
        book&&field('Лист',select(book.SheetNames.map((name)=>[name,name]),sheet,(name)=>{
          try {show(workbookRows(api,book,name),'xlsx',book,api,name);}
          catch(e){reset(e.message);}
        })),
        format!=='json'&&field('Столбец с ФИ',select(columns,'0',(value)=>{selectedColumn=Number(value);preview();})),
        format!=='json'&&check('Первая строка — заголовок',head,(flag)=>{head=flag;preview();}),
        field('Способ сохранения',select([['add','Добавить к списку'],['replace','Заменить текущий список']],mode,(value)=>{mode=value;preview();})),
        h('div',{class:'stack import-preview'})].filter(Boolean));
      preview();
    }
    function reset(text='') {
      source=null;
      confirmButton.disabled=true;
      details.replaceChildren();
      message.replaceChildren(...(text?[notice(text,'danger')]:[]));
    }
    let fileEpoch=0;
    async function filePreview() {
      const chosen=file.files[0];
      if (!chosen) return;
      const epoch=++fileEpoch;
      reset();
      try {
        if (chosen.size>10*1024*1024) throw new Error('Файл списка больше 10 МБ.');
        const ext=chosen.name.toLowerCase().split('.').at(-1);
        if (ext==='xlsx') {
          const api=await xlsx();
          const book=readWorkbook(api,await chosen.arrayBuffer());
          const sheet=book.SheetNames[0];
          if (epoch===fileEpoch) show(workbookRows(api,book,sheet),ext,book,api,sheet);
        } else if (['csv','json'].includes(ext)) {
          const text=await chosen.text();
          if (epoch===fileEpoch) show(ext==='json'?rosterJson(text):textTable(text),ext);
        } else throw new Error('Выберите CSV, XLSX или JSON Oralis.');
      } catch (e) {if (epoch===fileEpoch) reset(e.message);}
    }
    file.addEventListener('change',filePreview);
    const dialog=modal('Импорт списка',h('div',{class:'stack'},field('Вставьте список из буфера',paste),
      btn('Предпросмотр вставленного списка',()=>{
        fileEpoch++;
        reset();
        try {show(textTable(paste.value,true),'paste');} catch(e) {reset(e.message);}
      }),field('Или откройте CSV, XLSX, JSON Oralis',file),message,details),()=>confirmButton);
  }
  function move(roster,student,delta) {
    const current=roster.students.filter((p)=>p.active);
    const index=current.findIndex((p)=>p.id===student.id);
    const next=current[index+delta];
    if (!next) return;
    [current[index],current[index+delta]]=[next,student];
    void save({...roster,students:[...current,...roster.students.filter((p)=>!p.active)]});
  }
  const filter=studentFilter({change:filtered=>{
    for (const button of root.querySelectorAll('[data-move]')) button.disabled=filtered;
  }});
  let shownClass;
  function render() {
    if (shownClass!==active) filter.reset();
    shownClass=active;
    const roster=classes.find((c)=>c.id===active);
    const listed=classes.filter((c)=>showArchive||!c.archived);
    const students=roster?.students.filter((s)=>showArchive||s.active)??[];
    root.replaceChildren(heading('Классы','Управление списками',btn('Создать класс',()=>editClass(),'primary')),
      error,h('div',{class:'split roster-layout'},
        card(h('h2',{},'Списки классов'),h('div',{class:'stack'},listed.map((c)=>btn(
          c.name+' · '+c.students.filter((s)=>s.active).length+(c.archived?' · Архив':''),
          ()=>{active=c.id;render();},c.id===active?'primary':'',{'aria-pressed':String(c.id===active)}))),
          check('Показать архив',showArchive,(value)=>{showArchive=value;render();})),
        roster?card(h('h2',{},roster.name),muted(roster.archived?'Класс в архиве':'В списке '+roster.students.filter((p)=>p.active).length),
          row(btn('Импорт списка',()=>importRoster(roster),'primary'),btn('Добавить ученика',()=>editStudent(roster)),
            btn('Переименовать класс',()=>editClass(roster))),
          row(btn('По алфавиту',()=>save({...roster,students:[...roster.students].sort(sortNames)})),
            btn('Скачать список JSON',()=>exportRoster(roster.id)),
            btn(roster.archived?'Вернуть класс':'Архивировать класс',()=>save({...roster,archived:!roster.archived})),
            btn('Удалить класс',()=>confirmDeletion(roster),'danger')),
          filter.node,students.length?h('div',{class:'table-scroll'},h('table',{},h('thead',{},h('tr',{},h('th',{scope:'col'},'№'),h('th',{scope:'col'},'ФИ'),h('th',{scope:'col'},'Действия'))),
            h('tbody',{},students.map((p)=>h('tr',{},h('td',{class:'numeric'},p.number),h('td',{},studentButton(db,roster.id,roster.name,p),p.displayName&&h('div',{class:'muted small'},p.displayName),
              !p.active&&h('span',{class:'pill'},'Архив')),h('td',{},row(
                btn('Правка',()=>editStudent(roster,p),'quiet'),
                p.active&&btn('↑',()=>move(roster,p,-1),'quiet',{'data-move':'up','aria-label':'Выше '+p.fullName}),
                p.active&&btn('↓',()=>move(roster,p,1),'quiet',{'data-move':'down','aria-label':'Ниже '+p.fullName}),
                btn(p.active?'В архив':'Вернуть',()=>save({...roster,students:roster.students.map((x)=>x.id===p.id?{...x,active:!x.active}:x)}),'quiet'),
                btn('Удалить',()=>confirmDeletion(roster,p),'quiet',{'aria-label':'Удалить '+p.fullName+' · № '+p.number})
              ))))))):muted('Список пока пуст. Импортируйте его или добавьте учеников вручную.'))
          :card(requested!==null&&classes.length?notice('Класс по ссылке недоступен. Выберите класс из списка.'):
            muted('Создайте первый класс.'))));
    filter.bind(students,root.querySelectorAll('tbody tr'));
  }
  render();
  return root;
}
