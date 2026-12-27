// Страница входа на этом компьютере. Пароль и токен попадают только в память процесса, агент их не видит.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { esc } from '../js/format.js';
import { checkRepo, pull } from '../js/sync.js';
import { deriveVault, open } from '../js/crypto.js';

const LIMIT = 8192;
const page = (nonce, body) => `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Прилив: доступ для агента</title>
<style nonce="${nonce}">body{font:17px/1.45 system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color-scheme:light dark}label{display:block;margin:1rem 0}input:not([type=checkbox]){display:block;box-sizing:border-box;width:100%;padding:.7rem;font:inherit}button{font:inherit;padding:.7rem 1.4rem}.err{color:#c0262d}</style>${body}</html>`;
const form = (v, error) => `<h1>Доступ для агента</h1><p>Агент сможет читать данные и предлагать правки. Принимаешь их ты в приложении. Пароль и токен живут в памяти программы и на диск не пишутся.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<form method="post">
<label>Владелец репозитория<input name="owner" value="${esc(v.owner)}" required autocomplete="off"></label>
<label>Репозиторий с данными<input name="repo" value="${esc(v.repo)}" required autocomplete="off"></label>
<label>Токен GitHub<input name="token" type="password" required autocomplete="off"></label>
<label>Пароль от данных<input name="password" type="password" required autocomplete="off"></label>
<label><input name="priv" type="checkbox"> Показать агенту личное: гражданства, резидентства, декларации, записи базы знаний, где лежат документы. Отмеченное «Агенту можно читать» он увидит и так</label>
<button>Открыть доступ</button></form>`;

const login = async (v) => {
  const cfg = { owner: v.owner.trim(), repo: v.repo.trim(), token: v.token.trim() };
  if (!cfg.owner || !cfg.repo || !cfg.token || !v.password) throw new Error('Заполни все поля');
  await checkRepo(cfg);
  const remote = await pull(cfg);
  if (!remote) throw new Error('В этом репозитории ещё нет данных. Сначала подключи его в приложении');
  const vault = await deriveVault(v.password, remote.env.salt, remote.env.iter);
  await open(vault, remote.env);
  return { cfg, vault, priv: v.priv === 'on' };
};

const read = async (req) => {
  let body = '';
  for await (const part of req) { body += part; if (body.length > LIMIT) throw new Error('Слишком длинный запрос'); }
  return { owner: '', repo: '', token: '', password: '', ...Object.fromEntries(new URLSearchParams(body)) };
};

/** Поднимает страницу на 127.0.0.1 под случайным адресом. done(session) — вход удался, страница закрывается. */
export const unlockPage = async ({ owner = '', repo = 'priliv-data' }, done) => {
  const path = `/${randomBytes(24).toString('hex')}`;
  let origin;
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      const nonce = randomBytes(16).toString('base64');
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` });
      res.end(page(nonce, body));
    };
    // Чужой сайт в браузере не должен ни открыть страницу через подмену DNS, ни отправить форму
    if (`http://${req.headers.host}` !== origin || req.url !== path) return reply(404, '<p>Нет такой страницы</p>');
    if (req.method !== 'POST') return reply(200, form({ owner, repo }));
    if (req.headers.origin !== origin) return reply(403, '<p>Запрос отклонён</p>');
    let v = { owner, repo };
    try {
      v = await read(req);
      const session = await login(v);
      reply(200, '<h1>Доступ открыт</h1><p>Эту вкладку можно закрыть. Вернись к агенту и повтори запрос.</p>');
      server.close();
      done(session);
    } catch (e) { reply(200, form(v, e.message)); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  server.unref();
  origin = `http://127.0.0.1:${server.address().port}`;
  return origin + path;
};
