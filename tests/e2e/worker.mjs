// Один процесс сквозных тестов: получает название сценария, выполняет, отвечает итогом. Запускает его run.mjs.
import { CASES } from './cases.mjs';
import { errors, reset, stop } from './kit.mjs';

const run = async (name) => {
  const from = performance.now();
  let error = '';
  errors.length = 0;
  try {
    await reset();
    await CASES[name]();
    if (errors.length) error = `Ошибки на странице: ${errors.join('; ')}`;
  } catch (e) { error = [e.message.split('\n').slice(0, 6).join('\n'), ...errors].join('\n'); }
  process.send({ name, error, seconds: (performance.now() - from) / 1000 });
};
process.on('message', async (name) => { if (name) return run(name); await stop(); process.exit(0); });
process.send({ names: Object.keys(CASES) });
