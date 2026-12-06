export function newClock(reading,answer) {
  return {reading:reading*1000, answer:answer*1000, spent:0, paused:0, extra:0};
}

export function tick(clock,elapsed) {
  return {...clock,spent:Math.min(clock.reading+clock.answer+clock.extra,clock.spent+Math.max(0,elapsed))};
}

export function readClock(clock) {
  const readingMs = Math.min(clock.spent,clock.reading);
  const answerMs = clock.spent-readingMs;
  const reading = readingMs < clock.reading;
  const remainingMs = reading ? clock.reading-readingMs : clock.answer+clock.extra-answerMs;
  return {readingMs,answerMs,remainingMs,phase:reading ? 'Ознакомление' : remainingMs ? 'Ответ' : 'Время истекло'};
}

export function clockText(ms) {
  const seconds = Math.ceil(ms/1000);
  return [Math.floor(seconds/60),seconds%60].map((n) => String(n).padStart(2,'0')).join(':');
}
