import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {adaptBank,sealBank} from '../js/bank.js';

export const books=[
  {id:'lit-7-taras-bulba-iv-v',name:'Тарас Бульба',file:'Oralis_Taras_Bulba_IV_V_v2',chapters:['IV','V'],
    longest:'027',hash:'abe877a3ae6196320debd26e476ecec1bf59168d2d783575a65e79fde0a90c1b',
    poolHash:'25fde46b795556897bf0c617ddd7e660d376030bbedcc54275adc923c072b033',
    publicHash:'8cd0da6f22fd41aebc7c2178b7473230efd6acb48f16aac791418215c80081f8'},
  {id:'lit-8-kapitanskaya-dochka-vi-vii',name:'Капитанская дочка',file:'Oralis_Kapitanskaya_Dochka_VI_VII_v2',
    chapters:['VI','VII'],longest:'044',hash:'ec82baffb04b0712acf659bf2b6f492f39cebe23aa96d66b3845cecff1395364',
    poolHash:'63e39483b197276ec5b170c7c318620037a5c7fc0d2bf87b65449b3f839619da',
    publicHash:'f3ccac6c58dc89bb301ba89763d3302e8febe6376c1a60f620604c558514c0c7'}
];
export const sourceFile=(book,kind)=>'reference/literature/'+book.file+'_'+kind+'.json';
export const tarasContinuation={id:'lit-7-taras-bulba-vi-vii',name:'Тарас Бульба',chapters:['VI','VII'],
  hash:'f4cf5b597eafeaad601828f0203aa852a132e4adbbe1c8ba6e69f4e32dbfa1d4'};
export const tarasVIII_IX={id:'lit-7-taras-bulba-viii-ix',name:'Тарас Бульба',chapters:['VIII','IX'],version:'1.0.0',
  hash:'c8b099b128d4475e8e98e90dc95a6126481f22717b6f01c8351bbf3a6fb6751e'};
export const kapitanskayaContinuation={id:'lit-8-kapitanskaya-dochka-viii-ix',name:'Капитанская дочка',chapters:['VIII','IX'],
  version:'2.1.0',hash:'620fdec2dcaffe31bd7c186636cf9df02f67a97ac033495aec6a3a34543c366a'};
export const kapitanskayaBaseline={...kapitanskayaContinuation,version:'2.0.0',
  hash:'18cd2b9efedc4a60dbce65a0d8e65e9d1c239c47c59144f2a8b5117bcac084f7'};
export const kapitanskayaX_XI={id:'lit-8-kapitanskaya-dochka-x-xi',name:'Капитанская дочка',chapters:['X','XI'],version:'1.0.0',
  hash:'1afae797bd51773c18824b3fad0e272a423fb6c47b43ef8d37f52c2a2066dfd2'};
export const sha256=(bytes)=>createHash('sha256').update(bytes).digest('hex');
export const catalog=JSON.parse(await readFile('data/catalog.json','utf8'));

export const oge2Baseline={version:'1.0.0',path:'./data/Oralis_OGE2_8_v1_blocks.json'};

export async function bankFixture(id,overrides={}) {
  const entry=catalog.find((entry)=>entry.id===id&&entry.version===overrides.version)??catalog.find((entry)=>entry.id===id);
  const meta={...entry,...overrides};
  const bytes=await readFile(meta.path);
  const hash=sha256(bytes);
  const raw=JSON.parse(bytes);
  const bank=await sealBank({...adaptBank(meta,raw),hash,key:meta.id+'@'+meta.version+'#'+hash});
  return {meta,bytes,bank,raw};
}
