// Листы Bybit: ключ и загрузка движений в сверку.
import * as D from './domain.js';
import { COINS, HISTORY, checkKey, readBalances, readBybit } from './bybit.js';
import { feedDoc, feedFrom } from './reconcile.js';
import { esc, dayYear, field } from './format.js';
import { sheet, busy, input, select, uid } from './sheet.js';

const NEW = 'new';
const pages = 'target="_blank" rel="noopener noreferrer"';
const accountsIn = (app, coin) => D.list(app.state, 'account').filter((a) => a.currency === coin);
/** Счета, которые ещё есть: { USDT: id }. */
const linked = (app) => Object.fromEntries(Object.entries(app.bybit?.accounts ?? {}).filter(([coin, id]) => D.get(app.state, id)?.currency === coin));

/** Счёт для монеты рядом с уже выбранным. Остаток — как сейчас на бирже, поэтому прошлые движения в него уже входят. */
const newAccount = (state, currency, opening, accounts) => {
  const near = Object.values(accounts).map((id) => D.get(state, id)).find(Boolean);
  const service = D.get(state, near?.serviceId);
  return { id: uid(), type: 'account', name: D.bankAccountName(service?.name ?? 'Bybit', currency), currency, opening, locked: false, ...(service && { serviceId: service.id }) };
};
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
      ${COINS.map((c) => { const list = accountsIn(app, c); return select(`Счёт ${c}`, `acc_${c}`, [...list.map((a) => [a.id, a.name]), ...(list.length ? [] : [[NEW, 'Создать счёт']]), ['', 'Не загружать']], now[c] ?? (!own && list.length === 1 ? list[0].id : '')); }).join('')}
      ${own?.expires ? `<p class="note">Ключ bybit.${esc(own.site)} действует до ${dayYear(own.expires)}.</p>` : ''}`,
    onSave: async (v) => {
      const [key, secret] = [v.key.trim(), v.secret.trim()];
      if (!!key !== !!secret || (!own && !key)) throw new Error('Вставь и ключ, и секрет');
      if (/[^\w-]/.test(key + secret)) throw new Error('В ключе и секрете только латинские буквы и цифры. Скопируй их ещё раз');
      const accounts = Object.fromEntries(COINS.filter((c) => v[`acc_${c}`]).map((c) => [c, v[`acc_${c}`]]));
      if (!Object.keys(accounts).length) throw new Error('Выбери, на какой счёт загружать');
      const next = key ? { key, secret } : { key: own.key, secret: own.secret };
      const got = await busy(form, 'Bybit проверяет ключ', async (signal) => {
        const known = await checkKey(next, signal);
        return { known, totals: Object.values(accounts).includes(NEW) ? await readBalances({ ...next, ...known }, signal) : {} };
      }, '');
      if (!got || !form.isConnected) return false;
      const add = Object.keys(accounts).filter((c) => accounts[c] === NEW).map((c) => newAccount(app.state, c, got.totals[c], accounts));
      for (const a of add) accounts[a.currency] = a.id;
      if (add.length) app.commit((x) => add.reduce((y, a) => D.put(y, a), x));
      await app.saveBybit({ ...next, ...got.known, accounts });
      app.toast('Bybit подключён');
      return true;
    },
    onDelete: own && (() => { app.saveBybit(null); app.toast('Ключ удалён с этого устройства. На Bybit его тоже удали', 4000); }),
    sure: 'Точно удалить ключ? Сверки останутся',
  });
};

/** Загрузить движения. form — открытый лист, поверх него видно ожидание. Возвращает id сверок или null. */
export const loadBybit = async (app, form) => {
  const accounts = Object.entries(linked(app));
  if (!accounts.length) throw new Error('Счёта для Bybit больше нет. Выбери другой в настройках ключа');
  const oldest = D.addDays(app.today, -HISTORY);
  const from = Object.fromEntries(accounts.map(([coin, id]) => { const day = feedFrom(app.state, id, app.today); return [coin, day < oldest ? oldest : day]; }));
  const got = await busy(form, 'Bybit отдаёт движения', (signal) => readBybit(app.bybit, from, signal), 'За несколько месяцев это может занять минуту. ');
  if (!got || !form.isConnected) return null;
  if (got.expires !== app.bybit.expires) await app.saveBybit({ ...app.bybit, expires: got.expires });
  const more = COINS.filter((c) => !from[c] && got.totals[c] >= 0.01).map((c) => `${field(got.totals[c])} ${c}`);
  const docs = accounts.flatMap(([coin, accountId]) => feedDoc(app.state, { id: uid(), accountId, from: from[coin], today: app.today, ...got.coins[coin] }) ?? []);
  const say = [!docs.length && 'Нового на Bybit нет, остаток сходится', more.length && `На Bybit есть ещё ${more.join(' и ')}. Выбери для них счёт в настройках ключа`, got.blind && 'Движения торгового счёта этому ключу не видны, они попадут в разницу'].filter(Boolean).join('. ');
  if (say) app.toast(say, 6000);
  if (!docs.length) return [];
  const sources = await app.keep(docs.map((d) => { const coin = D.get(app.state, d.accountId).currency; return { name: `Bybit ${coin} ${d.from} – ${d.to}.json`, mime: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(got.coins[coin].raw)) }; }));
  if (!form.isConnected) { app.unkeep(sources); return null; }
  // Незаконченная сверка обновляется целиком: прежний исходник ей больше не нужен
  app.commit((s) => docs.reduce((x, d, i) => D.addFiles(D.put(D.filesOf(x, d.id).reduce((y, f) => D.remove(y, f.id), x), d), d.id, sources[i] ? [sources[i]] : []), s));
  return docs.map((d) => d.id);
};
/** Строка о подключении на листе сверок. */
export const bybitBlock = (app) => (app.demo ? '' : `<section><h3>Bybit</h3>${app.bybit
  ? `<button type="button" class="btn ghost" data-bybit="load">Загрузить из Bybit</button><button type="button" class="btn ghost" data-bybit="key">${esc(app.bybit.expires ? `Ключ действует до ${dayYear(app.bybit.expires)}` : 'Настройки ключа')}</button>`
  : '<p class="note">Движения можно забирать напрямую, без выписок.</p><button type="button" class="btn ghost" data-bybit="key">Подключить Bybit</button>'}</section>`);
