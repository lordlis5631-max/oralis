import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {resolve,dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createServer} from 'node:net';
import {pbkdf2Sync} from 'node:crypto';

export const fixturePin='13682470';
const fixtureSalt='a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
const fixtureVerifier={salt:fixtureSalt,hash:pbkdf2Sync(fixturePin,Buffer.from(fixtureSalt,'hex'),600000,32,'sha256').toString('hex')};
export async function installFixturePin(page) {
  await page.eval((verifier)=>{
    const key='oralis-security-v1';
    if (localStorage.getItem(key)===null) localStorage.setItem(key,JSON.stringify({
      verifier,epoch:null,remember:false,idle:0,failures:0,retryAt:0
    }));
  },fixtureVerifier);
}
export async function enterPin(page,pin=fixturePin,remember=true) {
  await page.value('#unlock-pin',pin);
  await page.eval((remember)=>{document.querySelector('#remember-login').checked=remember;},remember);
  await page.click('Войти');
}
export async function unlockFixture(page) {
  await installFixturePin(page);
  await enterPin(page);
  await until(()=>page.eval(()=>!!document.querySelector('#app h1')&&!document.querySelector('#unlock-pin')),'вход с тестовым PIN-кодом');
}

export async function until(fn,what,ms=8000) {
  const end=Date.now()+ms;
  let last;
  while(Date.now()<end) {
    try {const value=await fn();if(value)return value;} catch (e) {last=e;}
    await wait(35);
  }
  throw new Error('Таймаут: '+what,{cause:last});
}
function connect(endpoint) {
  const socket=new WebSocket(endpoint);
  let index=0;
  const pending=new Map(), listeners=new Set();
  return new Promise((ok,fail)=>{
    socket.addEventListener('open',()=>ok({
      on(callback){listeners.add(callback);return ()=>listeners.delete(callback);},
      call(method,params={},sessionId) {
        const id=++index;
        return new Promise((resolve,reject)=>{
          pending.set(id,{resolve,reject});
          socket.send(JSON.stringify({id,method,params,sessionId}));
        });
      },
      close:()=>socket.close()
    }),{once:true});
    socket.addEventListener('error',fail,{once:true});
    socket.addEventListener('close',()=>{for(const r of pending.values())r.reject(new Error('Канал Chromium закрыт.'));pending.clear();});
    socket.addEventListener('message',({data})=>{
      const event=JSON.parse(data);
      if (event.id) {
        const r=pending.get(event.id);
        pending.delete(event.id);
        if (event.error) r.reject(new Error(JSON.stringify(event.error)));
        else r.resolve(event.result);
      } else for(const listener of listeners) listener(event);
    });
  });
}
export async function browser(profile) {
  const executable=process.env.ORALIS_CHROME || (process.platform==='win32'?
    'C:/Program Files/Google/Chrome/Application/chrome.exe':'chromium');
  const portFile=join(profile,'DevToolsActivePort');
  await rm(portFile,{force:true});
  const flags=['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
    '--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update',
    '--disable-sync','--no-pings','--no-proxy-server','about:blank'];
  const proc=spawn(executable,flags,{stdio:['ignore','ignore','pipe'],windowsHide:true});
  const exit=new Promise((resolve)=>{proc.once('exit',resolve);proc.once('error',resolve);});
  let stderr='';
  proc.stderr.on('data',(s)=>{stderr+=s;});
  let connection;
  try {
    connection=await until(async ()=>{
      const data=await readFile(portFile,'utf8');
      const [port,path]=data.trim().split(/\r?\n/);
      if(!path?.startsWith('/devtools/browser/')) return null;
      return connect('ws://127.0.0.1:'+port+path);
    },'Chromium '+executable,30000);
  } catch(e) {proc.kill();await exit;throw new Error(stderr||e.message,{cause:e});}
  return {
    api:connection,
    async context() {return (await connection.call('Target.createBrowserContext')).browserContextId;},
    async tab(context) {
      const {targetId}=await connection.call('Target.createTarget',{url:'about:blank',browserContextId:context});
      const {sessionId}=await connection.call('Target.attachToTarget',{targetId,flatten:true});
      const call=(method,params)=>connection.call(method,params,sessionId);
      const issues=[],requests=[];
      connection.on((event)=>{
        if(event.sessionId!==sessionId)return;
        if(event.method==='Runtime.exceptionThrown') issues.push(event.params.exceptionDetails.exception?.description??event.params.exceptionDetails.text);
        if(event.method==='Network.requestWillBeSent') requests.push(event.params.request);
      });
      await call('Page.enable');
      await call('Runtime.enable');
      await call('Network.enable');
      async function evaluate(expression,...args) {
        const result=await call('Runtime.evaluate',{expression:typeof expression==='function'?
          '('+expression.toString()+')('+args.map((value)=>JSON.stringify(value)??'undefined').join(',')+')':expression,
          awaitPromise:true,returnByValue:true,userGesture:true});
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
        return result.result.value;
      }
      const page={
        sessionId,targetId,call,eval:evaluate,issues,requests,
        async goto(url,waitFor=true,unlock=true) {
          const result=await call('Page.navigate',{url});
          if(!waitFor) return result;
          if(result.errorText)throw new Error(result.errorText+' '+url);
          await until(()=>evaluate(()=>document.readyState==='complete'&&!!document.querySelector('#app h1')),'загрузка '+url);
          if (unlock&&await evaluate(()=>!!document.querySelector('#unlock-pin'))) await unlockFixture(page);
        },
        async size(width,height,mobile=false) {
          await call('Emulation.setDeviceMetricsOverride',{width,height,mobile,deviceScaleFactor:1,screenWidth:width,screenHeight:height});
        },
        async key(key,code=key,modifiers=0,repeat=false) {
          const keycodes={Backspace:8,Tab:9,Escape:27,Enter:13,Space:32};
          const windowsVirtualKeyCode=keycodes[code]??(/^(Digit|Numpad)[0-9]$/.test(code)?
            (code.startsWith('Numpad')?96:48)+Number(code.at(-1)):code.startsWith('Key')?code.charCodeAt(3):0);
          const data={key,code,modifiers,windowsVirtualKeyCode};
          await call('Input.dispatchKeyEvent',{type:'keyDown',...data,autoRepeat:repeat});
          await call('Input.dispatchKeyEvent',{type:'keyUp',...data});
        },
        async click(label) {
          await evaluate((label)=>{
            const button=[...document.querySelectorAll('button,a')].find((item)=>(item.textContent.trim()===label||item.getAttribute('aria-label')===label)&&
              item.getClientRects().length&&!item.disabled);
            if(!button)throw new Error('Действие недоступно: '+label);
            button.focus();
            button.click();
          },label);
        },
        async value(selector,value) {
          await evaluate((selector,value)=>{
            const element=document.querySelector(selector);
            if(!element)throw new Error('Нет поля '+selector);
            element.value=value;
            element.dispatchEvent(new Event('input',{bubbles:true}));
            element.dispatchEvent(new Event('change',{bubbles:true}));
          },selector,value);
        },
        async upload(selector,path) {
          const {root}=await call('DOM.getDocument');
          const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector});
          await call('DOM.setFileInputFiles',{nodeId,files:[resolve(path)]});
        },
        async screenshot(path,full=false) {
          const layout=full?(await call('Page.getLayoutMetrics')).cssContentSize:null;
          const clip=layout?{x:0,y:0,width:layout.width,height:layout.height,scale:1}:undefined;
          const image=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:full,fromSurface:true,clip});
          await mkdir(dirname(path),{recursive:true});
          await writeFile(path,Buffer.from(image.data,'base64'));
        },
        close:()=>connection.call('Target.closeTarget',{targetId})
      };
      return page;
    },
    async stop() {
      try {await connection.call('Browser.close');} catch {}
      connection.close();
      await exit;
    }
  };
}
export async function serve() {
  const finder=createServer();
  await new Promise((res,rej)=>finder.once('error',rej).listen(0,'127.0.0.1',res));
  const port=finder.address().port;
  await new Promise((done)=>finder.close(done));
  const server=spawn(process.execPath,['tools/serve.mjs'],{env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','inherit'],windowsHide:true});
  const ended=new Promise((done)=>server.on('exit',done));
  let output='';
  server.stdout.on('data',(v)=>{output+=v;});
  const base='http://127.0.0.1:'+port;
  await until(()=>output.includes(base),'локальный сервер',10000);
  return {base,async stop(){server.kill();await ended;}};
}
export async function isolated(action) {
  const temp=await mkdtemp(join(tmpdir(),'oralis-browser-'));
  const server=await serve();
  let chrome;
  try {
    chrome=await browser(join(temp,'profile'));
    return await action(chrome,server.base+'/oralis/',temp);
  } finally {
    await chrome?.stop();
    await server.stop();
    await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:200});
  }
}

