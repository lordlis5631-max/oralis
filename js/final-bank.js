export const finalBankId='lit-8-kapitanskaya-dochka-final';
export const finalFormat='oralis-final-pilot-v1';
export const finalSourceHash='10a8c1efc704efc89d2d213bed6e523d2a983282659707a09b1ff5e98853f572';
export const finalSnapshotHash='b4ca6656006c1283005ffa8d0ddd6387e301f8f6cfd01bece433f68bba701b82';
export const finalVersion='2.0.0';
export const finalTopic='Капитанская дочка. Итоговый опрос (I–XIV)';
export const finalChapters=['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV'];
export const finalSeriesSize=30;

const sourceBase='https://rvb.ru/pushkin/01text/06prose/01prose/0869';
const pad=(number,width=2)=>String(number).padStart(width,'0');
const source=(chapter)=>sourceBase+'-'+pad(finalChapters.indexOf(chapter)+1)+'.htm';
const grading={'2':'0–1 балл','3':'2 балла','4':'3 балла','5':'4 балла'};
const titles=['Знание текста','Анализ произведения'];
const instruction='Ответьте кратко, с опорой на содержание произведения.';
const partial=[
  'Назван один верный смысловой компонент или дан содержательно неполный ответ.',
  'Дан верный вывод без достаточной текстовой опоры, релевантный пример без анализа или одна обоснованная сторона сопоставления.'
];
const variants=[['Допускаются равнозначные формулировки.'],
  ['Допускаются равнозначные формулировки и альтернативные доказательные интерпретации.']];
const text=(value)=>typeof value==='string'&&value.trim().length>0;
const list=(values)=>Array.isArray(values)&&values.every(text);
const unique=(values)=>new Set(values).size===values.length;
const same=(actual,expected)=>Array.isArray(actual)&&actual.length===expected.length&&actual.every((value,i)=>value===expected[i]);
const demand=(valid,what)=>{if(!valid) throw new Error('Итоговый банк: '+what);};

function counts(values,expected) {
  const tally=new Map();
  for(const value of values) tally.set(value,(tally.get(value)??0)+1);
  const pairs=Object.entries(expected);
  return tally.size===pairs.length&&pairs.every(([key,n])=>tally.get(key)===n);
}

function validateQuestions(questions) {
  demand(Array.isArray(questions)&&questions.length===80,'требуется 80 вопросов');
  const byId=new Map();
  for(const q of questions) {
    const knowledge=q?.kind==='knowledge';
    const idPattern=knowledge?/^KD-F-K(0[1-9]|[1-3][0-9]|40)$/:/^KD-F-A(0[1-9]|[1-3][0-9]|40)$/;
    const chapter=finalChapters.indexOf(q?.chapter)+1;
    demand(q&&(knowledge||q.kind==='analysis')&&idPattern.test(q.id)&&!byId.has(q.id)&&chapter>0&&q.chapterNumber===chapter&&
      q.part===(chapter<=5?1:chapter<=9?2:3)&&text(q.chapterName)&&['M','H'].includes(q.level)&&
      q.difficulty===(q.level==='M'?'средняя':'повышенная')&&
      (knowledge?q.category==='сюжет':['мотив','сопоставление','идея'].includes(q.category)), 'ID, глава, тип или уровень вопроса');
    demand(text(q.prompt)&&list(q.criteria)&&q.criteria.length===2&&q.answer===q.criteria.join(' ')&&
      list(q.episodeTags)&&q.episodeTags.length>0&&unique(q.episodeTags)&&[25,30,35].includes(q.estimatedSeconds), 'ключ или метки вопроса '+q.id);
    demand(q.source===source(q.chapter)&&list(q.sourceChapters)&&q.sourceChapters[0]===q.chapter&&unique(q.sourceChapters)&&
      q.sourceChapters.every((value)=>finalChapters.includes(value))&&same(q.sources,q.sourceChapters.map(source)), 'источник вопроса '+q.id);
    byId.set(q.id,q);
  }
  const knowledge=questions.filter((q)=>q.kind==='knowledge'),analysis=questions.filter((q)=>q.kind==='analysis');
  demand(unique(questions.map((q)=>q.prompt))&&counts(knowledge.map((q)=>q.level),{M:28,H:12})&&
    counts(analysis.map((q)=>q.level),{M:12,H:28})&&counts(analysis.map((q)=>q.category),{мотив:12,сопоставление:13,идея:15}),
    'распределение вопросов по типу, сложности или категории');
  return byId;
}

export function adaptFinalBank(meta,raw) {
  demand(meta.id===finalBankId&&meta.version===finalVersion&&meta.subject==='Литература'&&meta.grade===8&&
    meta.count===60&&same(meta.topics,[finalTopic]),'несовместимая запись каталога');
  demand(raw?.schema===finalFormat&&raw.version==='2.0.0-pilot'&&raw.status==='pilot'&&raw.grade===8&&
    text(raw.title)&&same(raw.chapters,finalChapters)&&raw.readingSeconds===10&&raw.answerSeconds===60&&
    Object.keys(raw.grading??{}).length===4&&same(raw.grading?.[2],[0,1])&&raw.grading[3]===2&&raw.grading[4]===3&&raw.grading[5]===4&&
    same(raw.sources,[sourceBase+'.htm']),'формат, версия, регламент, шкала или источник');
  const byId=validateQuestions(raw.questions);
  demand(Array.isArray(raw.tickets)&&raw.tickets.length===60,'требуется 60 билетов');
  const pairs=new Set();
  const uses=new Map();
  const series=[[],[]];
  const tickets=raw.tickets.map((ticket,index)=>{
    const n=index+1, group=index<finalSeriesSize?1:2;
    demand(ticket?.id==='KDF2-'+pad(n)&&ticket.number===n&&ticket.series===group&&
      list(ticket.questions)&&ticket.questions.length===2,'ID, номер или серия билета '+n);
    const [a,b]=ticket.questions.map((id)=>byId.get(id));
    const family=ticket.questions.join(' | ');
    demand(a?.kind==='knowledge'&&b?.kind==='analysis'&&a.level!==b.level&&a.part!==b.part&&
      !a.episodeTags.some((tag)=>b.episodeTags.includes(tag))&&!pairs.has(family)&&
      ticket.difficultyProfile==='средняя + повышенная'&&ticket.estimatedAnswerSeconds===a.estimatedSeconds+b.estimatedSeconds,
      'пара, сложность, время или пересечение эпизодов в билете '+n);
    pairs.add(family);
    series[group-1].push(a,b);
    for(const id of ticket.questions) uses.set(id,(uses.get(id)??0)+1);
    const number=pad(n,3);
    return {id:'KDF2-'+number,number,topic:finalTopic,family,lexemes:[...ticket.questions],
      blocks:[a,b].map((q,i)=>({label:i===0?'А':'Б',title:titles[i],instruction,
        items:[{prompt:q.prompt,answer:q.answer,sign:'2 балла',details:'1 балл: '+partial[i]+' 0 баллов: Нет верного содержания.',
          alternatives:variants[i]}]}))};
  });
  for(const questions of series) {
    const knowledge=questions.filter((q)=>q.kind==='knowledge'),analysis=questions.filter((q)=>q.kind==='analysis');
    demand(unique(questions.map((q)=>q.id))&&[knowledge,analysis].every((group)=>new Set(group.map((q)=>q.chapter)).size===14)&&
      counts(analysis.map((q)=>q.category),{мотив:9,сопоставление:10,идея:11}), 'состав серии из 30 билетов');
  }
  demand(counts([...uses.values()].map(String),{1:40,2:40}),'частота использования вопросов');
  return {title:raw.title,status:raw.status,grading,reading:10,answer:60,tickets};
}
