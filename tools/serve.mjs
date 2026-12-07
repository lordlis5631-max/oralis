import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const dist=fileURLToPath(new URL('../dist/',import.meta.url));
const project=fileURLToPath(new URL('../',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
export function siteServer(getRoot=()=>dist) {
  return createServer(async (req,res)=>{
    try {
      const url=new URL(req.url,'http://localhost');
      if (['/','/oralis'].includes(url.pathname)) {res.writeHead(302,{Location:'/oralis/'}).end();return;}
      if (!url.pathname.startsWith('/oralis/')) {res.writeHead(404).end();return;}
      const relative=decodeURIComponent(url.pathname.slice(8))||'index.html';
      const root=resolve(getRoot());
      const target=resolve(root,relative);
      if (!target.startsWith(root+sep)) {res.writeHead(404).end();return;}
      const content=await readFile(target);
      res.writeHead(200,{'Content-Type':types[extname(target)]||'application/octet-stream',
        'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
      res.end(content);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.env.ORALIS_SKIP_BUILD) {
    const build=spawnSync(process.execPath,['tools/build.mjs'],{stdio:'inherit',cwd:project});
    if (build.status!==0) process.exit(1);
  }
  const port=Number(process.env.PORT ?? 4173);
  siteServer().listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/oralis/'));
}
