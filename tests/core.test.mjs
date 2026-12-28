import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {adaptBank,publicTicket,normalizeNumber,matchingBanks} from '../js/bank.js';
import {createSession,transition,selection,estimate,pickTicket,currentAttempt,shuffle} from '../js/session.js';
import {newClock,tick,readClock,clockText} from '../js/timer.js';
import {textTable,parseTable,previewNames,duplicates,applyRoster,rosterJson} from '../js/roster.js';
import {readWorkbook,workbookRows,writeWorkbook} from '../js/workbook.js';
import {calculate,rowsFor,tables,csv,backup,parseBackup} from '../js/results.js';

const load=(name)=>file(new URL('../'+name,import.meta.url));
const json=(name)=>JSON.parse(load(name));
const fixture=(name)=>load('tests/fixtures/'+name).toString('utf8');
const raw=json('data/prichastie_7_bank_120_v2.json');
const metadata=json('data/catalog.json')[0];
const withRef=(b,hash='a'.repeat(64))=>({...b,hash,key:b.id+'@'+b.version+'#'+hash});
const bank=withRef(adaptBank(metadata,raw),createHash('sha256').update(load('data/prichastie_7_bank_120_v2.json')).digest('hex'));
const fixtureClasses=json('tests/fixtures/demo_classes.json').classes;
const rosters=fixtureClasses.map((r)=>({...r,archived:false,revision:0,updatedAt:123,
  students:r.students.map((s)=>({...s,fullName:s.displayName,displayName:'',active:true}))}));
const class7=rosters[0];
const scenario=json('tests/fixtures/scenario_7a.json');
const config=(r=class7)=>({present:r.students.map((p)=>p.id),title:'Причастие',date:'2026-12-07',
  topics:['Причастие'],settings:{delivery:'auto',reading:10,answer:80,nameMode:'short',planned:70}});
const start=(cfg=config(),b=bank)=>createSession(class7,b,cfg,()=>0.99999,0);
const run=(s,type,options={},b=bank,elapsed=0)=>transition(s,{type,...options},b,{rng:()=>0,now:(s.updatedAt??0)+1000,elapsed});
const eq=(a,b)=>assert.deepEqual(a,b);
const workbookContext={ArrayBuffer,Uint8Array};
runInNewContext(load('vendor/xlsx-0.20.3.js').toString('utf8'),workbookContext);
const X=workbookContext.XLSX;

test('A03–A04: manifest, исходный банк, размеры и проектные распределения',()=>{
  let files=0;
  for (const line of load('MANIFEST.sha256').toString('utf8').trim().split(/\r?\n/)) {
    const [sha,name]=line.split(/\s+/,2);
    assert.equal(createHash('sha256').update(load(name)).digest('hex'),sha,name);
    files++;
  }
  assert.equal(files,27);
  assert.equal(bank.tickets.length,120);
  const count=(values)=>values.reduce((o,v)=>(o[v]=(o[v]??0)+1,o),{});
  eq(count(raw.tickets.map((t)=>t.A.yes)),{true:60,false:60});
  eq(count(raw.tickets.map((t)=>t.B.map((b)=>+b.possible).join(''))),{'00':30,'01':30,'10':30,'11':30});
  eq(count(raw.tickets.flatMap((t)=>t.B.map((b)=>b.type))),{dn:62,dp:60,sn:61,sp:57});
  eq(count(raw.tickets.flatMap((t)=>t.C.map((c)=>c.kind))),{dn:60,dp:60,sn:60,sp:60});
  eq(count(raw.tickets.flatMap((t)=>t.C.map((c)=>c.mode))),{fill:156,verify:84});
});
test('A05: дубликат, отсутствующее поле, неверный тип и противоречивый ключ',()=>{
  for (const damage of [
    (r)=>r.tickets[1].id=r.tickets[0].id,
    (r)=>delete r.tickets[1].A.question,
    (r)=>r.tickets[1].B[0].possible='false',
    (r)=>r.tickets[1].C[0].correct_as_shown=42,
    (r)=>r.tickets[0].B[0].answer='строка'
  ]) {
    const copy=structuredClone(raw);
    damage(copy);
    assert.throws(()=>adaptBank(metadata,copy),/Банк/);
  }
  assert.equal(run(start(),'begin').usedTicketIds.length,1);
});
test('A06, F05: все условия, признаки и ключи без исправления исходных строк',()=>{
  for (const [i,t] of raw.tickets.entries()) {
    const normalized=bank.tickets[i];
    const {blocks}=publicTicket(normalized);
    eq(blocks.map((b)=>b.items.map((item)=>item.prompt)),[[t.A.question],t.B.map((b)=>b.source),t.C.map((c)=>c.prompt)]);
    eq(blocks[1].items.map((item)=>item.request),t.B.map((b)=>b.requested));
    eq(blocks.map((b)=>b.instruction),Object.values(raw.instructions));
    assert.equal(normalized.blocks[0].items[0].answer,t.A.answer);
    assert.equal(normalized.blocks[0].items[0].details,t.A.required_reasoning);
    for(const [index,items] of [t.B,t.C].entries()) for(const [j,item] of items.entries()) {
      const actual=normalized.blocks[index+1].items[j];
      assert.equal(actual.answer,item.answer??'Невозможно');
      assert.equal(actual.reason,item.reason);
      assert.equal(actual.details,item.required_reasoning);
      eq(actual.alternatives,item.accepted_answers);
    }
    assert.ok(blocks.every((b)=>b.items.every((item)=>Object.keys(item).length===2)));
  }
});
test('A07–A09: другой формат, версия, меньший регламент и покрытие тем',()=>{
  const alternative=withRef(adaptBank({...metadata,format:'blocks-v1',version:'2.1.0'},{
    ...bank,reading:0,answer:20,tickets:bank.tickets.slice(0,4).map((t)=>({...t,blocks:t.blocks.slice(0,2)}))
  }));
  const c=config();
  c.present=c.present.slice(0,3);
  c.settings.reading=alternative.reading;c.settings.answer=alternative.answer;
  const s=run(start(c,alternative),'begin',{},alternative);
  assert.equal(currentAttempt(s).clock.answer,20000);
  assert.equal(alternative.tickets[0].blocks.length,2);
  assert.equal(run(s,'grade',{grade:5},alternative).results[0].grade,5);
  eq(matchingBanks([bank,alternative],['Причастие','Деепричастие']),[]);
  assert.equal(s.bankVersion,'2.1.0');
  assert.equal(s.bankKey,alternative.key);
  assert.notEqual(s.bankKey,bank.key);
});
test('B02, B09–B12: 150 учеников, листы, CSV, кавычки, пробелы, ручная модель, недоверенные значения',()=>{
  assert.equal(X.version,'0.20.3');
  const bytes=Uint8Array.from(load('tests/fixtures/demo_rosters.xlsx'));
  const book=readWorkbook(X,bytes.buffer);
  for (const [index,prefix] of ['7a','7g','8a','8b','8g'].entries()) {
    const count=rosters[index].students.length;
    const paste=previewNames(textTable(fixture(prefix+'_paste.txt'),true),0,false);
    const csvRows=previewNames(textTable(fixture(prefix+'_roster.csv')),0,true);
    const xRows=previewNames(workbookRows(X,book,book.SheetNames[index]),0,true);
    assert.equal(paste.length,count);
    eq(paste,csvRows);
    eq(JSON.stringify(paste),JSON.stringify(xRows));
  }
  assert.equal(rosters.reduce((n,r)=>n+r.students.length,0),150);
  const rows=previewNames(textTable(fixture('import_edge_cases.csv')),0,true);
  eq(rows,previewNames(textTable(fixture('import_edge_cases.txt'),true),0,false));
  assert.equal(rows.length,4);
  assert.equal(duplicates(rows).length,1);
  assert.ok(rows.some((p)=>p.fullName.includes('-')));
  const saved=applyRoster([],rows,'add');
  assert.equal(new Set(saved.map((p)=>p.id)).size,4);
  eq(applyRoster(saved,rows,'replace').map((p)=>p.id),saved.map((p)=>p.id));
  assert.throws(()=>previewNames(textTable(fixture('unsafe_cells.csv')),0,true));
  assert.throws(()=>readWorkbook(X,new Uint8Array([0,1,2]).buffer),/XLSX/);
  eq(rosterJson(JSON.stringify({format:'oralis-roster',version:1,students:saved})).length,4);
  assert.throws(()=>rosterJson(fixture('demo_classes.json')));
  const formula=writeWorkbook(X,{Тест:[['ФИ'],[{t:'n',v:3,f:'1+2'}]]});
  const fBook=readWorkbook(X,formula);
  assert.throws(()=>previewNames(workbookRows(X,fBook,'Тест'),0,true));
});
test('B03–B08, C01–C02, C07–C08: снимок, отсутствие, уход, расчёт, строгий резерв, полный сеанс',()=>{
  const cfg=config();
  cfg.present=cfg.present.filter((id)=>!scenario.initialAbsentIds.includes(id));
  let s=start(cfg);
  assert.equal(s.queue.length,27);
  eq(s.queue,shuffle(cfg.present,()=>0.99999));
  assert.notDeepEqual(s.queue,shuffle(cfg.present,()=>0));
  assert.equal(estimate(30,90),55);
  assert.equal(estimate(30,70),45);
  assert.ok(selection(bank,cfg.topics,cfg.settings,0));
  assert.ok(selection({...bank,tickets:[]},cfg.topics,cfg.settings,1));
  assert.ok(selection(bank,cfg.topics,{reading:1,answer:5},1));
  assert.ok(selection({...bank,tickets:bank.tickets.slice(0,29)},cfg.topics,cfg.settings,30));
  assert.equal(selection({...bank,tickets:bank.tickets.slice(0,30)},cfg.topics,cfg.settings,30),'');
  const choice=s.queue[8];
  s=run(s,'order',{studentId:choice});
  assert.equal(s.queue[0],choice);
  s=run(s,'begin');
  assert.equal(s.currentStudentId,choice);
  s=run(s,'leave',{studentId:scenario.departureBeforeAnswerId});
  s=run(s,'arrive',{studentId:scenario.lateArrivalId});
  assert.equal(s.attendance[scenario.departureBeforeAnswerId],'left_ungraded');
  for(let i=0;i<27;i++) {
    const id=s.currentStudentId,ticket=s.currentAttemptId;
    s=run(s,'grade',{grade:2+i%4});
    eq([s.results.at(-1).studentId,s.results.at(-1).attemptId],[id,ticket]);
  }
  assert.equal(s.state,'completed');
  assert.equal(new Set(s.results.map((r)=>r.studentId)).size,27);
  assert.equal(new Set(s.usedTicketIds).size,27);
  assert.throws(()=>run(s,'grade',{grade:5}));
  assert.equal(s.classSnapshot.students[0].fullName,class7.students[0].fullName);
  const edited=structuredClone(class7);
  edited.students[0].fullName='Другое имя';
  assert.notEqual(s.classSnapshot.students[0].fullName,edited.students[0].fullName);
});
test('C03–C06, C09–C10, D05: замены до исчерпания, отложение и ослабление мягких фильтров',()=>{
  let s=run(start(),'begin');
  const studentId=s.currentStudentId;
  for(const reason of ['interference','technical','task']) {
    s=run(s,'replace',{reason},bank,95000);
    assert.equal(s.currentStudentId,studentId);
    assert.equal(currentAttempt(s).clock.spent,0);
  }
  assert.equal(s.usedTicketIds.length,4);
  assert.equal(s.results.length,0);
  eq(s.events.filter((e)=>e.type==='replace').map((e)=>e.reason),['interference','technical','task']);
  s=run(s,'defer');
  assert.equal(s.queue.at(-1),studentId);
  while (s.currentStudentId!==studentId) s=run(s,'grade',{grade:3});
  assert.equal(currentAttempt(s).clock.spent,0);
  for(let i=s.usedTicketIds.length;i<120;i++) s=run(s,'replace',{reason:'interference'});
  const attempt=s.currentAttemptId;
  s=run(s,'replace',{reason:'interference'});
  assert.equal(s.state,'paused');
  assert.equal(s.blocked,true);
  assert.equal(s.currentAttemptId,attempt);
  assert.equal(new Set(s.usedTicketIds).size,120);
  const one=bank.tickets[0],two={...one,id:'other'};
  const pick=pickTicket({tickets:[one,two]},[one.id],()=>0);
  assert.equal(pick.ticket.id,two.id);
  assert.equal(pick.filter,'lexical-and-family-relaxed');
});
test('D01–D05, D12: фазы, точность, пауза, увеличение, восстановление и ранняя оценка',()=>{
  const clock=newClock(10,80);
  eq(readClock(clock),{readingMs:0,answerMs:0,remainingMs:10000,phase:'Ознакомление'});
  assert.equal(readClock(tick(clock,10000)).remainingMs,80000);
  assert.equal(readClock(tick(clock,200000)).phase,'Время истекло');
  assert.equal(clockText(readClock(tick(clock,200000)).remainingMs),'00:00');
  let s=run(start(),'begin');
  s=run(s,'pause',{reason:'Прерывание'},bank,24833);
  assert.equal(currentAttempt(s).clock.spent,24833);
  s=transition(s,{type:'begin'},bank,{now:s.updatedAt+20000});
  assert.equal(currentAttempt(s).clock.paused,20000);
  s=run(s,'checkpoint',{},bank,65000);
  assert.equal(currentAttempt(s).clock.spent,89833);
  s=run(s,'recover');
  assert.equal(currentAttempt(s).clock.spent,89833);
  s=run(s,'extra',{seconds:15,reason:'Обоснование'});
  assert.equal(currentAttempt(s).clock.extra,15000);
  s=run(run(s,'begin'),'grade',{grade:3},bank,10);
  assert.equal(s.results[0].grade,3);
  assert.equal(s.attempts[0].accurate,false);
  const completed=run(s,'completed',{reason:'Учитель завершил проверочную'});
  assert.equal(completed.state,'completed');
  assert.equal(completed.results.length,1);
  assert.equal(completed.currentAttemptId,null);
  assert.equal(completed.attempts.at(-1).status,'interrupted');
  assert.equal(completed.events.at(-1).reason,'Учитель завершил проверочную');
  assert.ok(completed.queue.every((id)=>completed.results.every((r)=>r.studentId!==id)));
});
test('D08–D09, E10–E11, G06: отмена, следующая попытка, редакции, копия и отказ до записи',async ()=>{
  let s=run(start(),'begin');
  const first=s.currentStudentId;
  s=run(s,'grade',{grade:2});
  const second=s.currentStudentId;
  const spent=s.usedTicketIds[1];
  s=run(s,'undo');
  assert.equal(s.currentStudentId,first);
  assert.equal(s.queue[0],second);
  assert.equal(s.attempts[1].status,'interrupted');
  assert.equal(s.results.filter((r)=>r.supersededAt===null).length,0);
  s=run(s,'correct',{studentId:first,grade:4,reason:'Ошибка ввода'});
  assert.equal(s.currentStudentId,second);
  assert.notEqual(s.usedTicketIds.at(-1),spent);
  s=run(s,'unfinished');
  s=run(s,'correct',{studentId:first,grade:5,reason:'Уточнение'});
  eq(s.results.map((r)=>r.grade),[2,4,5]);
  assert.equal(calculate(s).mean,5);
  const payload=await backup({classes:rosters,sessions:[s],banks:[bank]});
  eq(await parseBackup(JSON.stringify(payload)),JSON.parse(JSON.stringify(payload)));
  const copy=JSON.parse(JSON.stringify(payload));
  copy.sessions[0].usedTicketIds[0]='INVALID';
  await assert.rejects(parseBackup(JSON.stringify(copy)),/Копия/);
  await assert.rejects(parseBackup('{"format":"oralis-backup","version":4}'));
});
test('F04: нормализация номера и неверный ввод',()=>{
  for(const value of ['1','01','001']) assert.equal(normalizeNumber(value),'001');
  assert.equal(normalizeNumber('120'),'120');
  for(const value of ['0','00','текст','-1','1e2']) assert.equal(normalizeNumber(value),null);
  assert.equal(bank.tickets.find((t)=>t.number===normalizeNumber('121')),undefined);
});
test('G01–G05: знаменатели, полные выдачи, типы XLSX и CSV',()=>{
  const c=config();c.present=c.present.slice(0,5);
  let s=run(start(c),'begin');
  assert.equal(calculate(s).mean,null);
  assert.ok(tables(s,bank).Ведомость.every((r)=>r[1]===null || r[1]==='Отметка'));
  s=run(run(s,'replace',{reason:'task'}),'replace',{reason:'technical'});
  s=run(s,'grade',{grade:2});
  assert.equal(calculate(s).ratio,.5);
  for(const grade of [3,4,5]) s=run(s,'grade',{grade});
  const m=calculate(s);
  eq([m.mean,m.success,m.quality,m.checked,m.ungraded,m.absent],[3.5,.75,.5,4,1,25]);
  const output=writeWorkbook(X,tables(s,bank));
  const read=readWorkbook(X,output);
  const sheet=read.Sheets.Ведомость;
  assert.ok(Object.values(sheet).some((cell)=>cell.t==='n'&&cell.v===2));
  assert.ok(Object.values(sheet).some((cell)=>cell.t==='s'&&cell.v==='001')||
    Object.values(read.Sheets.Попытки).some((cell)=>cell.t==='s'&&cell.v==='001'));
  const ordered=rowsFor(s,bank,'call');
  assert.equal(ordered[0].position,1);
  const unsafe=['Дефис-Ё','с "кавычкой"\nстрока','=1+1','+1','-2','@A','  =опасно'];
  const encoded=csv([unsafe]);
  assert.equal(encoded.charCodeAt(0),0xfeff);
  const cells=parseTable(encoded,';')[0];
  eq(cells,[...unsafe.slice(0,2),...unsafe.slice(2).map((v)=>"'"+v)]);
  assert.ok(Object.values(read.Sheets.Ведомость).every((cell)=>!cell.f));
});

