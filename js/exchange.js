// Листы Bybit: ключ и загрузка движений в сверку.
import * as D from './domain.js';
import { COINS, HISTORY, checkKey, readBybit } from './bybit.js';
import { addCoin, feedDoc, feedFrom, isMixed, putSwaps } from './reconcile.js';
import { esc, dayYear, money } from './format.js';
import { sheet, busy, input, select, chips, uid } from './sheet.js';

const ASK = 'ask';
const pages = 'target="_blank" rel="noopener noreferrer"';
const accountsIn = (app, coin) => D.list(app.state, 'account').filter((a) => a.currency === coin);
/** Счета, которые ещё есть: { USDT: id }. */
const linked = (app) => Object.fromEntries(Object.entries(app.bybit?.accounts ?? {}).filter(([coin, id]) => D.get(app.state, id)?.currency === coin));

/** Счета биржи, по порядку монет. */
export const bybitAccounts = (app) => { const now = linked(app); return COINS.flatMap((c) => now[c] ?? []); };
/** Монеты без счёта, о которых владелец ещё не решил. Пустая строка — решил не загружать. */
const undecided = (app) => { const now = linked(app); return COINS.filter((c) => !now[c] && app.bybit.accounts?.[c] !== ''); };

/** Ключ и счета. */
export const bybitForm = (app) => {
  const own = app.bybit;
  const saved = own ? 'Сохранён. Оставь пустым, чтобы не менять.' : '';
  const now = linked(app);
  const { form } = sheet({
    title: 'Bybit', save: own ? 'Сохранить' : 'Подключить',
    body: `<p class="note">Приложение само заберёт движения счёта Funding (P2P, пополнения, выводы) и остаток вместе с Earn и торговым счётом.</p>
      <ol class="note"><li>Открой управление ключами на том сайте, где лежат деньги: <a href="https://www.bybit.com/app/user/api-management" ${pages}>bybit.com</a> или <a href="https://www.bybit.eu/app/user/api-management" ${pages}>bybit.eu</a>. Ключи одного сайта на другом не работают.</li><li>Создай ключ «System-generated» с доступом «Read-Only» и правом на чтение разделов «Assets» и «Earn».</li><li>IP-адрес не привязывай: у телефона он меняется. Такой ключ живёт около трёх месяцев, приложение напомнит о замене.</li></ol>
      ${input('Ключ', 'key', '', 'type="password" autocomplete="off"', saved)}
      ${input('Секрет', 'secret', '', 'type="password" autocomplete="off"', saved || 'Bybit показывает его один раз. Хранится только на этом устройстве, зашифрован твоим паролем.')}
      ${COINS.map((c) => { const list = accountsIn(app, c); return select(`Счёт ${c}`, `acc_${c}`, [...list.map((a) => [a.id, a.name]), [ASK, 'Спросить при загрузке'], ['', 'Не загружать']], now[c] ?? (own?.accounts?.[c] === '' ? '' : !own && list.length === 1 ? list[0].id : ASK)); }).join('')}
      ${own?.expires ? `<p class="note">Ключ bybit.${esc(own.site)} действует до ${dayYear(own.expires)}.</p>` : ''}`,
    onSave: async (v) => {
      const [key, secret] = [v.key.trim(), v.secret.trim()];
      if (!!key !== !!secret || (!own && !key)) throw new Error('Вставь и ключ, и секрет');
      if (/[^\w-]/.test(key + secret)) throw new Error('В ключе и секрете только латинские буквы и цифры. Скопируй их ещё раз');
      const accounts = Object.fromEntries(COINS.filter((c) => v[`acc_${c}`] !== ASK).map((c) => [c, v[`acc_${c}`]]));
      if (COINS.every((c) => accounts[c] === '')) throw new Error('Выбери, что загружать');
      const next = key ? { key, secret } : { key: own.key, secret: own.secret };
      const known = await busy(form, 'Bybit проверяет ключ', (signal) => checkKey(next, signal), '');
      if (!known || !form.isConnected) return false;
      await app.saveBybit({ ...next, ...known, accounts });
      app.toast('Bybit подключён');
      return true;
    },
    onDelete: own && (() => { app.saveBybit(null); app.toast('Ключ удалён с этого устройства. На Bybit его тоже удали', 4000); }),
    sure: 'Точно удалить ключ? Сверки останутся',
  });
};

/** Исходники сверок в хранилище, затем сами сверки. change(state) — что записать до них, after(state) — после. false — лист уже закрыли. */
const saveDocs = async (app, form, docs, coins, change = (s) => s, after = (s) => s) => {
  const sources = await app.keep(docs.map((d) => ({ name: `Bybit ${d.coin} ${d.doc.from} – ${d.doc.to}.json`, mime: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(coins[d.coin].raw)) })));
  if (!form.isConnected) { app.unkeep(sources); return false; }
  // Незаконченная сверка обновляется целиком: прежний исходник ей больше не нужен
  app.commit((s) => after(docs.reduce((x, { doc }, i) => D.addFiles(D.put(D.filesOf(x, doc.id).reduce((y, f) => D.remove(y, f.id), x), doc), doc.id, sources[i] ? [sources[i]] : []), change(s))));
  return true;
};
/** Загрузить движения. form — открытый лист, поверх него видно ожидание. Возвращает { ids, fresh }: сверки и монеты без счёта, для coinsForm(). null — отменили. */
export const loadBybit = async (app, form) => {
  const accounts = Object.entries(linked(app)); const ask = undecided(app);
  if (!accounts.length && !ask.length) throw new Error('Счёта для Bybit больше нет. Выбери другой в настройках ключа');
  const oldest = D.addDays(app.today, -HISTORY);
  const from = Object.fromEntries(accounts.map(([coin, id]) => { const day = feedFrom(app.state, id, app.today); return [coin, day < oldest ? oldest : day]; }));
  // Новой монете — тот же день, что у соседней: их движения надо сравнивать между собой
  const start = Object.values(from).sort()[0] ?? D.addDays(app.today, -30);
  for (const coin of ask) from[coin] = start;
  const got = await busy(form, 'Bybit отдаёт движения', (signal) => readBybit(app.bybit, from, signal), 'За несколько месяцев это может занять минуту. ');
  if (!got || !form.isConnected) return null;
  if (got.expires !== app.bybit.expires) await app.saveBybit({ ...app.bybit, expires: got.expires });
  const feed = (coin, accountId) => ({ id: uid(), accountId, from: from[coin], today: app.today, ...got.coins[coin] });
  const docs = accounts.flatMap(([coin, id]) => { const doc = feedDoc(app.state, feed(coin, id)); return doc ? [{ coin, doc }] : []; });
  const fresh = ask.filter((c) => got.totals[c] >= 0.01).map((coin) => ({ coin, feed: feed(coin) }));
  const say = [!docs.length && !fresh.length && 'Нового на Bybit нет, остаток сходится', got.blind && 'Движения торгового счёта этому ключу не видны, они попадут в разницу'].filter(Boolean).join('. ');
  if (say) app.toast(say, 6000);
  if (docs.length && !await saveDocs(app, form, docs, got.coins)) return null;
  return { ids: docs.map((d) => d.doc.id), fresh, coins: got.coins };
};

const newName = (state, near, currency) => (near?.name.includes(near.currency) ? near.name.replace(near.currency, currency) : D.bankAccountName(D.get(state, near?.serviceId)?.name ?? near?.name ?? 'Bybit', currency));
/** На бирже есть монета, для которой в приложении нет счёта: завести его, а если деньги уже записаны на соседнем — вынести оттуда. */
export const coinsForm = (app, { fresh, coins }) => {
  const [near] = bybitAccounts(app).map((id) => D.get(app.state, id));
  const rows = fresh.map((x) => ({ ...x, name: newName(app.state, near, x.coin), closing: x.feed.closing }));
  const mixed = near && isMixed(app.state, near, coins[near.currency].closing, rows.reduce((s, r) => s + r.closing, 0), app.today);
  const { form } = sheet({
    title: 'Ещё на Bybit', save: 'Готово',
    body: rows.map((r) => `<p class="note">На Bybit есть ${money(r.closing, r.coin)}, а счёта для них в «Приливе» нет.</p>
      ${chips(`Эти ${esc(r.coin)} уже записаны?`, `c_${r.coin}`, [...(near ? [['split', `Да, на «${near.name}»`]] : []), ['add', near ? 'Нет, добавить' : 'Завести счёт'], ['no', 'Не загружать']], near ? (mixed ? 'split' : '') : 'add')}
      <p class="note" data-say="${esc(r.coin)}" role="status"></p>`).join(''),
    onInput: (v, f) => rows.forEach((r) => {
      f.querySelector(`[data-say=${r.coin}]`).textContent = { split: `Появится счёт «${r.name}», а начальный остаток «${near?.name}» уменьшится. Общая сумма не изменится, обмен между монетами запишется переводом.`, add: `Появится счёт «${r.name}», общая сумма вырастет. Обмен между монетами запишется переводом.`, no: `Вернуть ${r.coin} можно в настройках ключа.` }[v[`c_${r.coin}`]] ?? '';
    }),
    onSave: async (v) => {
      if (rows.some((r) => !v[`c_${r.coin}`])) throw new Error('Ответь, записаны ли уже эти деньги');
      const made = rows.filter((r) => v[`c_${r.coin}`] !== 'no').map((r) => ({ ...r, near: v[`c_${r.coin}`] === 'split' && near, account: { id: uid(), type: 'account', name: r.name, currency: r.coin, locked: false, ...(near?.serviceId && { serviceId: near.serviceId }) } }));
      const add = (state) => made.reduce((s, r) => addCoin(s, r.account, r.near, r.feed).state, state);
      const swaps = (state) => made.reduce((s, r) => putSwaps(s, D.get(s, r.feed.id), app.today), state);
      const after = add(app.state);
      if (made.length && !await saveDocs(app, form, made.map((r) => ({ coin: r.coin, doc: D.get(after, r.feed.id) })), coins, add, swaps)) return false;
      await app.saveBybit({ ...app.bybit, accounts: { ...app.bybit.accounts, ...Object.fromEntries(rows.map((r) => [r.coin, made.find((m) => m.coin === r.coin)?.account.id ?? ''])) } });
      return true;
    },
  });
};
/** Строка о подключении на листе сверок. */
export const bybitBlock = (app) => (app.demo ? '' : `<section><h3>Bybit</h3>${app.bybit
  ? `<button type="button" class="btn ghost" data-bybit="load">Загрузить из Bybit</button><button type="button" class="btn ghost" data-bybit="key">${esc(app.bybit.expires ? `Ключ действует до ${dayYear(app.bybit.expires)}` : 'Настройки ключа')}</button>`
  : '<p class="note">Движения можно забирать напрямую, без выписок.</p><button type="button" class="btn ghost" data-bybit="key">Подключить Bybit</button>'}</section>`);
