import {finalBankId,finalChapters} from './final-bank.js';

export const literatureSubject='Литература';
export const russianSubject='Русский язык';

const tarasBulba={name:'Тарас Бульба',author:'Н. В. Гоголь',total:12};
const kapitanskayaDochka={name:'Капитанская дочка',author:'А. С. Пушкин',total:14};
const works={
  [finalBankId]:{...kapitanskayaDochka,workId:'lit-8-kapitanskaya-dochka-vi-vii'},
  'lit-7-taras-bulba-iv-v':{...tarasBulba,chapters:['IV','V'],prefix:'TB45-',answer:50},
  'lit-7-taras-bulba-vi-vii':{...tarasBulba,chapters:['VI','VII'],prefix:'TB67-',answer:60,workId:'lit-7-taras-bulba-iv-v'},
  'lit-7-taras-bulba-viii-ix':{...tarasBulba,chapters:['VIII','IX'],prefix:'TB89-',answer:60,workId:'lit-7-taras-bulba-iv-v'},
  'lit-8-kapitanskaya-dochka-vi-vii':{...kapitanskayaDochka,chapters:['VI','VII'],prefix:'KD67-',answer:50},
  'lit-8-kapitanskaya-dochka-viii-ix':{...kapitanskayaDochka,chapters:['VIII','IX'],prefix:'KD89-',answer:60,
    workId:'lit-8-kapitanskaya-dochka-vi-vii'},
  'lit-8-kapitanskaya-dochka-x-xi':{...kapitanskayaDochka,chapters:['X','XI'],prefix:'KD1011-',answer:60,
    workId:'lit-8-kapitanskaya-dochka-vi-vii'}
};
const chapterNames=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV'];
export const workInfo=(id)=>Object.hasOwn(works,id)?works[id]:undefined;
export const workId=(id)=>workInfo(id)?.workId??id;
export const orderedChapters=(chapters)=>chapterNames.filter((chapter)=>chapters.includes(chapter));
export const chapterRange=(chapters)=>chapters.length===2&&
  chapterNames.indexOf(chapters[1])===chapterNames.indexOf(chapters[0])+1?chapters.join('–'):chapters.join(', ');
export const chapterLabel=(chapters)=>chapters.length===1?'Глава '+chapters[0]:'Главы '+chapterRange(chapters);
export const sameChapters=(a,b)=>a.length===b.length&&a.every((chapter)=>b.includes(chapter))&&b.every((chapter)=>a.includes(chapter));
export const otherChapters=(bank,ready)=>chapterNames.slice(0,workInfo(bank.id)?.total??0).filter((chapter)=>!ready.includes(chapter));

export function ticketChapters(ticket) {
  return ticket.blocks.map((block)=>/^Глава ([IVX]+)$/.exec(block.title)?.[1]);
}

export function bankChapters(bank) {
  if (bank.subject!==literatureSubject) return [];
  const first=ticketChapters(bank.tickets[0]);
  const chapters=orderedChapters(first);
  return bank.tickets.every((ticket)=>sameChapters(ticketChapters(ticket),chapters))?chapters:[];
}

export function bankContext(bank,topics=bank.topics) {
  const subject=bank.subject;
  const topic=topics.join(', ');
  const info=subject===literatureSubject?workInfo(bank.id):undefined;
  const work=subject===literatureSubject?info?.name??bank.title:'';
  if(bank.id===finalBankId) return {subject,topic,work,chapters:[finalChapters[0],finalChapters.at(-1)],version:bank.version,final:true};
  return {subject,topic,work,chapters:bankChapters(bank),version:bank.version};
}

export function sessionContext(session,bank) {
  const context=bank?bankContext(bank,session.topics):{
    subject:session.bankId==='ru-7-participle'?russianSubject:'Предмет не указан',
    topic:session.topics.join(', '),work:'',chapters:[],version:session.bankVersion
  };
  return {...context,reading:session.settings.reading,answer:session.settings.answer};
}

export function contextScope({final,chapters=[]}) {
  return final?'Итоговый опрос (I–XIV)':chapters.length?chapterLabel(chapters):'';
}
export function contextCaption(context) {
  return [context.subject,context.work||context.topic,contextScope(context)].filter(Boolean).join(' · ');
}

export const standardZero='Нет ответа, неверный ответ или общие слова без нужного содержания.';
export function literatureRubric(details='',answer) {
  const inline=/^(1 балл|1 балл не предусмотрен): (.+?) 0 баллов: (.+)$/.exec(details);
  if (inline&&answer) {
    const [,label,criterion,zero]=inline;
    const partial=label==='1 балл'&&!criterion.startsWith('не предусмотрен для этого короткого вопроса;');
    return partial?{full:answer,partial:criterion,zero}:{full:answer,explanation:criterion,zero};
  }
  const indivisible=/^(Неделимый ответ: 0 или 2 балла\.) 0 баллов: (.+)$/.exec(details);
  if (indivisible&&answer) return {full:answer,explanation:indivisible[1],zero:indivisible[2]};
  const lines=details.split(/\r?\n/);
  const criterion=(label)=>lines.find((line)=>line.startsWith(label))?.slice(label.length).trim();
  const full=criterion('2 балла:');
  const zero=criterion('0 баллов:');
  const partial=criterion('1 балл:');
  const withoutPartial='Частичный балл не предусмотрен.';
  const explanation=criterion(withoutPartial);
  if (!full||!zero||(!partial&&explanation===undefined)) return null;
  return {full,partial,explanation,zero};
}
