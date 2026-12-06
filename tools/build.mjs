import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {files} from './runtime-files.mjs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const target=resolve(root,'dist');
const paths=await files();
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
  'const FILES = '+JSON.stringify(paths)+';\n'+implementation;
await writeFile(resolve(target,'sw.js'),sw);
await writeFile(resolve(target,'.nojekyll'),'');
console.log('Готово: '+target+' ('+(paths.length+2)+' файлов)');

