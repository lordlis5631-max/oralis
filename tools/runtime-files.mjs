import {readdir,readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
export const pages=['index.html','assessment.html','classes.html','bank.html','keys.html','history.html','backup.html'];
export async function files() {
  const catalog=JSON.parse(await readFile(new URL('data/catalog.json',root),'utf8'));
  if (!catalog.every((bank)=>typeof bank.path==='string'&&/^\.\/data\/[\w-]+\.json$/.test(bank.path)&&bank.path!=='./data/catalog.json')) {
    throw new Error('Каталог должен ссылаться на файлы банков в папке data.');
  }
  const scripts=(await readdir(new URL('js/',root))).filter((f)=>f.endsWith('.js')).map((f)=>'js/'+f);
  return [...pages,'oralis.svg','css/base.css','css/tickets.css','data/catalog.json',
    ...catalog.map((b)=>b.path.replace(/^\.\//,'')),...scripts,'vendor/xlsx-0.20.3.js','vendor/SHEETJS-LICENSE.txt'];
}

