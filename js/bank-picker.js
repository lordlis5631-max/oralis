import {matchingBanks} from './bank.js';
import {bankChapters,chapterRange,literatureSubject,orderedChapters,otherChapters,sameChapters,workId,workInfo} from './bank-context.js';
import {h,btn,field,select,check,notice} from './ui.js';
import {finalBankId} from './final-bank.js';

const unique=(values)=>[...new Set(values)];

function group(label,children) {
  return h('fieldset',{class:'choice-field'},h('legend',{},label),h('div',{class:'choice-row'},children));
}
function choice(label,properties,checked,onchange) {
  return h('label',{class:'choice-option','data-selected':checked?'':null},
    h('input',{...properties,checked,onchange}),label);
}
function choiceLabel(bank,literature) {
  const grade=bank.grade?' · '+bank.grade+' класс':'';
  return literature?'v'+bank.version+grade:bank.topics.join(', ')+grade+' · v'+bank.version;
}

export function bankPicker(initial,{setup=false,selectedKey,change}={}) {
  let banks=initial, subject, work, chapters, topics, topicFilter, key, chapterKey, final, selection;
  let chapterSets=chapterProfiles();
  let chooseVersion=!!selectedKey&&!banks.some((bank)=>bank.key===selectedKey);
  const root=h('div',{class:'bank-picker'+(setup?' bank-picker-setup':'')});
  choose(banks.find((bank)=>bank.key===selectedKey)??banks[0]);
  draw(false);

  function chapterProfiles() {
    return new Map(banks.filter((bank)=>bank.id!==finalBankId).map((bank)=>[bank.key,bankChapters(bank)]));
  }
  function choose(bank) {
    subject=bank?.subject;
    work=workId(bank?.id);
    final=bank?.id===finalBankId;
    chapterKey=final?banks.find((item)=>item.id!==finalBankId&&workId(item.id)===work)?.key:bank?.key;
    chapters=chapterSets.get(chapterKey)??[];
    topics=new Set(bank?.topics.slice(0,1));
    topicFilter='';
    key=bank?.key;
  }
  function chapterChoices(bankGroup,ready,prepared,missing) {
    if (!ready.length) return null;
    const toggles=group('Главы',ready.map((chapter)=>choice(chapter,
      {type:'checkbox','data-bank-control':'chapter-'+chapter},chapters.includes(chapter),(event)=>{
        chapters=ready.filter((item)=>item===chapter?event.target.checked:chapters.includes(item));
        draw();
      })));
    const unavailable=otherChapters(bankGroup[0],ready);
    const otherPairs=missing?new Map(bankGroup.map((bank)=>{
      const pair=chapterSets.get(bank.key);
      return [chapterRange(pair),pair];
    })):new Map();
    otherPairs.delete(chapterRange(prepared));
    otherPairs.delete('');
    const pickPair=(label,pair)=>btn(label,()=>{chapters=pair;draw(true,'chapter-'+pair[0]);});
    return h('div',{class:'chapter-controls'},toggles,
      missing&&pickPair('Выбрать готовый комплект',prepared),
      [...otherPairs].map(([range,pair])=>pickPair('Выбрать главы '+range,pair)),
      setup&&unavailable.length>0&&h('details',{class:'chapter-options'},h('summary',{},'Остальные главы'),
        h('p',{class:'muted small'},'Банк не подготовлен · '+unavailable.join(', '))));
  }
  function draw(notify=true,focus) {
    const focused=focus??(root.contains(document.activeElement)?document.activeElement.dataset.bankControl:undefined);
    const subjects=unique(banks.map((bank)=>bank.subject));
    const subjectBanks=banks.filter((bank)=>bank.subject===subject);
    const literary=subject===literatureSubject;
    const subjectTopics=unique(subjectBanks.flatMap((bank)=>bank.topics));
    const workBanks=literary?subjectBanks.filter((bank)=>workId(bank.id)===work):[];
    const chapterBanks=workBanks.filter((bank)=>bank.id!==finalBankId);
    const finalBanks=workBanks.filter((bank)=>bank.id===finalBankId);
    const readyChapters=orderedChapters(unique(chapterBanks.flatMap((bank)=>chapterSets.get(bank.key))));
    const preferred=chapterBanks.find((bank)=>bank.key===chapterKey)??chapterBanks[0];
    const prepared=chapterSets.get(preferred?.key)??[];
    const candidates=literary?(final?finalBanks:chapterBanks.filter((bank)=>(!setup||chapters.length>0)&&sameChapters(chapterSets.get(bank.key),chapters))):
      setup?matchingBanks(subjectBanks,[...topics]):topicFilter?matchingBanks(subjectBanks,[topicFilter]):subjectBanks;
    const bank=chooseVersion?undefined:candidates.find((item)=>item.key===key)??candidates[0];
    if (bank) {
      key=bank.key;
      if(!final) chapterKey=key;
    }
    const missingPair=literary&&!final&&!candidates.length&&prepared.length>0;
    const issue=missingPair?'Для выбранных глав пока нет готового комплекта. Выберите главы '+chapterRange(prepared)+'.':
      chooseVersion?'Ранее выбранная версия недоступна на этом устройстве. Выберите банк и версию или откройте файл банка.':
      !banks.length?'Нет доступных банков. Проверьте подключение или откройте файл банка.':
      literary&&!bank?'Для этого произведения пока нет готового комплекта.':
      !bank?'Нет готового банка, одинаково покрывающего эти темы. Выберите тему с доступным банком.':'';
    selection={bank,issue,topicFilter,topics:literary?bank?.topics??[]:setup?[...topics]:topicFilter?[topicFilter]:bank?.topics??[]};

    const subjectsControl=group('Предмет',subjects.map((name,index)=>choice(name,
      {type:'radio',name:'bank-subject',value:name,'data-bank-control':'subject-'+index},name===subject,()=>{
        chooseVersion=false;
        choose(banks.find((item)=>item.subject===name));
        draw();
      })));
    const versionOptions=candidates.map((item)=>[item.key,choiceLabel(item,literary)]);
    if (chooseVersion) versionOptions.unshift(['','Выберите банк и версию']);
    const version=versionOptions.length?field(literary?'Версия банка':'Банк и версия',
      select(versionOptions,bank?.key??'',(value)=>{key=value;chooseVersion=!value;draw();},{'data-bank-control':'version'})):null;
    const workControl=literary?field('Произведение',select(unique(subjectBanks.map((item)=>workId(item.id))).map((id)=>{
      const info=workInfo(id);
      return [id,info?info.author+'. '+info.name:subjectBanks.find((item)=>item.id===id).title];
    }),work,(value)=>{
      chooseVersion=false;
      choose(subjectBanks.find((item)=>workId(item.id)===value));
      draw();
    },{'data-bank-control':'work'})):null;
    const modes=finalBanks.length?group('Режим опроса',[
      ['chapters','По отдельным главам'],['final','Итоговый по произведению']
    ].map(([mode,label])=>choice(label,{type:'radio',name:'bank-mode','data-bank-control':'mode-'+mode,
      disabled:mode==='chapters'&&!chapterBanks.length},final===(mode==='final'),()=>{
        final=mode==='final';
        key=final?finalBanks[0].key:chapterKey;
        chooseVersion=false;
        draw();
      }))):null;
    const finalSummary=final&&bank?h('div',{class:'muted small'},h('p',{},'Главы I–XIV · Пилотный банк'),
      h('p',{},new Set(bank.tickets.flatMap((ticket)=>ticket.lexemes)).size+' уникальных вопросов · '+bank.tickets.length+' билетов · 2 вопроса на билет')):null;
    const topicsControl=literary?null:setup?
      h('fieldset',{class:'choice-field'},h('legend',{},'Темы'),subjectTopics.map((topic,index)=>
        check(topic,topics.has(topic),(checked)=>{if(checked)topics.add(topic);else topics.delete(topic);draw();},
          {'data-bank-control':'topic-'+index}))):
      field('Тема',select([['','Все темы'],...subjectTopics.map((topic)=>[topic,topic])],topicFilter,(value)=>{
        chooseVersion=false;topicFilter=value;draw();
      },{'data-bank-control':'topic'}));
    root.toggleAttribute('data-literature',literary);
    workControl?.classList.add('bank-work');
    root.replaceChildren(...[
      subjects.length?subjectsControl:null,
      literary||setup?[workControl,topicsControl,modes,final?finalSummary:literary&&chapterChoices(chapterBanks,readyChapters,prepared,missingPair),version]:[version,topicsControl],
      issue?notice(issue):null
    ].flat(Infinity).filter(Boolean));
    if (focused) [...root.querySelectorAll('[data-bank-control]')].find((item)=>item.dataset.bankControl===focused)?.focus({preventScroll:true});
    if (notify) change?.(selection);
  }
  return {
    node:root,
    get current(){return selection;},
    openBank(nextBanks,bank,selectedTopics){
      banks=nextBanks;
      chapterSets=chapterProfiles();
      chooseVersion=false;
      choose(bank);
      if (selectedTopics) topics=new Set(selectedTopics);
      draw();
    }
  };
}
