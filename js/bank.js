import {literatureSubject,sameChapters,ticketChapters,workInfo} from './bank-context.js';
import {adaptFinalBank,finalBankId,finalFormat,finalSnapshotHash,finalSourceHash} from './final-bank.js';

export const letters = ['А', 'Б', 'В'];
export const normalizeNumber = (value) => /^\d{1,3}$/.test(value.trim()) && +value > 0
  ? String(+value).padStart(3, '0') : null;

const string = (x) => typeof x === 'string' && x.trim().length > 0;
const list = (x) => Array.isArray(x) && x.every(string);
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const version = (x) => typeof x === 'string' && /^\d+\.\d+\.\d+$/.test(x);
const integer = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
const fields = (x, keys) => object(x) && keys.every((key) => string(x[key]));
const demand = (yes, label) => { if (!yes) throw new Error('Банк: ' + label); };
const types = ['dn', 'dp', 'sn', 'sp'];

export function verifiedTiming(reading, answer) {
  return integer(reading, 0, 60) && integer(answer, 10, 300);
}

function participle(raw, meta) {
  demand(raw.schema_version === '2.0' && raw.bank_version === meta.version, 'несовместимая версия');
  demand(fields(raw, ['status', 'title']) && fields(raw.instructions, ['A','B','C']) &&
    list(raw.notes) && object(raw.validation), 'неполное описание');
  const reading = raw.timing?.reading_seconds;
  const answer = raw.timing?.answer_seconds;
  demand(verifiedTiming(reading, answer), 'недопустимый регламент');
  demand(Array.isArray(raw.tickets) && raw.tickets.length === meta.count, 'неверное количество билетов');
  const tickets = raw.tickets.map(({id, number, topic, grade, limit_seconds, A, B, C, design}, index) => {
    const expected = String(index + 1).padStart(3, '0');
    demand(number === expected && id === 'PR7-' + expected && meta.topics.includes(topic) &&
      grade === meta.grade && limit_seconds === reading + answer, 'номер, тема или регламент билета ' + expected);
    demand(fields(A, ['question','answer','skill','semantic_family','required_reasoning','review_status']) &&
      list(A.lexical_ids) && list(A.rule_ids) && integer(A.estimated_seconds, 1, 360) &&
      typeof A.yes === 'boolean' && typeof A.alternative_examples_allowed === 'boolean', id + ', блок А');
    demand(Array.isArray(B) && B.length === 2 && B.every((b, i) =>
      fields(b, ['source','requested','reason','skill','lemma','required_reasoning']) &&
      b.id === id + '-B' + (i + 1) && types.includes(b.type) && typeof b.possible === 'boolean' &&
      (b.possible ? string(b.answer) : b.answer === null) && list(b.rule_ids) &&
      list(b.accepted_answers) && integer(b.estimated_seconds, 1, 360)), id + ', блок Б');
    demand(Array.isArray(C) && C.length === 2 && C.every((c, i) =>
      fields(c, ['root','prompt','answer','reason','skill','required_reasoning']) &&
      c.id === id + '-C' + (i + 1) && types.includes(c.kind) && ['past','present'].includes(c.time) &&
      (c.mode === 'verify' ? typeof c.correct_as_shown === 'boolean' :
        c.mode === 'fill' && c.correct_as_shown === null) && list(c.rule_ids) &&
      list(c.accepted_answers) && integer(c.estimated_seconds, 1, 360)), id + ', блок В');
    demand(fields(design, ['challenge','theory_skill','semantic_family','complexity','review_status']) &&
      list(design.lexical_ids) && list(design.misconception_ids) &&
      integer(design.estimated_seconds, 1, 360), id + ', параметры отбора');
    const blocks = [
      {label:'А', title:'Теория и доказательство', instruction:raw.instructions.A, items:[
        {prompt:A.question, answer:A.answer, sign:A.yes ? 'Да' : 'Нет',
          details:A.required_reasoning, alternatives:A.alternative_examples_allowed ? ['Допустимы другие корректные примеры.'] : []}
      ]},
      {label:'Б', title:'Образование причастий', instruction:raw.instructions.B, items:B.map((b) => ({
        prompt:b.source, request:b.requested, answer:b.answer ?? 'Невозможно', sign:b.possible ? 'Возможно' : 'Невозможно',
        reason:b.reason, details:b.required_reasoning, alternatives:b.accepted_answers
      }))},
      {label:'В', title:'Правописание', instruction:raw.instructions.C, items:C.map((c) => ({
        prompt:c.prompt, answer:c.answer, sign:c.mode === 'fill' ? 'Вставить' : c.correct_as_shown ? 'Верно' : 'Исправить',
        reason:c.reason, details:c.required_reasoning, alternatives:c.accepted_answers
      }))}
    ];
    return {id, number, topic, blocks, lexemes:design.lexical_ids, family:design.semantic_family};
  });
  return {title:raw.title, status:raw.status, grading:raw.grading, reading, answer, tickets};
}

export function validateBank(bank) {
  demand(fields(bank,['id','version','title','subject','status']) && version(bank.version) && list(bank.topics) &&
    bank.topics.length && fields(bank.grading,['2','3','4','5']) && verifiedTiming(bank.reading,bank.answer) &&
    Array.isArray(bank.tickets) && bank.tickets.length > 0 && bank.tickets.length <= 999, 'неполный или пустой снимок');
  const ids = new Set(), numbers = new Set();
  for (const ticket of bank.tickets) {
    demand(fields(ticket,['id','number','topic','family']) && normalizeNumber(ticket.number) === ticket.number &&
      !ids.has(ticket.id) && !numbers.has(ticket.number) && list(ticket.lexemes) &&
      Array.isArray(ticket.blocks) && ticket.blocks.length &&
      ticket.blocks.every((block) => fields(block,['label','title','instruction']) &&
        Array.isArray(block.items) && block.items.length &&
        block.items.every((item) => fields(item,['prompt','answer','sign']) && list(item.alternatives) &&
          ['request','reason','details'].every((key) => item[key] === undefined || typeof item[key] === 'string'))),
      'недопустимая структура или повтор номера');
    ids.add(ticket.id);
    numbers.add(ticket.number);
  }
  return bank;
}

export function adaptBank(meta, raw) {
  demand(fields(meta,['id','version','subject','format']) && list(meta.topics), 'неверная запись каталога');
  const {id, version, subject, grade, topics} = meta;
  demand(['pr7-v2','blocks-v1',finalFormat].includes(meta.format), 'неизвестный формат ' + meta.format);
  demand((id===finalBankId)===(meta.format===finalFormat),'несовместимый формат итогового банка');
  if(meta.format===finalFormat) return validateBank({...adaptFinalBank(meta,raw),id,version,subject,grade,topics});
  const model = meta.format === 'pr7-v2' ? participle(raw, meta) : raw;
  const bank=validateBank({...model,id,version,subject,grade,topics});
  const work=workInfo(id);
  if (work) {
    demand(subject===literatureSubject&&topics.length===1&&meta.count===48&&bank.tickets.length===meta.count&&bank.reading===10&&bank.answer===work.answer&&
      bank.tickets.every((ticket,index)=>{
        const number=String(index+1).padStart(3,'0');
        return ticket.number===number&&ticket.id===work.prefix+number&&ticket.topic===topics[0]&&
          ticket.blocks.length===2&&sameChapters(ticketChapters(ticket),work.chapters)&&
          ticket.blocks.every((block,i)=>block.label===letters[i]&&block.items.length===1);
      }), 'неверный состав литературного комплекта '+id);
  }
  return bank;
}

export function publicTicket(ticket) {
  return {number:ticket.number, blocks:ticket.blocks.map(({label,title,instruction,items}) => ({
    label,title,instruction,items:items.map(({prompt,request}) => ({prompt,request}))
  }))};
}

export function matchingBanks(banks, topics) {
  return banks.filter((bank) => topics.length && topics.every((topic) => bank.topics.includes(topic)));
}

const snapshotVersion=1;
const shaPattern=/^[a-f0-9]{64}$/;
async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]
    .map((x)=>x.toString(16).padStart(2,'0')).join('');
}

function snapshotContent(bank) {
  const {id,version,subject,grade,topics,title,status,reading,answer,hash,key}=bank;
  const grading=Object.fromEntries(['2','3','4','5'].map((n)=>[n,bank.grading[n]]));
  const tickets=bank.tickets.map(({id,number,topic,family,lexemes,blocks})=>({
    id,number,topic,family,lexemes,
    blocks:blocks.map(({label,title,instruction,items})=>({
      label,title,instruction,
      items:items.map(({prompt,request,answer,sign,reason,details,alternatives})=>({
        prompt,request,answer,sign,reason,details,alternatives
      }))
    }))
  }));
  return {id,version,subject,grade,topics,title,status,reading,answer,hash,key,grading,tickets};
}

function canonicalSnapshot(bank) {
  return JSON.stringify(snapshotContent(bank),(_,value)=>object(value)?
    Object.fromEntries(Object.keys(value).sort().map((key)=>[key,value[key]])):value);
}

export async function sealBank(bank,{allowLegacy=true}={}) {
  validateBank(bank);
  demand(typeof bank.hash==='string' && shaPattern.test(bank.hash) &&
    bank.key===bank.id+'@'+bank.version+'#'+bank.hash,'недопустимый идентификатор снимка');
  const canonical=canonicalSnapshot(bank);
  const snapshotHash=await sha256(new TextEncoder().encode(canonical));
  demand(bank.id!==finalBankId||bank.hash===finalSourceHash&&snapshotHash===finalSnapshotHash,
    'итоговый снимок не совпадает с утверждённой редакцией');
  const legacy=bank.snapshotVersion===undefined&&bank.snapshotHash===undefined;
  demand(legacy?allowLegacy:bank.snapshotVersion===snapshotVersion&&bank.snapshotHash===snapshotHash,
    'контрольная сумма снимка не совпадает');
  return {...JSON.parse(canonical),snapshotVersion,snapshotHash};
}

export function combineBanks(...groups) {
  const found=new Map();
  for (const bank of groups.flat()) {
    const identity=JSON.stringify([bank.id,bank.version]);
    const existing=found.get(identity);
    demand(!existing||(existing.key===bank.key&&canonicalSnapshot(existing)===canonicalSnapshot(bank)),
      'разные снимки для '+bank.id+' v'+bank.version);
    if (!existing || (existing.snapshotHash===undefined && bank.snapshotHash!==undefined)) found.set(identity,bank);
  }
  return [...found.values()];
}

const base = new URL('../', import.meta.url);
async function get(path) {
  const response = await fetch(new URL(path,base));
  if (!response.ok) throw new Error('Не удалось загрузить ' + path + ' (' + response.status + ').');
  return response;
}
export async function loadBanks() {
  const catalog = await (await get('data/catalog.json')).json();
  const banks=await Promise.all(catalog.map(async (meta) => {
    const bytes = await (await get(meta.path)).arrayBuffer();
    const hash=await sha256(bytes);
    demand(meta.id!==finalBankId||hash===finalSourceHash,'контрольная сумма источника итогового банка не совпадает');
    return sealBank({...adaptBank(meta,JSON.parse(new TextDecoder().decode(bytes))),hash,key:meta.id+'@'+meta.version+'#'+hash});
  }));
  return combineBanks(banks);
}

export async function publicBankFile(bank) {
  return {format:'oralis-public-bank',version:1,bank:await sealBank(bank)};
}

export async function parsePublicBank(text) {
  const data=JSON.parse(text);
  demand(data?.format==='oralis-public-bank'&&data.version===1,'ожидается публичный файл банка Oralis');
  return sealBank(data.bank,{allowLegacy:false});
}
