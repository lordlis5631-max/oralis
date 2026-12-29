import {copyFile,mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {files} from './runtime-files.mjs';
import {appVersion} from '../js/offline.js';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const target=resolve(root,'dist');
const paths=await files();
const {version}=JSON.parse(await readFile(resolve(root,'package.json'),'utf8'));
if (version!==appVersion) throw new Error('Версия в интерфейсе отличается от package.json.');
const allowed=new Set([...paths,'sw.js','.nojekyll']);
await mkdir(target,{recursive:true});
if (!(await readdir(target,{recursive:true,withFileTypes:true})).every((entry)=>
  entry.isDirectory()||entry.isFile()&&allowed.has(relative(target,join(entry.parentPath,entry.name)).split(sep).join('/')))) {
  throw new Error('В dist есть лишние файлы. Соберите сайт в чистую папку перед публикацией.');
}
const implementation=await readFile(resolve(root,'tools/sw-template.txt'),'utf8');
const hash=createHash('sha256').update(implementation);
for (const path of paths) {
  const output=resolve(target,path);
  if (!output.startsWith(target+'\\') && !output.startsWith(target+'/')) throw new Error('Путь вне dist: '+path);
  await mkdir(dirname(output),{recursive:true});
  await copyFile(resolve(root,path),output);
  hash.update(path).update(await readFile(output));
}
const sw='const RELEASE = '+JSON.stringify(hash.digest('hex').slice(0,20))+';\n'+
  'const FILES = '+JSON.stringify(paths)+';\n'+
  'const VERSION = '+JSON.stringify(appVersion)+';\n'+implementation;
await writeFile(resolve(target,'sw.js'),sw);
await writeFile(resolve(target,'.nojekyll'),'');
console.log('Готово: '+target+' ('+allowed.size+' файлов)');

