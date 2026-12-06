import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const project=fileURLToPath(new URL('../',import.meta.url));
if (!process.env.ORALIS_SKIP_BUILD) {
  const build=spawnSync(process.execPath,['tools/build.mjs'],{stdio:'inherit',cwd:project});
  if (build.status!==0) process.exit(1);
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
const port=Number(process.env.PORT ?? 4173);
createServer(async (req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if (url.pathname==='/') {res.writeHead(302,{Location:'/oralis/'}).end();return;}
    if (!url.pathname.startsWith('/oralis/')) {res.writeHead(404).end();return;}
    const relative=decodeURIComponent(url.pathname.slice(8))||'index.html';
    const target=resolve(root,relative);
    if (!target.startsWith(resolve(root)+sep)) {res.writeHead(404).end();return;}
    const content=await readFile(target);
    res.writeHead(200,{'Content-Type':types[extname(target)]||'application/octet-stream',
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
    res.end(content);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/oralis/'));

