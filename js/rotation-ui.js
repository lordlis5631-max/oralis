import {btn,field,h,input,row,today} from './ui.js';
import {rotationHistory,validDistribution} from './rotation.js';

export function rotationControls(history,change) {
  let roster,balanced=false,cache;
  const random=btn('Случайно',()=>choose(false),'',{'data-mode':'random'});
  const even=btn('Равномерно',()=>choose(true),'',{'data-mode':'balanced'});
  const date=input(today(),{id:'rotation-since',type:'date',max:today(),required:true,oninput:change});
  const period=field('Учитывать с',date);
  const options=h('fieldset',{class:'choice-field lesson-choices'},
    h('legend',{},'Распределение вызовов'),row(random,even));
  const coverage=h('div',{class:'rotation-counts small','aria-live':'polite'});
  const explanation=h('details',{class:'rotation-help small muted'},h('summary',{},'Как формируется очередь'),
    h('p',{},'Учитываются короткие опросы с лимитом учеников или времени и все равномерные опросы этого класса.'),
    h('p',{},'На том же предмете сначала вызываем тех, кого в прошлый раз не вызывали. При смене предмета важнее, у кого меньше ответов по нему.'),
    h('p',{},'При равенстве учитываем банк и общее число ответов, затем решает жребий. Сами оценки на очередь не влияют.'));
  const node=h('div',{class:'rotation'},h('div',{class:'rotation-fields'},options,period),coverage,explanation);

  function choose(value) {
    balanced=value;
    if (value&&!date.value) date.value=roster?.distribution?.since??today();
    change();
  }
  function reset(value) {
    roster=value;
    balanced=roster?.distribution?.mode==='balanced';
    date.value=roster?.distribution?.since??today();
  }
  function settings() {
    if (!balanced&&!roster?.distribution) return {};
    return {distribution:{mode:balanced?'balanced':'random',
      since:balanced?date.value:roster.distribution.since}};
  }
  function error() {
    return balanced&&(!validDistribution(settings().distribution)||date.value>today())?
      'Выберите дату начала учёта не позднее сегодняшнего дня.':'';
  }
  function update(bank,present) {
    random.setAttribute('aria-pressed',String(!balanced));
    even.setAttribute('aria-pressed',String(balanced));
    date.disabled=period.hidden=explanation.hidden=!balanced;
    date.max=today();
    coverage.hidden=!balanced||!bank||!roster||!!error();
    if (coverage.hidden) return;
    if (cache?.roster!==roster||cache.bank!==bank||cache.since!==date.value) {
      cache={roster,bank,since:date.value,stats:rotationHistory(roster.id,bank,date.value,history)};
    }
    let subject=0,topic=0;
    for (const id of present) {
      const scores=cache.stats.counts.get(id);
      if (!scores?.subject) subject++;
      if (!scores?.bank) topic++;
    }
    const metric=(label,n)=>h('span',{},label+' ',h('strong',{class:'numeric'},n+' из '+present.size));
    coverage.replaceChildren(metric('Без оценки по предмету',subject),metric('Без оценки по банку',topic));
  }
  return {node,settings,reset,error,update};
}
