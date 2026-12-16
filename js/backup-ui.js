import {h,btn,link,card,heading,field,input,select,notice,muted,modal,check} from './ui.js';
import {readAll,importStorage,clearLocalData} from './storage.js';
import {loadBanks} from './bank.js';
import {backup,parseBackup,download} from './results.js';
import {isLive} from './session.js';

export function backupPage(db) {
  const file=input('',{type:'file',accept:'.json,application/json'});
  const messages=h('div',{class:'stack','aria-live':'polite'});
  const preview=h('div',{class:'stack'});
  let operation=false, epoch=0;
  let catalog;
  async function exportData(data,name='oralis-backup.json') {
    download(JSON.stringify(await backup(data),null,2),name,'application/json');
  }
  function whenAssessmentFree(action) {
    if (!navigator.locks) return action();
    return navigator.locks.request('oralis-assessment',{ifAvailable:true},async (lock)=>{
      if (!lock) throw new Error('Закройте вкладку проведения проверочной и повторите действие.');
      await action();
    });
  }
  async function restore(data,mode,recovery) {
    if (operation) return;
    operation=true;
    try {
      await whenAssessmentFree(()=>importStorage(db,data,mode,recovery));
      messages.replaceChildren(notice('Импорт завершён. Откройте классы или историю.','success'));
      preview.replaceChildren();
      file.value='';
    } catch (e) {messages.replaceChildren(notice('Копия не импортирована. '+e.message,'danger'));}
    finally {operation=false;}
  }
  function confirmRestore(data) {
    let recovery;
    let saving=false;
    const message=h('div',{'aria-live':'polite'});
    const checkbox=check('Подтверждаю, что текущая копия сохранена в файл',false,(checked)=>{confirm.disabled=!recovery||!checked;});
    const control=checkbox.querySelector('input');
    const confirm=btn('Подтвердить импорт',()=>{dialog.close();void restore(data,'restore',recovery);},'danger',{disabled:true});
    control.disabled=true;
    const downloadButton=btn('Скачать текущую копию',async ()=>{
      if (saving) return;
      saving=true;
      downloadButton.disabled=true;
      try {
        const captured=await readAll(db);
        if (captured.sessions.some(isLive)) throw new Error('Сначала завершите активную проверочную или сохраните её как незавершённую.');
        await exportData(captured,'oralis-before-restore.json');
        recovery=captured;
        control.disabled=false;
        message.replaceChildren(notice('Проверьте, что браузер сохранил файл, и подтвердите замену.'));
      } catch(e) {message.replaceChildren(notice(e.message,'danger'));}
      finally {saving=false;downloadButton.disabled=false;control.checked=false;confirm.disabled=true;}
    });
    const dialog=modal('Заменить локальные данные?',h('div',{class:'stack'},
      muted('Восстановление заменит классы, проверочные и банки в текущем профиле. Сначала сохраните его резервную копию.'),
      downloadButton,checkbox,message),()=>confirm);
  }
  function confirmClear() {
    if (operation) return;
    let saving=false;
    const message=h('div',{'aria-live':'polite'});
    const checkbox=check('Подтверждаю удаление всех локальных данных Oralis',false,(checked)=>{confirm.disabled=saving||!checked;});
    const control=checkbox.querySelector('input');
    const confirm=btn('Удалить все данные',async ()=>{
      if (operation||saving||!control.checked) return;
      operation=true;
      confirm.disabled=true;
      try {
        await whenAssessmentFree(()=>clearLocalData(db));
        ++epoch;
        preview.replaceChildren();
        file.value='';
        dialog.close();
        messages.replaceChildren(notice('Локальные данные Oralis удалены. Можно начать работу с пустыми классами.','success'));
      } catch(e) {message.replaceChildren(notice(e.message,'danger'));}
      finally {operation=false;confirm.disabled=!control.checked;}
    },'danger',{disabled:true});
    const offer=btn('Скачать копию перед удалением',async ()=>{
      if (saving||operation) return;
      saving=true;
      confirm.disabled=true;
      offer.disabled=true;
      try {
        await exportData(await readAll(db),'oralis-before-clear.json');
        message.replaceChildren(notice('Проверьте, что браузер сохранил файл, перед подтверждением удаления.'));
      } catch(e) {message.replaceChildren(notice(e.message,'danger'));}
      finally {saving=false;offer.disabled=false;confirm.disabled=!control.checked;}
    });
    const dialog=modal('Удалить все локальные данные Oralis?',h('div',{class:'stack'},
      muted('Из этого профиля будут удалены списки, проверочные, результаты, импортированные банки и настройки рабочих страниц. PIN-код и параметры блокировки сбрасываются в разделе «Безопасность». Действие необратимо.'),
      offer,checkbox,message),()=>confirm);
  }
  file.addEventListener('change',async ()=>{
    const chosen=file.files[0];
    const current=++epoch;
    preview.replaceChildren();
    messages.replaceChildren();
    if (!chosen) return;
    try {
      if(chosen.size>100*1024*1024) throw new Error('Файл больше 100 МБ.');
      catalog??=loadBanks().catch(()=>[]);
      const [text,known,stored]=await Promise.all([chosen.text(),catalog,readAll(db,['banks'])]);
      const data=await parseBackup(text,[...known,...stored.banks]);
      if (current!==epoch) return;
      const mode=select([['merge','Слияние: добавить новые записи'],['restore','Восстановление: заменить локальные данные']],'merge');
      if (data.format==='oralis-session') mode.options[1].disabled=true;
      const legacy=data.version===1;
      preview.append(h('h3',{},'Предпросмотр копии'),muted('Классы: '+data.classes.length+' · проверочные: '+data.sessions.length+' · версии банков: '+data.banks.length),
        field('Режим импорта',mode),btn('Применить копию',()=>{
          const proceed=()=>{
            if (mode.value==='restore') confirmRestore(data);
            else modal('Добавить записи из копии?',muted('Записи с совпадающими идентификаторами останутся в текущей версии.'),
              (close)=>btn('Подтвердить импорт',()=>{close();void restore(data,'merge');},'primary'));
          };
          if (legacy) {
            modal('Импорт копии из Oralis 1.0.0',muted('В старом формате отсутствуют контрольные суммы снимков. Импортируйте копию из доверенного источника.'),(close)=>
              btn('Продолжить импорт',()=>{close();proceed();},'primary'));
          } else proceed();
        },'primary'));
      if (legacy) preview.prepend(notice('Копия версии 1. При импорте будут рассчитаны контрольные суммы банков.'));
    } catch(e) {if(current===epoch)messages.replaceChildren(notice(e.message,'danger'));}
  });
  return [heading('Резервное копирование','Локальные данные',link('На главную','./index.html')),
    notice('Оценки и списки хранятся в этом профиле браузера. Очистка данных сайта может их удалить. Файлы копий содержат личные данные класса.'),
    h('div',{class:'grid'},card(h('h2',{},'Скачать копию'),muted('В файл войдут классы, проверочные, журнал и снимки использованных банков.'),
      btn('Скачать резервную копию JSON',async ()=>{
        try {await exportData(await readAll(db));}
        catch(e){messages.replaceChildren(notice(e.message,'danger'));}
      },'primary')),
    card(h('h2',{},'Восстановить из файла'),field('JSON Oralis',file),preview)),
    messages,
    card(h('h2',{},'Удаление локальных данных'),muted('Перед передачей компьютера или сменой профиля можно очистить данные Oralis.'),
      btn('Удалить локальные данные',confirmClear,'danger'))];
}
