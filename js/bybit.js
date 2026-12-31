// Bybit API владельца: проверка ключа, движения и остаток счёта Funding. Только чтение. Без DOM.
import * as D from './domain.js';

/** У европейских счетов Bybit отдельный сайт со своими ключами. */
export const SITES = { com: 'https://api.bybit.com', eu: 'https://api.bybit.eu' };
const UNKNOWN = 10003; // такого ключа на этом сайте нет
const WINDOW = 10000; // мс: насколько запрос может опоздать
const TIMEOUT = 30000;
const WEEK = 7 * 86400; // с: больше за один запрос биржа не отдаёт
const PAGES = 100; // страниц на неделю: защита от бесконечного чтения
export const HISTORY = 180; // дней: дальше в прошлое не ходим
/** Только монеты, равные доллару: сверка считает расхождение меньше половины цента нулём, для BTC это неверно. */
export const COINS = ['USDT', 'USDC'];

const fail = (message, code) => Object.assign(new Error(message), { code });
const explain = (code, status) => {
  if ([10003, 10004, 33004].includes(code)) return { 10003: 'Bybit не знает такого ключа. Проверь, что скопировал его целиком: ключ подходит только к тому сайту, где создан, bybit.com или bybit.eu', 10004: 'Bybit не принял подпись. Проверь секрет ключа', 33004: 'Срок ключа Bybit истёк. Создай новый и вставь его' }[code];
  if (code === 10002) return 'Часы на устройстве расходятся с часами Bybit. Включи автоматическое время и попробуй ещё раз';
  if (code === 10005) return 'Ключу Bybit не хватает права читать движения. Создай новый с правами на чтение раздела «Assets»';
  if (code === 10010) return 'Ключ Bybit привязан к другому IP-адресу. Создай ключ без привязки';
  if (code === 10006 || code === 10018 || status === 429) return 'Слишком много запросов к Bybit. Попробуй через минуту';
  if (status === 403 || code === 10024 || code === 10009) return 'Bybit не пускает из этой страны или сети. Проверь, не включён ли VPN';
  return status >= 500 ? 'Bybit сейчас не отвечает. Попробуй позже' : `Bybit не принял запрос (${code ?? status})`;
};
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export const sign = async (secret, text) => {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
};

const get = async (site, path, headers, signal) => {
  const control = new AbortController(); const stop = () => control.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, TIMEOUT);
  let res; let body;
  try {
    res = await fetch(`${SITES[site]}${path}`, { headers, cache: 'no-store', credentials: 'omit', referrerPolicy: 'strict-origin', signal: control.signal });
    body = await res.json().catch(() => null);
  } catch { throw fail('Нет связи с Bybit. Проверь интернет и попробуй ещё раз'); } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  if (!res.ok || body?.retCode !== 0) throw fail(explain(body?.retCode, res.status), body?.retCode);
  return body;
};
/** Подключение к бирже: часы устройства могут спешить, поэтому время берётся у неё. Возвращает ask(путь, параметры) и now() в мс. */
const connect = async ({ key, secret, site = 'com' }, signal) => {
  const { time } = await get(site, '/v5/market/time', {}, signal);
  const shift = time - Date.now();
  const now = () => Math.round(Date.now() + shift);
  const ask = async (path, params = {}) => {
    const query = new URLSearchParams(params).toString();
    const stamp = String(now());
    const headers = { 'X-BAPI-API-KEY': key, 'X-BAPI-TIMESTAMP': stamp, 'X-BAPI-RECV-WINDOW': String(WINDOW), 'X-BAPI-SIGN': await sign(secret, `${stamp}${key}${WINDOW}${query}`) };
    return (await get(site, `${path}${query ? `?${query}` : ''}`, headers, signal)).result ?? {};
  };
  return { ask, now };
};
/** Ключ, которым можно торговать или выводить, не берём: на телефоне ему не место. expires — последний день, '' — бессрочный. */
const inspect = async (ask) => {
  const info = await ask('/v5/user/query-api');
  if (info.readOnly !== 1) throw fail('Этим ключом можно не только читать. Удали его на Bybit и создай новый с доступом «Read-Only»');
  const date = String(info.expiredAt ?? '').slice(0, 10);
  return { expires: date > '2000' ? date : '' };
};
/** Проверяет ключ и находит его сайт. Секрет никуда не уходит, им только подписан запрос. */
export const checkKey = async ({ key, secret }, signal) => {
  let last;
  for (const site of Object.keys(SITES)) {
    try { return { ...await inspect((await connect({ key, secret, site }, signal)).ask), site }; } catch (e) { if (e.code !== UNKNOWN) throw e; last = e; }
  }
  throw last;
};

const seconds = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getTime() / 1000; };
/** Все движения с дня from до этой минуты, от старых к новым, каждое один раз. */
const history = async (ask, from, now) => {
  const seen = new Map();
  for (let start = seconds(from); start <= now; start += WEEK) {
    let cursor = '';
    for (let page = 0; ; page++) {
      if (page === PAGES) throw fail('За неделю слишком много движений, приложение их не осилит');
      const got = await ask('/v5/asset/fundinghistory', { createTimeFrom: start, createTimeTo: Math.min(start + WEEK - 1, now), limit: 100, ...(cursor && { cursor }) });
      const list = Array.isArray(got.list) ? got.list : [];
      for (const { memberId, ...r } of list) if (COINS.includes(r.currency)) seen.set(r.currcCursor || JSON.stringify(r), r);
      if (!list.length || !got.nextPageCursor || got.nextPageCursor === cursor) break;
      cursor = got.nextPageCursor;
    }
  }
  // Биржа отдаёт новые первыми: в пределах секунды порядок обратный
  return [...seen.values()].reverse().map((r, i) => [r, i]).sort(([a, i], [b, j]) => a.createTime - b.createTime || i - j).map(([r]) => r);
};
const round = (v) => Math.round(v * 1e8) / 1e8 + 0; // + 0 убирает минус у нуля, NaN остаётся NaN
/** Движение биржи → строка выписки. null — прочитать нельзя. */
export const lineOf = (r) => {
  const amount = round(Math.abs(Number(r.txnAmt)) * ({ I: 1, O: -1 }[r.ioDirection] ?? NaN));
  const when = new Date(Number(r.createTime) * 1000);
  if (!Number.isFinite(amount) || Number.isNaN(when.getTime())) return null;
  const text = [...new Set([r.showBusiTypeEn, r.descriptionEn].filter(Boolean))].join(': ').replace(/\s+/g, ' ').slice(0, 120);
  return { date: D.localToday(when), amount, text };
};
/**
 * Движения и остатки. from — { USDT: день, … }, с какого дня нужна каждая монета.
 * Возвращает { expires, coins: { USDT: { lines, closing, raw } } }: raw — ответ биржи без номера владельца, он хранится как исходник.
 */
export const readFunding = async (own, from, signal) => {
  const { ask, now } = await connect(own, signal);
  const { expires } = await inspect(ask);
  const names = Object.keys(from);
  const all = await history(ask, Object.values(from).sort()[0], Math.floor(now() / 1000));
  const { balance } = await ask('/v5/asset/transfer/query-account-coins-balance', { accountType: 'FUND', coin: names.join(',') });
  const coins = {};
  for (const coin of names) {
    const raw = all.filter((r) => r.currency === coin);
    const lines = raw.map(lineOf);
    if (lines.includes(null)) throw fail('Bybit прислал движение, которое приложение не понимает. Ничего не загружено');
    const closing = Number(balance?.find((b) => b.coin === coin)?.walletBalance ?? NaN);
    if (!Number.isFinite(closing)) throw fail(`Bybit не прислал остаток ${coin}. Попробуй ещё раз`);
    coins[coin] = { lines: lines.filter((l) => l.amount && l.date >= from[coin]), closing: round(closing), raw };
  }
  return { expires, coins };
};
