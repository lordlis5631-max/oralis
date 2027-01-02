import {h,btn,input,row,notice,muted} from './ui.js';
import {duration,timeMargin} from './lesson.js';

export function paceNote(pace,minutes) {
  const margin=timeMargin(pace,minutes);
  if (!margin) return null;
  const {seconds,history}=margin;
  const basis=history?'по истории':'по регламенту';
  if (seconds<0) return notice('По расчёту времени может не хватить. Сверх лимита '+basis+' — '+duration(-seconds)+'.');
  if (seconds===0) return notice('План '+basis+' занимает весь лимит. Запаса на задержки нет.');
  return muted('Запас '+basis+' — '+duration(seconds)+'. Паузы в лимит не входят.');
}

const group=(label,...controls)=>h('fieldset',{class:'choice-field lesson-choices'},
  h('legend',{},label),row(...controls));

function deliveryChoice(change) {
  const call=btn('Сначала вызвать',()=>{select('call');change();});
  const auto=btn('Сразу открыть билет',()=>{select('auto');change();});
  let value;
  function select(mode) {
    value=mode;
    call.setAttribute('aria-pressed',String(mode==='call'));
    auto.setAttribute('aria-pressed',String(mode==='auto'));
  }
  select('call');
  return {node:group('Как открыть билет',call,auto),select,get value(){return value;}};
}

const plural=new Intl.PluralRules('ru');
export const pupils=n=>({one:'ученик',few:'ученика',many:'учеников'})[plural.select(n)]??'учеников';

function quantity(change,{label,all,preset,id,name,unit,max}) {
  const number=input(preset,{type:'number',min:1,max,step:1,id,inputmode:'numeric','aria-label':name});
  const suffix=h('span');
  const editor=h('label',{class:'plan-quantity'},number,suffix);
  const unlimited=btn(all,()=>{select(null);change();});
  const enable=btn(preset+' '+unit(preset),event=>{
    select(preset);
    change();
    if (event.detail===0) {number.focus();number.select();}
  },'',{'aria-controls':id,'aria-label':preset+' '+unit(preset)+', можно изменить'});
  function select(next) {
    const active=next!==null;
    unlimited.setAttribute('aria-pressed',String(!active));
    enable.hidden=active;
    editor.hidden=!active;
    number.disabled=!active;
    number.value=next??preset;
    suffix.textContent=unit(number.valueAsNumber);
  }
  number.addEventListener('input',()=>{
    suffix.textContent=unit(number.valueAsNumber);
    change();
  });
  select(null);
  return {node:group(label,unlimited,enable,editor),select,number,
    get value(){return editor.hidden?null:number.valueAsNumber;}};
}

export function planControls(change,extension=false) {
  const mode=!extension&&deliveryChoice(change);
  const target=quantity(change,{label:'Сколько опросить',all:extension?'Все в очереди':'Весь класс',preset:5,id:'plan-target',name:'Число учеников',unit:pupils});
  const minutes=quantity(change,{label:'Время на опрос',all:'Без лимита',preset:7,id:'plan-minutes',name:'Минуты',unit:()=>'мин',max:120});
  return {
    node:h('div',{class:'plan-controls'},mode&&mode.node,target.node,minutes.node),
    get value(){return {target:target.value,minutes:minutes.value,...(mode?{delivery:mode.value}:{})};},
    set(settings) {
      if (mode) mode.select(settings.delivery??'auto');
      target.select(settings.target??null);
      minutes.select(settings.minutes??null);
    },
    capacity(n){target.number.max=n;}
  };
}
