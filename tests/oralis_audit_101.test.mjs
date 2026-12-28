// Adapted and extended from the repeat independent audit for Oralis 1.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {adaptBank,sealBank} from '../js/bank.js';
import {createSession,transition} from '../js/session.js';
import {backup,parseBackup} from '../js/results.js';
const original=adaptBank(JSON.parse(file(new URL('../data/catalog.json',import.meta.url)))[0],JSON.parse(file(new URL('../data/prichastie_7_bank_120_v2.json',import.meta.url))));
const id='audit-101',hash='b'.repeat(64);
const bank=await sealBank({...original,id,hash,key:id+'@'+original.version+'#'+hash,tickets:original.tickets.slice(0,5)});
const roster={id:'audit-class',name:'7А',students:[1,2].map(n=>({id:'s'+n,fullName:'Тестовый Ученик'+n,displayName:'',active:true})),revision:0,archived:false,updatedAt:1};
const cfg={present:['s1','s2'],title:'Причастие',date:'2026-12-07',topics:['Причастие'],settings:{delivery:'auto',reading:10,answer:80,nameMode:'number',planned:70}};
async function fixture(){
 let s=createSession(roster,bank,cfg,()=>.99,0);
 s=transition(s,{type:'begin'},bank,{now:1,rng:()=>0});
 s=transition(s,{type:'grade',grade:5},bank,{now:1001,elapsed:1000,rng:()=>0});
 const copy=await backup({classes:[roster],sessions:[s],banks:[bank]});
 await parseBackup(JSON.stringify(copy));
 return copy;
}
for(const type of ['grade','issue']) test('AUD-07: reject a backup missing '+type+' events',async()=>{
 const copy=await fixture();
 copy.sessions[0].events=copy.sessions[0].events.filter(e=>e.type!==type);
 await assert.rejects(parseBackup(JSON.stringify(copy)),/Копия/);
});
for (const type of ['grade','issue']) test('AUD-07: reject a duplicate '+type+' with a fresh ID',async ()=>{
 const copy=await fixture();
 const {events}=copy.sessions[0];
 const index=events.findIndex((event)=>event.type===type);
 events.splice(index+1,0,{...events[index],id:'duplicate-'+type});
 await assert.rejects(parseBackup(JSON.stringify(copy)),/журнал/);
});
test('AUD-07: issue time and result time match the saved records',async ()=>{
 for (const change of [
  (s)=>{s.attempts[0].startedAt=0;},
  (s)=>{s.events.find((event)=>event.type==='grade').value=4;}
 ]) {
  const copy=await fixture();
  change(copy.sessions[0]);
  await assert.rejects(parseBackup(JSON.stringify(copy)),/журнал/);
 }
});
test('AUD-07: intact 1.0.0 and 1.0.1 backups keep both links',async ()=>{
 for (const version of [1,2]) {
  const copy=JSON.parse(JSON.stringify(await fixture()));
  copy.version=version;
  if (version===1) {
   delete copy.banks[0].snapshotHash;
   delete copy.banks[0].snapshotVersion;
  }
  assert.deepEqual((await parseBackup(JSON.stringify(copy))).sessions,copy.sessions);
 }
});
