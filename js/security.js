export const securityKey='oralis-security-v1';
export const activityKey='oralis-security-activity-v1';
const tabKey='oralis-security-tab-v1';
const attemptsAllowed=5;
const retryDelay=30000;
const iterations=600000;

const initialVerifier={
  salt:'1ad202ce3b2f2eb4141826e48ee37447',
  hash:'3a4ec92bee28d815b860ee1ba4e864ae51f98fdf589398fea4a04f5c25146654'
};
export const idleOptions=[0,15,30,60,120];
export const validPin=(pin)=>/^[0-9]{8}$/.test(pin);
const hex=(bytes)=>Array.from(bytes,(byte)=>byte.toString(16).padStart(2,'0')).join('');
const random=()=>hex(crypto.getRandomValues(new Uint8Array(16)));

function defaults() {
  return {verifier:initialVerifier,epoch:null,remember:false,idle:0,failures:0,retryAt:0};
}

export function settings() {
  const saved=localStorage.getItem(securityKey);
  if (!saved) return defaults();
  const state=JSON.parse(saved);
  if (!state||!/^[0-9a-f]{32}$/.test(state.verifier?.salt??'')||
      !/^[0-9a-f]{64}$/.test(state.verifier?.hash??'')||
      !(state.epoch===null||/^[0-9a-f]{32}$/.test(state.epoch))||
      typeof state.remember!=='boolean'||!idleOptions.includes(state.idle)||
      !Number.isInteger(state.failures)||state.failures<0||state.failures>attemptsAllowed||
      !Number.isSafeInteger(state.retryAt)||state.retryAt<0) {
    throw new Error('Настройки безопасности повреждены. Используйте процедуру сброса из руководства Oralis.');
  }
  return state;
}

function write(state) {
  localStorage.setItem(securityKey,JSON.stringify(state));
}

export function authorized(state=settings()) {
  return !!state.epoch&&(state.remember||sessionStorage.getItem(tabKey)===state.epoch);
}

export async function derivePin(pin,salt) {
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  const bytes=Uint8Array.from(salt.match(/../g),(byte)=>parseInt(byte,16));
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes,iterations},material,256);
  return hex(new Uint8Array(bits));
}

async function matches(pin,verifier) {
  if (!validPin(pin)) return false;
  const calculated=await derivePin(pin,verifier.salt);
  let diff=0;
  for(let i=0;i<calculated.length;i++) diff|=calculated.charCodeAt(i)^verifier.hash.charCodeAt(i);
  return diff===0;
}

function serialize(action) {
  return globalThis.navigator?.locks?navigator.locks.request(securityKey,action):action();
}

function unchanged(state) {
  if (JSON.stringify(settings())!==JSON.stringify(state)) throw new Error('Настройки изменились. Повторите действие.');
}

function allowed(state,now) {
  if (state.retryAt>now) throw new Error('Слишком много попыток. Дождитесь окончания паузы.');
}

function badPin(state,now,message) {
  const failures=(state.retryAt&&state.retryAt<=now?0:state.failures)+1;
  write({...state,failures,retryAt:failures>=attemptsAllowed?now+retryDelay:0});
  throw new Error(message);
}

export function lastActivity() {
  return Number(localStorage.getItem(activityKey))||0;
}
export function touch(now=Date.now()) {
  localStorage.setItem(activityKey,String(now));
}

function grant(state) {
  const next={...state,epoch:state.epoch??random(),failures:0,retryAt:0};
  sessionStorage.setItem(tabKey,next.epoch);
  touch();
  write(next);
}

export function signIn(pin,remember) {
  if (!validPin(pin)) throw new Error('Введите восемь цифр.');
  return serialize(async ()=>{
    const state=settings();
    allowed(state,Date.now());
    const correct=await matches(pin,state.verifier);
    unchanged(state);
    if (!correct) badPin(state,Date.now(),'Неверный PIN-код.');
    grant({...state,remember:!!remember});
  });
}

export function setOptions({remember,idle}) {
  return serialize(()=>{
    const state=settings();
    if (!authorized(state)||!idleOptions.includes(idle)) throw new Error('Откройте приложение заново.');
    const epoch=state.remember&&!remember?random():state.epoch;
    grant({...state,epoch,remember,idle});
  });
}

export function changePin(current,pin,confirmation) {
  if (!validPin(current)||!validPin(pin)) throw new Error('PIN-код должен состоять из восьми цифр.');
  if (pin!==confirmation) throw new Error('Новый PIN-код и подтверждение различаются.');
  return serialize(async ()=>{
    const state=settings();
    if (!authorized(state)) throw new Error('Откройте приложение заново.');
    allowed(state,Date.now());
    if (!await matches(current,state.verifier)) {
      unchanged(state);
      badPin(state,Date.now(),'Неверный текущий PIN-код.');
    }
    const salt=random();
    const hash=await derivePin(pin,salt);
    unchanged(state);
    grant({...state,epoch:random(),verifier:{salt,hash},remember:false});
  });
}

export function revoke({reset=false,epoch,onlyIfIdle=false}={}) {
  return serialize(()=>{
    const state=settings();
    if (epoch!==undefined&&epoch!==state.epoch) return false;
    if (onlyIfIdle&&!idleExpired(state)) return false;
    write({...(reset?defaults():state),epoch:random(),remember:false});
    sessionStorage.removeItem(tabKey);
    if (reset) localStorage.removeItem(activityKey);
    return true;
  });
}

export function idleExpired(state,now=Date.now()) {
  return !!state.idle&&now-lastActivity()>=state.idle*60000;
}
