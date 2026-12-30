// Сквозные тесты: сценарии из cases/ идут в нескольких процессах сразу.
// npm run test:e2e -- чат: только сценарии с этим словом в названии. E2E_JOBS=1: по одному.
import { fork } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const only = process.argv[2] ?? '';
// Сценарии больше ждут, чем считают, поэтому процессов вдвое больше, чем ядер
const jobs = Number(process.env.E2E_JOBS) || Math.min(8, 2 * os.availableParallelism());
const started = performance.now();
const failed = [];
let queue = null; // названия присылает первый готовый процесс
let total = 0;

const report = ({ name, error, seconds }) => {
  if (error) failed.push(name);
  console.log(error ? '✗' : '✓', name, `${seconds.toFixed(0)} с`, error ? `\n  ${error.replaceAll('\n', '\n  ')}` : '');
};
const worker = () => new Promise((done) => {
  const child = fork(path.join(import.meta.dirname, 'worker.mjs'));
  let current = '';
  const next = () => { current = queue.shift() ?? ''; child.send(current); };
  child.on('message', (m) => {
    if (m.names) { if (!queue) { queue = m.names.filter((n) => n.includes(only)); total = queue.length; } } else report(m);
    next();
  });
  child.on('exit', (code) => {
    if (code) { failed.push(current || 'запуск'); console.log('✗', current || 'запуск', `процесс завершился с кодом ${code}`); }
    done();
  });
});

await Promise.all(Array.from({ length: jobs }, worker));
const seconds = ((performance.now() - started) / 1000).toFixed(0);
if (queue && !total) { console.log(`Нет сценариев со словом «${only}»`); process.exit(1); }
console.log(failed.length ? `E2E: не прошло ${failed.length} из ${total}: ${failed.join('; ')}` : `E2E OK: ${total}, ${seconds} с`);
process.exit(failed.length || queue?.length || !total ? 1 : 0);
