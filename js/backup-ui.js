import {h,btn,link,row,card,heading,field,input,select,notice,muted,modal} from './ui.js';
import {readAll,importStorage} from './storage.js';
import {backup,parseBackup,download} from './results.js';
import {isLive} from './session.js';

export function backupPage(db) {
  const file=input('',{type:'file',accept:'.json,application/json'});
  const messages=h('div',{class:'stack','aria-live':'polite'});
  const preview=h('div',{class:'stack'});
  let operation=false, epoch=0;
  async function exportData() {
    const data=await readAll(db);
    download(JSON.stringify(backup(data),null,2),'oralis-backup.json','application/json');
  }
  async function restore(data,mode) {
    if (operation) return;
    operation=true;
    async function apply() {
      const current=await readAll(db,['sessions']);
      if (current.sessions.some(isLive)) throw new Error('Сначала сохраните активную проверочную как незавершённую или завершите её.');
      if (mode==='restore') await exportData();
      await importStorage(db,data,mode);
    }
    try {
      if (navigator.locks) await navigator.locks.request('oralis-assessment',{ifAvailable:true},async (lock)=>{
        if (!lock) throw new Error('Закройте вкладку проведения проверочной, затем повторите импорт.');
        await apply();
      });
      else await apply();
      messages.replaceChildren(notice('Импорт завершён. Откройте классы или историю.','success'));
      preview.replaceChildren();
      file.value='';
    } catch (e) {messages.replaceChildren(notice('Копия не импортирована. '+e.message,'danger'));}
    finally {operation=false;}
  }
  file.addEventListener('change',async ()=>{
    const chosen=file.files[0];
    const current=++epoch;
    preview.replaceChildren();
    messages.replaceChildren();
    if (!chosen) return;
    try {
      if(chosen.size>100*1024*1024) throw new Error('Файл больше 100 МБ.');
      const data=parseBackup(await chosen.text());
      if (current!==epoch) return;
      const mode=select([['merge','Слияние: добавить новые записи'],['restore','Восстановление: заменить локальные данные']],'merge');
      if (data.format==='oralis-session') mode.options[1].disabled=true;
      preview.append(h('h3',{},'Предпросмотр копии'),muted('Классы: '+data.classes.length+' · проверочные: '+data.sessions.length+' · версии банков: '+data.banks.length),
        field('Режим импорта',mode),btn('Применить копию',()=>{
          const choice=mode.value;
          modal(choice==='restore'?'Заменить локальные данные?':'Добавить записи из копии?',
            muted(choice==='restore'?'Перед заменой скачается резервная копия текущих данных. Проверьте, где браузер сохраняет загрузки.':
              'Записи с совпадающими идентификаторами останутся в текущей версии.'),(close)=>
              btn('Подтвердить импорт',()=>{close();void restore(data,choice);},choice==='restore'?'danger':'primary'));
        },'primary'));
    } catch(e) {if(current===epoch)messages.replaceChildren(notice(e.message,'danger'));}
  });
  return [heading('Резервное копирование','Локальные данные',link('На главную','./index.html')),
    notice('Оценки и списки хранятся в этом профиле браузера. Очистка данных сайта может их удалить. Файлы копий содержат личные данные класса.'),
    h('div',{class:'grid'},card(h('h2',{},'Скачать копию'),muted('В файл войдут классы, проверочные, журнал и снимки использованных банков.'),
      btn('Скачать резервную копию JSON',()=>exportData().catch((e)=>messages.replaceChildren(notice(e.message,'danger'))),'primary')),
    card(h('h2',{},'Восстановить из файла'),field('JSON Oralis',file),messages,preview))];
}
