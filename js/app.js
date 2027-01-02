import * as D from './domain.js';
import * as store from './store.js';
import { deriveVault, seal, open } from './crypto.js';
import { sync, pull, checkRepo, syncFiles, pullFile, rekey } from './sync.js';
import { pack, unpack } from './files.js';
import { checkNew, randomPassword, MIN } from './password.js';
import * as drive from './drive.js';
import * as google from './google.js';
import { isCurrency } from './schema.js';
import { restorePlan } from './changes.js';
import { fetchRates, complete, ARS_SOURCES } from './rates.js';
import { esc, field, day } from './format.js';
import { home, plan, forecastView, remindersView, chartData, operations, OPS, plusFor } from './views.js';
import { tabs, pick, refold, watchLists } from './lists.js';
import { watchDrag } from './drag.js';
import { incomesSheet, lawsSheet, lawForm, filingSheet, moneySheet } from './incomes.js';
import { goalForm } from './goals.js';
import { groupSheet, groupsSheet, newGroup } from './groups.js';
import { peopleSheet, personSheet } from './people.js';
import { arrangeSheet, splitSheet } from './arrange.js';
import { reminderForm, doneReminder } from './reminders.js';
import { watchSheet, statusSheet, statusLabel, FORMS } from './visibility.js';
import { drawChart } from './chart.js';
import { sheet, over, shut, refresh, dismiss, watchFiles, uid, input, fileInput, select, check } from './sheet.js';
import { txForm } from './txform.js';
import { accountForm, ruleForm, confirmDue, dueSheet, aheadSheet } from './forms.js';
import { bankForm } from './banks.js';
import { papersSheet, paperForm, docForm, docsOf, fileSheet, fileButtons } from './papers.js';
import { openingSheet } from './opening.js';
import { servicesSheet, tariffsSheet, compareSheet, serviceForm, tariffForm } from './catalog.js';
import { knowledgeSheet } from './knowledge.js';
import { agentSheet } from './review.js';
import { forAgent } from './agent.js';
import { modulesSheet, moduleSheet } from './modules.js';
import { INBOX, settle, waiting } from './inbox.js';
import { readAi, serviceOf } from './ai.js';
import { importSheet } from './import.js';
import { settleSheet, statementsSheet } from './settle.js';
import { aiForm, planSheet, readerSheet, reviewAll, webSheet } from './reader.js';
import { notices, seenNow } from './notices.js';
import { chatSheet } from './chat.js';
import { demoState } from './demo.js';

const $ = (s) => document.querySelector(s);
const main = $('#main');
const local = { // мелкие настройки интерфейса; без них всё работает
  get: (k, d) => { try { return localStorage.getItem(`priliv.${k}`) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(`priliv.${k}`, v); } catch { /* недоступно */ } },
};

/** Форма записи по её виду. */
const OPEN = { rule: (a, rule) => ruleForm(a, { rule }), tx: (a, tx) => txForm(a, { tx }), service: serviceForm, route: tariffForm, group: (a, g) => groupSheet(a, g.id), person: (a, x) => personSheet(a, x.id), term: paperForm, doc: (a, d) => (d.lines ? settleSheet(a, d.id) : paperForm(a, d)), status: FORMS.status, law: (a, l) => (l.kind === 'declaration' ? lawForm : FORMS[l.kind])(a, l) };

const app = {
  state: D.emptyState(), vault: null, cfg: null, ai: null, bybit: null, inbox: D.emptyState(), demo: false, tab: 'home', today: D.localToday(),
  months: Number(local.get('months', 6)) || 6, by: local.get('by', ''), seen: local.get('seen', ''), gist: local.get('gist', '1'), span: 'week', focus: '', filter: '', find: {}, findOpen: false, limit: OPS, sync: { status: 'off', text: '' }, unsaved: '',
  commit(fn, message) {
    app.state = fn(app.state);
    render(); persist(); scheduleSync();
    if (message) app.toast(message);
  },
  offers: () => waiting(app.state, app.inbox),
  /** Решение по предложению агента: отметка уходит на GitHub вместе с данными. */
  settle(id, result) { app.inbox = settle(app.inbox, id, result); saveInbox(); render(); scheduleSync(); },
  saveAi: async (ai) => { app.ai = ai; await saveOwn('ai', ai); render(); },
  saveBybit: async (own) => { app.bybit = own; await saveOwn('bybit', own); render(); },
  setAi: (done) => aiForm(app, done),
  /** Документ и проверка в интернете из формы плана: лист поверх формы, введённое в ней остаётся. */
  readPlan: (o) => over(() => planSheet(app, o)),
  checkWeb: (o) => over(() => webSheet(app, o)),
  reviewAll: (list) => reviewAll(app, list, shut),
  read: () => over(() => readerSheet(app, undefined, shut)),
  /** Шифрует файлы и кладёт на устройство. Возвращает записи, их прикладывает к документу D.addFiles. */
  keep: async (sources) => {
    const out = [];
    for (const x of app.vault ? sources : []) {
      const { record, body } = await pack(x, uid());
      await store.write(localFile(record.id), await seal(app.vault, body));
      out.push(record);
    }
    return out;
  },
  /** Файлы зашифрованы, но документ не сохранён. */
  unkeep: (records) => Promise.all(records.map((f) => store.drop(localFile(f.id)))),
  /** Содержимое файла: с устройства, а если его тут нет — с GitHub. */
  fileBytes: async (record) => {
    const key = localFile(record.id);
    const own = await store.read(key);
    if (own && own.salt === app.vault.salt) {
      const bytes = await open(app.vault, own).then((x) => unpack(record, x)).catch(() => null);
      if (bytes) return bytes; // копия на устройстве повреждена — берём с GitHub
    }
    const cfg = onDrive() ? app.cfg.github : app.cfg;
    const env = cfg ? await pullFile(cfg, record.id) : null;
    if (!env) throw new Error(app.cfg && !onDrive() ? 'Файла ещё нет на GitHub. Открой приложение на устройстве, где его добавили, и дождись отправки' : 'Файла на этом устройстве нет. Он остался там, где его добавили');
    if (env.salt !== app.vault.salt) throw new Error('Файл зашифрован другим паролем');
    const bytes = await unpack(record, await open(app.vault, env));
    await store.write(key, env).catch(() => {}); // чтобы открывался и без сети
    return bytes;
  },
  /** 'local' — GitHub не подключён, 'wait' — файла там ещё нет, '' — отправлен или пока неизвестно. */
  fileState: (id) => (!app.cfg || onDrive() ? 'local' : sent && !sent.has(id) ? 'wait' : ''),
  file: (record) => over(() => fileSheet(app, record)),
  papers: (id) => over(() => papersSheet(app, id)),
  /** Все данные и инструкция для внешнего агента. Не зашифровано, личное — только с priv. */
  exportText: (priv = false) => JSON.stringify(forAgent(app.state, { today: app.today, priv, notes: true })),
  exportAll: (priv) => app.download(`priliv-agent-${app.today}.json`, 'application/json', app.exportText(priv)),
  agent: () => over(() => agentSheet(app)),
  open: (item) => over(() => OPEN[item.type](app, item)),
  /** Состав группы: поверх открытого листа или вместо него. */
  group: (id) => over(() => groupSheet(app, id)),
  parts: (id) => groupSheet(app, id),
  /** Новая запись плана поверх открытого листа. */
  planPart: (o) => over(() => ruleForm(app, o)),
  /** Закрыть листы и показать операции группы: сумма над списком считается по ним. */
  showOps: (groupId) => { while ($('#sheet').open) shut(); go('ops'); app.filter = ''; app.find = { groupId }; render(); },
  /** Разделить операцию поверх её формы. done() закроет и форму: в ней старая сумма. */
  split: (tx, done) => over(() => splitSheet(app, tx, done)),
  remind: (o) => over(() => reminderForm(app, o)),
  /** Операция из строки выписки: форма уже заполнена, сохраняет владелец. */
  record: (o) => over(() => txForm(app, o)),
  /** Загрузка выписок поверх листа. Дальше на её месте — сверка, а если их несколько, то список. */
  upload: (accountId) => over(() => importSheet(app, accountId, (ids) => (ids.length === 1 ? settleSheet(app, ids[0]) : statementsSheet(app)))),
  statements: () => over(() => statementsSheet(app)),
  bank: (o) => bankForm(app, o),
  /** Переложить наличные: обычный перевод, счета уже выбраны. */
  move: (a) => txForm(app, { kind: 'transfer', preset: { accountId: a.id, toAccountId: D.cashTargets(app.state, a)[0].id, route: 'Свой счёт' } }),
  /** Появилась валюта без курса: не ждать завтрашнего обновления. */
  rates: () => { const { values = {} } = D.get(app.state, 'rates') ?? {}; if (D.ratedCurrencies(app.state).some((c) => !values[c])) updateRates(true); },
  module: (id, preset) => over(() => moduleSheet(app, id, preset)),
  account: (acc) => accountForm(app, acc),
  opening: (id) => over(() => openingSheet(app, id, { docsOf, fileButtons, addDoc: (done) => over(() => docForm(app, id, null, { kind: 'other', done })) })),
  money: (what) => over(() => moneySheet(app, what)),
  toast(text, ms = 2200) {
    const t = $('#toast');
    t.hidePopover?.(); t.showPopover?.(); // поверх открытого листа; старый Safari покажет под ним
    t.textContent = text; t.classList.add('on');
    clearTimeout(app.toastTimer); app.toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  },
};

// ---------- отрисовка ----------
const VIEWS = { home, plan, ops: operations, forecast: forecastView, reminders: remindersView };
/** Экран и число срочных напоминаний. Сбой расчёта не закрывает настройки: оттуда отменяют правки агента и сохраняют копию. */
const draw = () => {
  try { return { html: VIEWS[app.tab](app), due: D.urgent(D.reminders(app.state, app.today)).length }; } catch (e) {
    return { due: 0, html: `<section><h2>Этот экран не удалось показать</h2><p class="err">${esc(e.message)}</p>
      <p class="note">Данные на месте. Если это началось после правок агента, отмени их: настройки, вкладка «Данные», «Правки агента», «Журнал». Там же можно сохранить зашифрованную копию.</p></section>` };
  }
};
/** Пока вводят в фильтр, его поле остаётся в странице: иначе на iPhone закрылась бы клавиатура. Остальной экран обновляется вокруг. */
const show = (html) => {
  const bar = document.activeElement?.closest('main > .find');
  const next = document.createElement('template'); next.innerHTML = html;
  const nodes = [...next.content.childNodes];
  const at = bar ? nodes.findIndex((n) => n.className === 'find') : -1;
  if (at < 0) { main.replaceChildren(...nodes); return; }
  for (const n of [...main.childNodes]) if (n !== bar) n.remove();
  bar.before(...nodes.slice(0, at)); bar.after(...nodes.slice(at + 1));
};
const setSeen = (seen) => { app.seen = seen; local.set('seen', seen); };
/** Панель фильтра рисуется заново, только когда в ней не вводят. */
const redraw = () => { if (main.contains(document.activeElement)) document.activeElement.blur(); render(); };
const render = () => {
  app.today = D.localToday();
  const { html, due } = draw();
  show(html);
  if (app.seen && $('[data-act=notices][aria-expanded=true]')) setSeen(''); // раскрыло новое срочное: дальше блок открыт, пока его не свернут
  document.querySelectorAll('nav [data-go], .top [data-go]').forEach((b) => (b.dataset.go === app.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $('.bell b').textContent = due > 99 ? '99+' : due; $('.bell b').hidden = !due;
  $('.bell').setAttribute('aria-label', due ? `Напоминания, срочных: ${due}` : 'Напоминания');
  updateChrome(); showPlus();
  const c = $('#chart');
  if (c) drawChart(c, chartData(app));
};
const SYNC = { off: 'Только здесь', busy: 'Синхронизация', ok: 'Сохранено на GitHub', wait: 'Ждёт отправки', error: 'Не синхронизировано', login: 'Войти в Google' };
const onDrive = () => app.cfg?.type === 'drive';
const place = () => (onDrive() ? 'Google Drive' : 'GitHub');
/** «Плюс» добавляет то, что открыто на экране. Вкладки «Плана» переключаются без перерисовки, поэтому открытую берём со страницы. */
const plus = () => plusFor(app, main.querySelector(':scope > .tabs > .seg [aria-pressed=true]')?.dataset.tab);
const showPlus = () => { const { label } = plus(); $('.plus span').textContent = label; $('.plus').setAttribute('aria-label', `Добавить: ${label}`); };
const syncNote = () => `${onDrive() ? `Google Drive${app.cfg.email ? `, ${app.cfg.email}` : ''}` : `${app.cfg.owner}/${app.cfg.repo}`}. ${app.sync.text || { ok: 'Всё сохранено.', wait: 'Отправится, когда появится связь.', busy: 'Идёт отправка.' }[app.sync.status] || ''}`;
const updateChrome = () => {
  const s = $('#sync'); s.className = `sync ${app.unsaved ? 'error' : app.sync.status}`;
  const line = $('#sheet [data-sync]'); if (line) line.textContent = syncNote(); // настройки открыты, а отправка идёт дальше
  s.querySelector('span').textContent = app.demo ? 'Пример' : app.unsaved ? 'Не сохранено на устройстве' : onDrive() && app.sync.status === 'ok' ? 'Сохранено на Drive' : SYNC[app.sync.status];
};
const go = (tab) => { app.tab = tab; app.span = 'week'; app.limit = OPS; app.find = {}; app.findOpen = false; refold(); redraw(); window.scrollTo(0, 0); };

// ---------- сохранение ----------
let queue = Promise.resolve(); let retry;
// Чтение, слияние и запись — одно целое для всех вкладок
const locked = (fn) => (navigator.locks ? navigator.locks.request('priliv-state', fn) : fn());
/** Сливает состояние с сохранённым (его могла изменить другая вкладка) и записывает под паролем vault. */
const saveState = (vault = app.vault) => locked(async () => {
  const env = await store.read('state');
  let same = false;
  if (env) {
    const own = [vault, app.vault].find((x) => x?.salt === env.salt);
    if (!own) throw Object.assign(new Error('Данные на устройстве изменены в другой вкладке, пароль уже другой. Обнови страницу'), { code: 'TAB' });
    const saved = await open(own, env);
    const next = D.merge(app.state, saved);
    if (!D.sameState(next, app.state)) {
      app.state = next;
      if (!document.body.classList.contains('locked')) { render(); scheduleSync(); }
    }
    same = own === vault && D.sameState(next, saved);
  }
  // Пароль сменился: всё под ним записывается одной транзакцией, иначе обрыв оставил бы часть под прежним
  if (app.vault && app.vault !== vault) {
    const own = async (v) => (v ? seal(vault, v) : undefined);
    await store.swap({ state: await seal(vault, app.state), cfg: await own(app.cfg), ai: await own(app.ai), bybit: await own(app.bybit), inbox: await own(app.inbox), ...(await store.read('key') && { key: vault }) }, STAGED);
  } else if (!same) await store.write('state', await seal(vault, app.state));
  app.vault = vault;
});
const persist = () => {
  if (app.demo || !app.vault) return queue;
  clearTimeout(retry);
  queue = queue.then(() => saveState()).then(() => { app.unsaved = ''; }, (e) => {
    const text = e.code === 'TAB' ? e.message : 'Не удалось сохранить на устройстве. Сделай резервную копию в настройках';
    if (!app.unsaved) app.toast(text);
    app.unsaved = text;
    if (e.code !== 'TAB') retry = setTimeout(persist, 5000);
  }).then(updateChrome);
  return queue;
};
/** Вернулись на вкладку: забрать изменения соседней. Если данные там стёрли, не записывать их обратно. */
const pickUp = () => store.read('state').then((env) => { if (env) persist(); }, persist);
const setSync = (status, text = '') => { app.sync = { status, text }; updateChrome(); };
let timer; let running = null; let dirty = false;
// Итог синхронизации. Она идёт в фоне: удача — исчезающее сообщение, неудача — лист с причиной
let asked = false; // синхронизацию запустил человек, ему нужен ответ в любом случае
let fresh = false; // есть правки, об отправке которых ещё не сказали
const told = { data: '', files: '' }; // ошибки, о которых уже сказали: повторять их после каждой правки незачем
let alarm = null; // { what, show } — ошибка ждёт, пока закроют лист: ввод не прерываем
let failure = null; // { what, close } — открытый лист с ошибкой
/** what — данные или файлы документов: они уходят отдельно, и ошибки у них свои. */
const solved = (what) => {
  told[what] = '';
  if (alarm?.what === what) alarm = null;
  if (failure?.what === what) { failure.close(); failure = null; }
};
const succeed = (came = false) => {
  solved('data');
  if (dirty) return; // за это время появились новые правки, скажем после их отправки
  if (asked) told.files = '';
  if (asked || ((fresh || came) && !$('#toast').classList.contains('on'))) app.toast(`Синхронизировано с ${place()}`);
  asked = fresh = false;
};
const fail = (e, what = 'data') => {
  const mine = asked; asked = false;
  const status = app.sync.status;
  if (!mine && (status !== 'error' || told[what] === e.message)) return; // без сети и с истёкшим входом хватает надписи в шапке
  told[what] = e.message;
  const show = () => { if (e.code === 'SALT') askRemotePassword(e.env); else failure = { what, close: failSheet(e.message, status, what).close }; };
  // Поверх листа — только ответ на кнопку в настройках
  if (!$('#sheet').open || (mine && $('#sheet [data-sync]'))) over(show); else alarm = { what, show };
};
$('#sheet').addEventListener('close', () => { if (alarm && !$('#sheet').open) { const { show } = alarm; alarm = null; show(); } });
const failSheet = (text, status, what) => {
  const s = sheet({
    title: 'Не отправлено',
    body: `<p>${esc(text)}</p><p class="note">${app.unsaved ? esc(app.unsaved) : what === 'files' ? 'Данные отправлены, а файлы пока лежат только на этом устройстве.' : `Правки сохранены на этом устройстве. ${status === 'wait' ? 'Они уйдут сами, когда появится связь.' : `Последних может ещё не быть на ${place()}.`}`}</p>
      <div class="stack">${status === 'login' ? '<button type="button" class="btn" data-x="login">Войти в Google</button>' : '<button type="button" class="btn" data-x="again">Повторить</button>'}
      ${status === 'error' ? `<button type="button" class="btn ghost" data-x="settings">Настройки синхронизации</button>` : ''}</div>`,
  });
  s.form.addEventListener('click', (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (!x) return;
    s.close();
    if (x === 'login') tryLogin();
    if (x === 'again') syncNow();
    if (x === 'settings' && !$('#sheet').open) syncSettings(); // иначе настройки уже под этим листом
  });
  return s;
};
/** По просьбе человека: ответ будет, даже если отправлять нечего. */
const syncNow = () => { asked = true; return runSync(); };
const scheduleSync = () => {
  if (app.demo || !app.vault) return;
  if (!app.cfg) { moveFiles(); return; } // удалённые исходники убрать с устройства
  dirty = fresh = true;
  if (!running && app.sync.status !== 'login') setSync('wait'); // экран уже перерисовал тот, кто изменил данные
  clearTimeout(timer); timer = setTimeout(runSync, 2500);
};
const runSync = async () => {
  if (!app.cfg || app.demo || !app.vault || changing) return;
  if (running) return running;
  clearTimeout(timer); dirty = false;
  running = (async () => {
    setSync('busy'); updateChrome();
    try {
      const cfg = app.cfg;
      const merged = onDrive()
        ? await drive.sync(cfg, app.vault, app.state, async (fileId) => { if (app.cfg === cfg) { cfg.fileId = fileId; await saveCfg(); } })
        : await sync(cfg, app.vault, app.state);
      const next = D.merge(app.state, merged); // за время запроса могли добавить операцию
      const changed = !D.sameState(next, app.state);
      app.state = next;
      if (changed) { persist(); updateRates(); } // с другого устройства могла прийти запись со старыми курсами
      setSync('ok');
      changed ? render() : updateChrome();
      succeed(changed);
      if (app.cfg !== cfg || onDrive()) return; // предложения агента лежат только на GitHub
      const before = app.offers().length;
      // Те же токен и репозиторий, что у данных. Не вышло — попробуем при следующей синхронизации
      const inbox = await sync(cfg, app.vault, app.inbox, INBOX).catch(() => app.inbox);
      const had = app.inbox;
      app.inbox = D.merge(app.inbox, inbox);
      if (!D.sameState(app.inbox, had)) saveInbox();
      if (app.offers().length !== before) render();
    } catch (e) {
      setSync({ OFFLINE: 'wait', LOGIN: 'login' }[e.code] ?? 'error', e.message);
      fail(e);
    }
  })();
  await running; running = null;
  if (asked && app.sync.status === 'ok') succeed(); // нажали, когда данные уже ушли, а предложения агента ещё шли
  if (app.sync.status === 'ok') moveFiles();
  if (dirty) scheduleSync();
};
// ---------- исходники документов ----------
const FILES = 'file:';
const localFile = (id) => `${FILES}${id}`;
const localFiles = async () => (await store.keys()).filter((k) => String(k).startsWith(FILES));
let sent = null; // id файлов на GitHub; null — ещё не спрашивали
let moving = null; let again = false; // moving — идущая отправка
/** Файлы идут отдельно от данных: долгая отправка не должна задерживать операции. */
const moveFiles = () => {
  if (changing) return;
  if (moving) { again = true; return; }
  moving = sendFiles().finally(() => { moving = null; if (again) { again = false; moveFiles(); } });
};
const sendFiles = async () => {
  const { cfg, vault } = app;
  const gone = (id) => D.fileGone(app.state, app.state.items[id]);
  const note = 'Отправляются файлы документов.';
  try {
    await queue; // сначала удаление записи должно сохраниться
    const here = (await localFiles()).map((k) => k.slice(FILES.length));
    for (const id of here.filter(gone)) await store.drop(localFile(id));
    if (!cfg || onDrive()) return;
    const isNew = here.some((id) => !gone(id) && !sent?.has(id) && app.state.items[id]);
    if (isNew) setSync('busy', note);
    sent = await syncFiles(cfg, app.state, async (id) => { const env = await store.read(localFile(id)); return env?.salt === vault.salt ? env : null; });
    solved('files');
    if (app.sync.text === note) setSync('ok');
  } catch (e) {
    if (!cfg) return; // с устройства удалим в следующий раз
    const text = `Файлы документов не отправлены: ${e.message}`;
    setSync(e.code === 'OFFLINE' ? 'wait' : 'error', text);
    fail(new Error(text), 'files');
  }
};
/** Настройки этого устройства с секретами: на GitHub не уходят, лежат под тем же паролем. */
const saveOwn = async (name, v) => (v ? store.write(name, await seal(app.vault, v)) : store.drop(name));
const saveCfg = () => saveOwn('cfg', app.cfg);
/** Предложения агента и решения по ним: без связи решение не должно потеряться после перезапуска. Не вышло — придут с GitHub заново. */
const saveInbox = () => saveOwn('inbox', app.inbox).catch(() => {});
const STAGED = 'next:'; // исходники под новым паролем, пока он не вступил в силу
const adoptVault = async (vault) => {
  for (const key of await store.keys()) if (String(key).startsWith(STAGED)) await store.drop(key); // остатки прерванной смены
  for (const key of await localFiles()) {
    const env = await store.read(key);
    if (env?.salt !== app.vault.salt) continue;
    const body = await open(app.vault, env).catch(() => null); // повреждённый файл не должен мешать входу
    if (body) await store.write(`${STAGED}${key}`, await seal(vault, body));
  }
  const job = queue.then(() => saveState(vault));
  queue = job.catch(() => {});
  await job;
};
const askRemotePassword = (env) => sheet({
  title: 'Пароль от данных', save: 'Открыть',
  body: `<p class="note">Данные на ${place()} зашифрованы другим паролем. После ввода данные объединятся, и на этом устройстве будет действовать тот же пароль.${onDrive() ? ' Если это старый ненужный файл, удали его на Google Drive.' : ''}</p>${input('Пароль', 'password', '', 'type="password" autocomplete="current-password"')}`,
  onSave: async (v) => {
    const vault = await deriveVault(v.password, env.salt, env.iter);
    app.state = D.merge(app.state, await open(vault, env));
    await adoptVault(vault); render(); syncNow();
  },
});

// ---------- смена пароля ----------
let changing = false; // пока меняется пароль, синхронизация ждёт: она пишет под прежним
const newFields = () => `${input('Новый пароль', 'password', '', `type="password" autocomplete="new-password" minlength="${MIN}"`, `От ${MIN} символов, например несколько случайных слов. Запиши его в KeePass.`)}
  <button type="button" class="btn ghost" data-random>Создать случайный пароль</button><p class="note" role="status" data-made hidden></p>
  ${input('Ещё раз', 'again', '', 'type="password" autocomplete="new-password"')}`;
/** Случайный пароль виден в поле и попадает в буфер. Второе поле остаётся пустым: туда вставляют уже сохранённый. */
const watchRandom = (form) => form.querySelector('[data-random]').addEventListener('click', async () => {
  const box = form.elements.password; const note = form.querySelector('[data-made]');
  box.type = 'text'; box.value = randomPassword(); form.elements.again.value = ''; form.querySelector('.err').hidden = true;
  const copied = await navigator.clipboard?.writeText(box.value).then(() => true, () => false);
  note.textContent = `${copied ? 'Скопирован.' : 'Скопируй его из поля.'} Сохрани в KeePass и вставь оттуда в поле «Ещё раз».`; note.hidden = false;
});
/** Сначала место хранения, потом устройство: оборвётся между ними — приложение спросит новый пароль, данные целы. */
const changePassword = async (vault, say) => {
  changing = true; clearTimeout(timer);
  let left = 0; // исходники, которые остались на GitHub под прежним паролем
  try {
    say('Жду, пока закончится синхронизация…');
    await running; await moving;
    if (onDrive()) {
      say('Забираю изменения других устройств…');
      app.state = D.merge(app.state, await drive.sync(app.cfg, app.vault, app.state, async (fileId) => { app.cfg.fileId = fileId; await saveCfg(); }));
      // Исходники остались на GitHub, если раньше был он. Файл там не трогаем, поэтому забираем их сюда, пока ключ прежний
      if (app.cfg.github) for (const f of D.list(app.state, 'file')) if (!(await store.read(localFile(f.id)))) await app.fileBytes(f).catch(() => { left += 1; });
      app.cfg = { ...app.cfg, past: [...app.cfg.past ?? [], app.vault.salt] };
    } else if (app.cfg) {
      const merged = await rekey(app.cfg, app.vault, vault, app.state, (n, all) => say(`Перешифровано на GitHub: ${n} из ${all}. Не закрывай приложение.`));
      app.state = D.merge(app.state, merged);
    }
    say('Перешифровываю на этом устройстве…');
    await adoptVault(vault);
  } finally { changing = false; if (dirty) scheduleSync(); }
  render(); runSync();
  return left;
};
const passwordForm = () => {
  let vault; let typed; // повтор после обрыва идёт с тем же ключом: GitHub мог его уже принять
  const s = sheet({
    title: 'Смена пароля', save: 'Сменить',
    body: `${newFields()}<p class="note" role="status" data-step hidden></p>
      <p class="note">${app.cfg ? 'Другие устройства один раз спросят новый пароль. ' : ''}${app.cfg && !onDrive() ? 'В MCP нужно будет войти заново. ' : ''}Копии, сделанные раньше${app.cfg ? `, и старые версии на ${place()}` : ''} открываются прежним паролем.</p>`,
    onSave: async (v, form) => {
      checkNew(v.password, v.again);
      const step = form.querySelector('[data-step]'); const parts = [form.querySelector('header'), ...form.querySelectorAll('.body > :not([data-step])')];
      const say = (text) => { step.textContent = text; step.hidden = !text; };
      for (const n of parts) n.inert = true;
      try {
        say('Готовлю новый ключ…');
        if (typed !== v.password) { vault = await deriveVault(v.password); typed = v.password; }
        const left = await changePassword(vault, say);
        app.toast(`Пароль изменён${left ? `. Исходников, которые остались на GitHub под прежним: ${left}` : ''}`, left ? 6000 : undefined);
      } finally { say(''); for (const n of parts) n.inert = false; }
    },
  });
  watchRandom(s.form);
};

// ---------- вход в Google ----------
const loginHome = () => new URL('./', location.href).href; // этот адрес записан в Google Cloud
/** Уходим на страницу Google в том же окне: у приложения с экрана «Домой» своё хранилище, из другого окна токен не вернётся. */
const googleLogin = async (mode = 'connect') => {
  if (!navigator.onLine) throw new Error('Нет сети. Войти в Google можно, когда она появится');
  await queue;
  if (app.unsaved) throw new Error('Сначала дождись сохранения на устройстве');
  const { url, pending } = google.loginRequest({ redirect: loginHome(), mode, email: onDrive() ? app.cfg.email : '' });
  await store.write('oauth', pending);
  location.assign(url);
};
const tryLogin = (mode) => googleLogin(mode).catch((e) => app.toast(e.message, 5000));
/** Ответ Google в адресе страницы. Токен сразу убираем из адреса и истории, до ввода пароля он только в памяти. */
const takeLogin = async () => {
  const { hash } = location;
  if (!google.isReturn(hash)) return null;
  history.replaceState(null, '', location.pathname);
  try {
    const pending = await store.read('oauth');
    await store.drop('oauth');
    return google.readReturn(hash, pending);
  } catch (e) { return { error: e.message }; }
};
let login = null;
/** Подключение меняется, только когда Drive ответил. До этого работает прежнее. */
const applyLogin = async () => {
  const got = login; login = null;
  if (!got) return;
  if (got.error) return app.toast(got.error, 6000);
  try {
    const next = { type: 'drive', token: got.token, exp: got.exp };
    next.email = await drive.account(next);
    if (onDrive() && app.cfg.email === next.email && app.cfg.fileId) next.fileId = app.cfg.fileId;
    const github = onDrive() ? app.cfg.github : app.cfg; // чтобы вернуться на GitHub без нового токена
    if (github) next.github = github;
    if (app.cfg?.past) next.past = app.cfg.past;
    app.cfg = next; await saveCfg();
  } catch (e) { app.toast(e.message, 6000); }
};
/** Переход с GitHub: сначала забираем оттуда всё свежее, файл на GitHub не трогаем. */
const driveForm = () => {
  let skip = false;
  return sheet({
    title: 'Google Drive', save: 'Перейти',
    body: `<p class="note">Перед переходом приложение заберёт с GitHub последние изменения. На Google Drive уйдут все данные, зашифрованные тем же паролем. Файл на GitHub останется, вернуться можно в настройках.</p>
      <p class="note">Исходники документов хранятся только на GitHub. Уже отправленные будут открываться, а новые останутся на устройстве, где их добавили.</p>
      <p class="note">Переведи на Google Drive и другие свои устройства: оставшись на GitHub, они не увидят новых изменений.</p>
      <p class="note">Агент через MCP работает только с GitHub. После перехода он будет видеть старые данные, а его предложения сюда не придут.</p>`,
    onSave: async () => {
      if (app.offers().length) throw new Error('Сначала реши, что делать с предложениями агента: после перехода их не будет видно');
      if (!skip) {
        do await runSync(); while (dirty);
        if (app.offers().length) throw new Error('С GitHub пришли предложения агента. Сначала реши, что с ними делать');
        if (app.sync.status !== 'ok') { skip = true; alarm = null; throw new Error(`Не удалось забрать изменения с GitHub: ${app.sync.text}. Нажми «Перейти» ещё раз, если на других устройствах ничего не менялось`); }
      }
      await googleLogin();
      return false; // лист закроет переход на страницу Google
    },
  });
};

// ---------- курсы ----------
let ratesTried = 0; // неполный ответ не помечается сегодняшним, поэтому повторяем не чаще раза в 10 минут
const updateRates = async (force = false) => {
  const fresh = () => !force && (D.get(app.state, 'rates')?.date === app.today || Date.now() - ratesTried < 600000);
  const source = () => D.get(app.state, 'rates')?.arsSource ?? 'cripto';
  if (app.demo || fresh()) return true;
  const asked = source();
  ratesTried = Date.now();
  const got = await fetchRates(asked, D.ratedCurrencies(app.state)).catch(() => ({}));
  // Пока ждали ответ, синхронизация могла принести свежие курсы или другой источник
  if (D.get(app.state, 'rates')?.date === app.today && !force) return true;
  if (source() !== asked) { ratesTried = 0; return updateRates(force); }
  if (!Object.keys(got).length) return false;
  const old = D.get(app.state, 'rates');
  const done = complete(got, D.ratedCurrencies(app.state), old?.values);
  // Неполный ответ с прежними числами не записываем: иначе каждая попытка уходила бы на GitHub
  if (!done && Object.entries(got).every(([c, v]) => old?.values?.[c]?.manual || old?.values?.[c]?.v === v)) return true;
  app.commit((s) => D.refreshRates(s, got, done ? app.today : old?.date));
  return true;
};

// ---------- настройки ----------
const download = async (name, type, text) => {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad/.test(navigator.userAgent)) return navigator.share({ files: [file] }).catch(() => {});
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
app.download = download;
const settings = () => {
  const st = D.get(app.state, 'settings') ?? {};
  const r = D.get(app.state, 'rates') ?? { values: {}, arsSource: 'cripto' };
  const src = r.arsSource ?? 'cripto';
  const rated = D.ratedCurrencies(app.state);
  const shown = { currencies: D.currencies(app.state).join('\n'), routes: D.routes(app.state).join('\n') };
  const area = (label, name, value, hint = '', attrs = '') => `<label class="f"><span>${label}</span><textarea name="${name}" rows="6" ${attrs}>${esc(value)}</textarea>${hint ? `<small>${hint}</small>` : ''}</label>`;
  const rateText = (v) => (v ? String(Math.round(v * 1e4) / 1e4).replace('.', ',') : '');
  const rate = (c) => input(`${esc(c)} за 1 USD`, `rate_${esc(c)}`, rateText(r.values[c]?.v), 'inputmode="decimal" autocomplete="off" placeholder="нет курса"', r.values[c]?.manual ? 'Задан вручную. Очисти поле, чтобы снова брать автоматически.' : '');
  // Подписи кнопок, которые меняются в листах, открытых из настроек
  const labels = () => ({ status: statusLabel(app.state), services: `Сервисы: ${D.list(app.state, 'service').length}`, tariffs: `Тарифы переводов: ${D.list(app.state, 'route').length}`, groups: `Группы: ${D.list(app.state, 'group').length}`, people: `Люди: ${D.persons(app.state).length}`,
    laws: `Декларации: ${D.list(app.state, 'law').filter((l) => l.kind === 'declaration').length}`, ai: app.ai ? `Агент: ${serviceOf(app.ai).name}` : 'Подключить Claude или Gemini' });
  const s = sheet({
    title: 'Настройки',
    back: () => {
      // Настройки или курсы изменились в открытом листе, например правкой агента: форма показала бы и записала старое
      if (D.get(app.state, 'settings')?.updatedAt !== st.updatedAt || D.get(app.state, 'rates')?.updatedAt !== r.updatedAt) {
        if ([...s.form.elements].some((el) => el.defaultValue !== undefined && el.value !== el.defaultValue)) app.toast('Настройки изменились, несохранённое в форме сброшено');
        return settings();
      }
      updateChrome(); // строка о синхронизации могла устареть
      for (const [x, text] of Object.entries(labels())) { const b = s.form.querySelector(`[data-x=${x}]`); if (b) b.textContent = text; }
    },
    body: tabs('settings', 'Раздел настроек', [
      { id: 'main', name: 'Общее', body: `<section><h3>Обо мне</h3><p class="note">По налоговому резидентству приложение показывает, какая страна узнаёт о твоих счетах.</p>
        <button type="button" class="btn ghost" data-x="status">${labels().status}</button></section>
      <section><h3>Справочники</h3><p class="note">Банки, биржи и кошельки, где открыты счета, цены переводов между ними и декларации. Всё вместе, с поиском и твоими записями, — в базе знаний.</p>
        <button type="button" class="btn ghost" data-x="knowledge">База знаний</button>
        <button type="button" class="btn ghost" data-x="services">${labels().services}</button>
        <button type="button" class="btn ghost" data-x="tariffs">${labels().tariffs}</button>
        <button type="button" class="btn ghost" data-x="laws">${labels().laws}</button></section>` },
      { id: 'money', name: 'Валюты', body: `<section><h3>Валюты</h3>
        ${select('Итоги показывать в', 'base', D.currencies(app.state).map((c) => [c, c]), st.base ?? 'USD')}
        ${rated.includes('ARS') ? select('Курс песо', 'arsSource', Object.entries(ARS_SOURCES), src) + '<p class="note">По этому курсу песо пересчитываются в итогах и прогнозе.</p><p class="note" role="status" data-from="source" hidden></p>' : ''}
        ${rated.map(rate).join('')}
        <p class="note">${r.date ? `Обновлены ${day(r.date)}. ` : ''}USDT и USDC считаются равными доллару${app.demo ? '' : ', пока не задан курс'}.</p>
        ${app.demo ? '' : '<button type="button" class="btn ghost" data-x="rates">Обновить курсы</button><p class="note" role="status" data-from="button" hidden></p>'}</section>` },
      { id: 'lists', name: 'Списки', body: `<section><h3>Группы и люди</h3><p class="note">Новое имя сразу появится во всех записях. Удалишь — записи останутся.</p>
        <button type="button" class="btn ghost" data-x="groups">${labels().groups}</button>
        <button type="button" class="btn ghost" data-x="people">${labels().people}</button></section>
      <section><h3>Списки</h3><p class="note">По одному в строке.</p>
        ${area('Валюты', 'currencies', shown.currencies, 'Например USD или BRL. Валюты твоих счетов и плана остаются в списке.', 'autocapitalize="characters" autocorrect="off" spellcheck="false"')}
        ${area('Способы перевода', 'routes', shown.routes)}
        ${area('Категории', 'categories', D.categories(app.state).join('\n'))}</section>` },
      { id: 'data', name: 'Данные', body: `<section><h3>Синхронизация</h3>
        ${app.demo ? '<p class="note">В примере выключена.</p>' : app.cfg ? `<p class="note" data-sync>${esc(syncNote())}</p>${app.sync.status === 'login' ? '<button type="button" class="btn ghost" data-x="google">Войти в Google</button>' : '<button type="button" class="btn ghost" data-x="now">Синхронизировать</button>'}<button type="button" class="btn ghost" data-x="github">${onDrive() ? 'Перейти на GitHub' : 'Изменить подключение'}</button>${!onDrive() && google.available() ? '<button type="button" class="btn ghost" data-x="google">Перейти на Google Drive</button>' : ''}` : `<p class="note">Данные только на этом устройстве.</p>${google.available() ? '<button type="button" class="btn ghost" data-x="google">Подключить Google Drive</button>' : ''}<button type="button" class="btn ghost" data-x="github">Подключить GitHub</button>`}</section>
      <section><h3>Данные</h3>${app.unsaved ? `<p class="err">${esc(app.unsaved)}</p>` : ''}<div class="stack">
        <button type="button" class="btn ghost" data-x="agent">Правки агента</button>
        ${app.demo ? '' : `<button type="button" class="btn ghost" data-x="ai">${labels().ai}</button>`}
        ${app.demo ? '' : '<button type="button" class="btn ghost" data-x="chat">Спросить агента</button>'}
        <button type="button" class="btn ghost" data-x="modules">Отчёты и выгрузки</button>
        ${app.demo ? '<button type="button" class="btn" data-x="exit">Выйти из примера</button>' : `<button type="button" class="btn ghost" data-x="backup">Сохранить зашифрованную копию</button>
        <button type="button" class="btn ghost" data-x="restore">Восстановить из копии</button>
        <button type="button" class="btn ghost" data-x="password">Сменить пароль</button>
        <button type="button" class="btn ghost" data-x="lock">Заблокировать</button>
        <button type="button" class="btn danger" data-x="wipe">Стереть с этого устройства</button><p class="note">Исходники документов в копию не входят.</p>`}</div></section>` },
    ]),
    onSave: (v) => {
      const edits = {}; // только то, что изменили в форме: остальное могла обновить синхронизация
      for (const c of rated) {
        const inputEl = s.form.elements[`rate_${c}`];
        if (inputEl.value === inputEl.defaultValue) continue;
        if (!inputEl.value.trim()) { edits[c] = null; continue; }
        const x = D.parseNum(inputEl.value, { thousands: false });
        if (!(x > 0)) throw new Error(`Курс ${c}: введи число больше нуля`);
        edits[c] = { v: x, manual: true };
      }
      const lines = (s) => [...new Set(s.split('\n').map((x) => x.trim()).filter(Boolean))];
      const lists = { categories: lines(v.categories) };
      const typed = lines(v.currencies.toUpperCase());
      const wrong = typed.find((c) => !isCurrency(c));
      if (wrong) throw new Error(`Валюта «${wrong}»: нужен код латиницей, например USD`);
      if (typed.join('\n') !== shown.currencies) lists.currencies = typed.length ? typed : undefined;
      const names = lines(v.routes);
      if (names.join('\n') !== shown.routes) lists.routes = names.length ? names : undefined;
      const newSource = !!v.arsSource && v.arsSource !== src;
      const late = newSource && v.arsSource !== loadedSrc; // сохранили раньше, чем пришёл курс нового источника
      const got = { ...loaded };
      if (late) delete got.ARS;
      for (const c of freed) edits[c] ??= null;
      app.commit((x) => {
        const next = D.put(x, { ...st, id: 'settings', type: 'settings', base: v.base, ...lists });
        const fill = (y) => { // загруженное в форму — автоматический курс, не ручной
          const { values, date } = D.get(y, 'rates') ?? {};
          return Object.keys(got).length ? D.refreshRates(y, got, complete(got, rated, values) ? app.today : date) : y;
        };
        if (!newSource && !Object.keys(edits).length) return fill(next);
        const cur = D.get(next, 'rates') ?? r;
        const values = { ...cur.values };
        for (const [c, e] of Object.entries(edits)) if (e) values[c] = e; else delete values[c];
        // без даты курс запросится снова, если новый источник сейчас не ответит
        return fill(D.put(next, { ...cur, id: 'rates', type: 'rates', values, ...(newSource && { arsSource: v.arsSource }), ...(late && { date: undefined }) }));
      }, 'Сохранено');
      if (late) updateRates(true); else app.rates();
    },
  });
  // Курсы загружаются только в поля формы, записывает их «Сохранить»
  const loaded = {}; const freed = new Set(); // freed — ручной курс стёрли, и вместо него загрузился автоматический
  let loadedSrc = src; let asks = 0;
  const loadRates = async (from) => {
    const source = s.form.elements.arsSource;
    const asked = source?.value ?? src;
    const ask = ++asks;
    const say = (text) => s.form.querySelectorAll('[data-from]').forEach((n) => { n.hidden = n.dataset.from !== from; n.textContent = n.hidden ? '' : text; });
    if (app.demo) return say('В примере курсы не загружаются.');
    say('Запрашиваю курс…');
    const got = await fetchRates(asked, rated).catch(() => ({}));
    if (ask !== asks) return undefined; // источник уже сменили ещё раз
    const kept = []; const missing = [];
    for (const c of rated) {
      const box = s.form.elements[`rate_${c}`];
      const typed = box.value.trim() && (box.value !== box.defaultValue || (r.values[c]?.manual && !freed.has(c)));
      if (typed) { kept.push(c); continue; }
      if (!(got[c] > 0)) { missing.push(c); continue; }
      if (r.values[c]?.manual) { freed.add(c); box.parentElement.querySelector('small')?.remove(); }
      loaded[c] = got[c];
      box.value = box.defaultValue = rateText(got[c]); // равно начальному — значит, не ручная правка
    }
    const lost = missing.includes('ARS') && asked !== loadedSrc;
    if (lost) source.value = loadedSrc; else loadedSrc = asked;
    const others = lost ? missing.filter((c) => c !== 'ARS') : missing;
    return say([
      lost && `${ARS_SOURCES[asked]}: источник не ответил. Оставлен прежний выбор: ${ARS_SOURCES[loadedSrc]}. Попробуй позже или впиши курс вручную.`,
      others.length && `Источник не ответил: ${others.join(', ')}. Попробуй позже или впиши курс вручную.`,
      kept.length && `Вписано вручную и не изменено: ${kept.join(', ')}. Чтобы брать курс автоматически, очисти поле и нажми «Обновить курсы».`,
      !lost && missing.length + kept.length < rated.length && 'Курс загружен. Нажми «Сохранить», чтобы применить.',
    ].filter(Boolean).join(' '));
  };
  s.form.elements.arsSource?.addEventListener('change', () => loadRates('source'));
  s.form.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    const x = b.dataset.x;
    if (x === 'github') over(() => githubForm(s.close));
    if (x === 'google' && app.cfg && !onDrive()) over(driveForm);
    else if (x === 'google') { b.disabled = true; try { await googleLogin(); } catch (err) { b.disabled = false; s.complain(err); } }
    if (x === 'knowledge') over(() => knowledgeSheet(app));
    if (x === 'status') over(() => statusSheet(app));
    if (x === 'services') over(() => servicesSheet(app));
    if (x === 'tariffs') over(() => tariffsSheet(app));
    if (x === 'groups') over(() => groupsSheet(app));
    if (x === 'people') over(() => peopleSheet(app));
    if (x === 'laws') over(() => lawsSheet(app));
    if (x === 'now') syncNow();
    if (x === 'rates') { b.disabled = true; await loadRates('button'); b.disabled = false; }
    if (x === 'agent') over(() => agentSheet(app));
    if (x === 'ai') over(() => aiForm(app));
    if (x === 'chat') over(() => chatSheet(app));
    if (x === 'modules') over(() => modulesSheet(app));
    if (x === 'backup') download(`priliv-${app.today}.enc.json`, 'application/json', JSON.stringify(await seal(app.vault, app.state)));
    if (x === 'password') over(passwordForm);
    if (x === 'restore') over(() => restoreForm(s.close));
    if (x === 'exit') location.reload();
    if (x === 'lock') { await queue; await store.drop('key'); location.reload(); }
    if (x === 'wipe') {
      if (!b.dataset.sure) { b.dataset.sure = 1; const only = (await localFiles()).map((k) => k.slice(FILES.length)).filter((id) => D.get(app.state, id) && !sent?.has(id)).length;
        b.textContent = only ? `Точно стереть? Исходников документов, которых нет на GitHub: ${only}. Они пропадут` : app.cfg && app.sync.status === 'ok' ? `Точно стереть? Копия останется на ${place()}` : onDrive() ? 'Точно стереть? Последние правки не отправлены на Google Drive' : 'Точно стереть? Копии на GitHub нет'; return; }
      await queue; await store.wipe(); location.reload();
    }
  });
};
const syncSettings = () => { pick('settings:data'); settings(); };
/** done — закрыть и лист, из которого открыли: после восстановления и подключения данные в нём уже не те. */
const restoreForm = (done) => sheet({
  title: 'Восстановление', save: 'Восстановить',
  body: `<p class="note">Данные из копии добавятся к текущим. Если запись есть и там и там, останется более поздняя правка.</p>
    ${fileInput('Файл копии', 'file', 'accept=".json,application/json"')}
    ${input('Пароль, с которым сделана копия', 'password', '', 'type="password" autocomplete="current-password"')}`,
  onSave: async (v) => {
    if (!v.file?.size) throw new Error('Выбери файл копии');
    let env;
    try { env = JSON.parse(await v.file.text()); } catch { throw new Error('Это не файл копии'); }
    if (!env?.salt || !env.data) throw new Error('Это не файл копии');
    const data = await open(await deriveVault(v.password, env.salt, env.iter), env);
    const plan = restorePlan(app.state, data);
    const gone = plan.gone ? ` Не возвращено: ${plan.gone}, эти записи удалены позже копии` : '';
    if (!plan.added && !plan.updated) return app.toast(`В копии нет ничего новее текущих данных.${gone}`);
    app.commit((s) => restorePlan(s, data).next, `Восстановлено: добавлено ${plan.added}, обновлено ${plan.updated}.${gone}`);
    done();
  },
});
const githubFields = (c) => `${input('Владелец', 'owner', c?.owner, 'autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="имя на GitHub"')}
  ${input('Приватный репозиторий', 'repo', c?.repo ?? 'priliv-data', 'autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"')}
  ${input('Токен', 'token', '', 'type="password" autocomplete="off"', 'Fine-grained token только на этот репозиторий, право Contents: Read and write.')}`;
const readCfg = (v, old) => {
  const cfg = { owner: v.owner.trim(), repo: v.repo.trim(), token: v.token.trim() || old?.token };
  if (!cfg.owner || !cfg.repo || !cfg.token) throw new Error('Заполни владельца, репозиторий и токен');
  return cfg;
};
const githubForm = (done, old = onDrive() ? app.cfg.github : app.cfg) => sheet({
  title: 'GitHub', save: 'Подключить',
  body: `${githubFields(old)}${old ? '<p class="note">Оставь токен пустым, чтобы не менять его.</p>' : ''}`,
  onSave: async (v) => {
    const cfg = readCfg(v, old);
    await checkRepo(cfg);
    app.cfg = cfg; await saveCfg();
    done();
    setTimeout(syncNow); // после закрытия листов: может понадобиться пароль
  },
});

// ---------- вход ----------
const enter = () => {
  document.body.classList.remove('locked');
  $('#gate').hidden = true; $('#gate').innerHTML = '';
  render();
  updateRates(); applyLogin().then(runSync);
  if (!app.demo) navigator.storage?.persist?.().catch(() => {});
};
const gate = (html, onSubmit) => {
  document.body.classList.add('locked');
  const g = $('#gate'); g.hidden = false;
  g.innerHTML = `<form novalidate><img src="${window.PRILIV_ICON ?? 'icons/icon.svg'}" alt="" width="64" height="64">${html}<p class="err" role="alert" hidden></p></form>`;
  const form = g.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); const err = form.querySelector('.err');
    if (btn.disabled) return;
    btn.disabled = true; err.hidden = true;
    try { await onSubmit(Object.fromEntries(new FormData(form))); } catch (x) { err.textContent = x.message; err.hidden = false; } finally { btn.disabled = false; }
  };
  g.onclick = (e) => { const x = e.target.dataset?.g; if (x === 'demo') startDemo(); if (x === 'join') joinGate(); if (x === 'drive') tryLogin('join'); if (x === 'new') newGate(); };
};
const REMEMBER = check('Не спрашивать пароль на этом устройстве', 'remember', false, 'Удобно, если телефон закрыт Face ID.');
const remember = async (v) => { if (v.remember) await store.write('key', app.vault); };
const newGate = () => { gate(`<h1>Прилив</h1><p>Счета в разных странах, ожидаемые доходы и прогноз на полгода. Данные шифруются на этом устройстве твоим паролем.</p>
  ${newFields()}<p class="note">Восстановить забытый пароль нельзя.</p>${REMEMBER}
  <button class="btn" type="submit">Создать</button><button class="btn ghost" type="button" data-g="join">Данные уже есть на GitHub</button>${google.available() ? '<button class="btn ghost" type="button" data-g="drive">Данные уже есть на Google Drive</button>' : ''}<button class="btn ghost" type="button" data-g="demo">Посмотреть на примере</button><p class="note"><a href="privacy.html">Что происходит с данными</a></p>`,
async (v) => {
  checkNew(v.password, v.again);
  await saveState(await deriveVault(v.password));
  await remember(v); enter();
}); watchRandom($('#gate form')); };
const joinGate = () => gate(`<h1>Подключить данные</h1>${githubFields()}${input('Пароль от данных', 'password', '', 'type="password" autocomplete="current-password"')}${REMEMBER}
  <button class="btn" type="submit">Открыть</button><button class="btn ghost" type="button" data-g="new">Назад</button>`,
async (v) => {
  const cfg = readCfg(v);
  await checkRepo(cfg);
  const remote = await pull(cfg);
  if (!remote) throw new Error('В этом репозитории ещё нет данных. Вернись и создай новое хранилище');
  const vault = await deriveVault(v.password, remote.env.salt, remote.env.iter);
  app.state = await open(vault, remote.env);
  await saveState(vault); app.cfg = cfg;
  await saveCfg(); await remember(v); enter();
});
const joinDriveGate = (cfg) => gate(`<h1>Данные на Google Drive</h1><p>Вход выполнен. Введи пароль, которым зашифрованы данные.</p>${input('Пароль от данных', 'password', '', 'type="password" autocomplete="current-password"')}${REMEMBER}
  <button class="btn" type="submit">Открыть</button><button class="btn ghost" type="button" data-g="new">Назад</button>`,
async (v) => {
  const [first] = await drive.pullAll(cfg);
  if (!first) throw new Error('На этом Google Drive ещё нет данных. Вернись и создай новое хранилище');
  const vault = await deriveVault(v.password, first.env.salt, first.env.iter);
  app.state = await open(vault, first.env); // остальные файлы добавит первая синхронизация
  cfg.email = await drive.account(cfg).catch(() => '');
  await saveState(vault); app.cfg = cfg;
  await saveCfg(); await remember(v); enter();
});
const unlockGate = (env) => gate(`<h1>Прилив</h1>${input('Пароль', 'password', '', 'type="password" autocomplete="current-password"')}${REMEMBER}<button class="btn" type="submit">Открыть</button>`,
  async (v) => {
    const vault = await deriveVault(v.password, env.salt, env.iter);
    await load(vault, env); await remember(v); enter();
  });
const load = async (vault, env) => {
  app.state = await open(vault, env);
  app.vault = vault;
  const own = async (name) => { const x = await store.read(name); return x ? open(vault, x).catch(() => null) : null; };
  app.cfg = await own('cfg'); app.ai = readAi(await own('ai')); app.bybit = await own('bybit'); app.inbox = (await own('inbox')) ?? app.inbox;
};
const startDemo = () => { app.demo = true; app.state = demoState(app.today); enter(); };

// ---------- события ----------
const ACTIONS = {
  settings,
  sync: () => { if (app.sync.status === 'login') tryLogin(); else if (app.demo || !app.cfg || app.unsaved) syncSettings(); else syncNow(); },
  offers: () => agentSheet(app),
  chat: () => chatSheet(app),
  account: (d) => accountForm(app, D.get(app.state, d.id)),
  bank: (d) => bankForm(app, { service: D.get(app.state, d.id) }),
  tx: (d) => txForm(app, { tx: D.get(app.state, d.id) }),
  add: () => { const { act, kind } = plus(); ACTIONS[act]({ kind }); },
  operation: (d) => txForm(app, { kind: d.kind }),
  planned: (d) => ruleForm(app, { kind: d.kind, fact: true, kinds: !d.kind }),
  ahead: () => aheadSheet(app),
  compare: () => compareSheet(app),
  subscription: () => ruleForm(app, { fact: true, preset: { category: D.SUBSCRIPTIONS } }),
  group: (d) => (d.id ? groupSheet(app, d.id) : newGroup(app, { kind: d.kind })),
  groups: () => groupsSheet(app),
  person: (d) => personSheet(app, d.id),
  arrange: () => { pick(`arrange:${app.tab === 'plan' ? 'rule' : 'tx'}`); arrangeSheet(app); },
  goal: (d) => goalForm(app, D.get(app.state, d.id)),
  knowledge: () => knowledgeSheet(app),
  watch: () => watchSheet(app),
  statements: (d) => (d.id ? settleSheet(app, d.id) : statementsSheet(app)),
  incomes: () => incomesSheet(app),
  filing: (d) => filingSheet(app, { id: d.id, year: +d.year, month: +d.month || undefined }),
  remind: (d) => reminderForm(app, { item: D.get(app.state, d.id) }),
  reminded: (d) => doneReminder(app, d.id),
  laws: () => lawsSheet(app),
  calendar: () => moduleSheet(app, 'calendar'),
  notices: (d) => { setSeen(d.open ? seenNow(notices(app)) : ''); render(); },
  gist: (d) => { app.gist = d.open ? '' : '1'; local.set('gist', app.gist); render(); },
  span: (d) => { app.span = d.k; render(); },
  dueFilter: (d) => { app.dueFilter = d.k; render(); },
  rule: (d) => ruleForm(app, { rule: D.get(app.state, d.id) }),
  confirm: (d) => confirmDue(app, D.get(app.state, d.id), d.date),
  due: (d) => dueSheet(app, D.get(app.state, d.id), d.date),
  topup: (d) => {
    const a = D.get(app.state, d.id);
    ruleForm(app, { kind: 'transfer', preset: { name: `Пополнить: ${a.name}`, amount: Math.ceil(d.amount), currency: d.cur, toAccountId: a.id, freq: 'once', start: d.date > app.today ? D.addDays(d.date, -1) : app.today } });
  },
  months: (d) => { app.months = Number(d.n); local.set('months', d.n); render(); },
  focus: (d) => { app.focus = d.id; const x = $('.chips.scroll')?.scrollLeft; render(); if ($('.chips.scroll')) $('.chips.scroll').scrollLeft = x; },
  filter: (d) => { app.filter = d.k; app.limit = OPS; render(); },
  by: (d) => { app.by = d.k; local.set('by', d.k); app.limit = OPS; render(); },
  findOpen: () => { app.findOpen = !app.findOpen; redraw(); },
  findClear: () => { app.find = {}; app.findOpen = false; app.limit = OPS; redraw(); },
  more: () => { app.limit += 50; render(); },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-go]');
  if (!b || b.closest('#sheet')) return;
  if (b.dataset.part) { pick(b.dataset.part); if (b.dataset.go) app.by = ''; } // предупреждение ведёт к записи, а она стоит во вкладке списка
  if (b.dataset.go) go(b.dataset.go); else ACTIONS[b.dataset.act](b.dataset);
});
main.addEventListener('input', (e) => {
  if (!e.target.closest('.find')) return;
  app.find = { ...app.find, [e.target.name]: e.target.value }; app.limit = OPS; render();
});
main.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.find input')) e.target.blur(); });
$('#sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) dismiss(); });
$('#sheet').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) e.preventDefault(); }); // курсор остаётся в поле
// Второй Escape подряд Chrome не даёт отменить в событии cancel и закрывает лист сам, поэтому клавишу ловим раньше
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && $('#sheet').open) { e.preventDefault(); dismiss(); } });
watchFiles(document);
watchLists(document);
const reorder = (key, ids) => app.commit((s) => D.saveOrder(s, key, ids));
watchDrag(main, reorder);
watchDrag($('#sheet'), (key, ids) => { reorder(key, ids); refresh(); }, (id, groupId) => {
  try { app.commit((s) => D.moveRule(s, id, groupId), groupId ? `Перенесено в «${D.groupName(app.state, groupId)}»` : 'Теперь без группы'); } catch (e) { app.toast(e.message, 5000); }
  refresh();
});
document.addEventListener('click', (e) => { if (e.target.closest('main [data-tab]')) showPlus(); }); // после watchLists: вкладка уже переключена
document.addEventListener('visibilitychange', () => {
  if (!app.vault || document.body.classList.contains('locked')) return;
  if (document.visibilityState === 'hidden') { if (dirty) runSync(); } else { if (app.today !== D.localToday()) render(); pickUp(); updateRates(); runSync(); }
});
window.addEventListener('online', runSync);
let w = innerWidth;
window.addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; const c = $('#chart'); if (c) drawChart(c, chartData(app)); } });

const boot = async () => {
  if (window.PRILIV_DEMO) return startDemo();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  let env;
  try { env = await store.read('state'); } catch { return gate('<h1>Прилив</h1><p>Браузер не даёт хранить данные. Выйди из приватного режима и открой снова.</p>', () => {}); }
  login = await takeLogin();
  if (!env) {
    const got = login; login = null;
    if (got?.token && got.mode === 'join') return joinDriveGate({ type: 'drive', token: got.token, exp: got.exp });
    newGate();
    if (got?.error) app.toast(got.error, 6000);
    return undefined;
  }
  const vault = await store.read('key').catch(() => null);
  if (vault) try { await load(vault, env); return enter(); } catch { /* ключ устарел — спросим пароль */ }
  unlockGate(env);
};
boot();
