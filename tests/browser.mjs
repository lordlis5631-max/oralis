import assert from 'node:assert/strict';
import {isolated,until} from './chromium.mjs';

await isolated(async (chrome,base)=>{
  const page=await chrome.tab();
  await page.size(1366,768);
  await page.goto(base);
  const title=await page.eval(()=>document.querySelector('h1').textContent);
  assert.equal(title,'Проверочные');
  await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'установка SW');
  console.log('SMOKE PASS',await chrome.api.call('Browser.getVersion'));
});

