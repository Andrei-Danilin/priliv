// Bybit API владельца: проверка ключа, движения счёта Funding и остаток по всем счетам. Только чтение. Без DOM.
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
  if (code === 10005) return 'Ключу Bybit не хватает права читать движения. Создай новый с правами на чтение разделов «Assets» и «Earn»';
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

const list = (v) => (Array.isArray(v) ? v : []);
const DENIED = 10005; // у ключа нет права на раздел
const seconds = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getTime() / 1000; };
/** Строки за всё время с дня from до этой минуты: по неделе за запрос и по страницам, каждая один раз. query(с, по) — параметры, now — в секундах. */
const pagesOf = async (ask, path, query, id, from, now) => {
  const seen = new Map();
  for (let start = seconds(from); start <= now; start += WEEK) {
    let cursor = '';
    for (let page = 0; ; page++) {
      if (page === PAGES) throw fail('За неделю слишком много движений, приложение их не осилит');
      const got = await ask(path, { ...query(start, Math.min(start + WEEK - 1, now)), ...(cursor && { cursor }) });
      const rows = list(got.list);
      for (const { memberId, ...r } of rows) if (COINS.includes(r.currency)) seen.set(r[id] || JSON.stringify(r), r);
      if (!rows.length || !got.nextPageCursor || got.nextPageCursor === cursor) break;
      cursor = got.nextPageCursor;
    }
  }
  return [...seen.values()].reverse(); // биржа отдаёт новые первыми
};
/** Движения Funding от старых к новым. */
const history = async (ask, from, now) => (await pagesOf(ask, '/v5/asset/fundinghistory', (a, b) => ({ createTimeFrom: a, createTimeTo: b, limit: 100 }), 'currcCursor', from, now)).sort((a, b) => a.createTime - b.createTime);
/** Журнал торгового счёта от старых к новым. null — ключу он не виден: такие движения останутся в разнице. */
const tradeLog = async (ask, from, now) => {
  try { return (await pagesOf(ask, '/v5/account/transaction-log', (a, b) => ({ accountType: 'UNIFIED', startTime: a * 1000, endTime: b * 1000, limit: 50 }), 'id', from, now)).sort((a, b) => a.transactionTime - b.transactionTime); } catch (e) { if (e.code !== DENIED) throw e; return null; }
};
const round = (v) => Math.round(v * 1e8) / 1e8 + 0; // + 0 убирает минус у нуля, NaN остаётся NaN
/** Движение биржи → строка выписки. null — прочитать нельзя. */
export const lineOf = (r) => {
  const amount = round(Math.abs(Number(r.txnAmt)) * ({ I: 1, O: -1 }[r.ioDirection] ?? NaN));
  const when = new Date(Number(r.createTime) * 1000);
  if (!Number.isFinite(amount) || Number.isNaN(when.getTime())) return null;
  return { date: D.localToday(when), amount, text: rowText(r).slice(0, 120) };
};
const rowText = (r) => [...new Set([r.showBusiTypeEn, r.descriptionEn].filter(Boolean))].join(': ').replace(/\s+/g, ' ');
/** Перекладывание между своими счетами на бирже: в остатке учтены все три, поэтому это не приход и не расход. */
export const isInner = (r) => {
  const text = rowText(r);
  return (/\bearn\b/i.test(text) && !/interest|yield|bonus|reward|distribution/i.test(text)) || (/transfer/i.test(text) && /unified|trading|derivatives|spot/i.test(text));
};

const must = (v) => { if (!Array.isArray(v)) throw fail('Bybit не прислал остаток. Попробуй ещё раз'); return v; };
/** Сколько каждой монеты: { USDT: 5 }. Строка без числа — ошибка: счесть её нулём значит показать неверный остаток. */
const sums = (rows, field) => {
  const out = Object.fromEntries(COINS.map((c) => [c, 0]));
  for (const r of rows.filter((x) => COINS.includes(x.coin))) {
    const v = r[field] === '' || r[field] === undefined ? NaN : Number(r[field]);
    if (!Number.isFinite(v)) throw fail(`Bybit не прислал остаток ${r.coin}. Попробуй ещё раз`);
    out[r.coin] = round(out[r.coin] + v);
  }
  return out;
};
/**
 * Остаток по местам: { funding: { USDT, USDC }, earn, trade }. Earn читается напрямую, а если у ключа нет такого права — из общей сводки.
 * Сводка может отставать, поэтому after — время последнего перекладывания: более старой не верим.
 */
const balances = async (ask, after = 0) => {
  const at = async (accountType) => sums(must((await ask('/v5/asset/transfer/query-account-coins-balance', { accountType, coin: COINS.join(',') })).balance), 'walletBalance');
  const [funding, trade] = [await at('FUND'), await at('UNIFIED')];
  const earn = async () => {
    const rows = [];
    for (const category of ['FlexibleSaving', 'OnChain']) rows.push(...must((await ask('/v5/earn/position', { category })).list));
    return sums(rows, 'amount');
  };
  const summary = async () => {
    const part = must((await ask('/v5/asset/asset-overview')).list).find((x) => x.accountType === 'Earn');
    if (part && Number(part.snapshotTime) < after) throw fail('Bybit ещё не обновил остаток в Earn. Попробуй через несколько минут');
    return sums([...list(part?.coinDetail), ...list(part?.categories).flatMap((c) => list(c.coinDetail))], 'equity');
  };
  return { funding, trade, earn: await earn().catch((e) => { if (e.code !== DENIED) throw e; return summary(); }) };
};
export const readBalances = async (own, signal) => totals(await balances((await connect(own, signal)).ask));
const totals = (places) => Object.fromEntries(COINS.map((c) => [c, round(Object.values(places).reduce((s, p) => s + p[c], 0))]));

/** Одну продажу P2P биржа списывает частями: остаток Funding, потом Earn. Складываем их обратно. */
const whole = (moves) => moves.reduce((out, r) => {
  const same = out.findLast((x) => /p2p/i.test(rowText(r)) && rowText(x) === rowText(r) && x.ioDirection === r.ioDirection && Math.abs(r.createTime - x.createTime) <= 5);
  if (!same) return [...out, r];
  return out.map((x) => (x === same ? { ...x, txnAmt: String(round(Number(x.txnAmt) + Number(r.txnAmt))) } : x));
}, []);
/** Обмен монет на торговом счёте: по этому описанию сверка находит вторую половину. */
export const SWAP = 'Обмен на торговом счёте';
const SAVING = /^(FLEXIBLE_STAKING|FIXED_STAKING|FIXED_SAVING|ONCHAINEARN)_/;
/**
 * Журнал торгового счёта → строки одной монеты. Earn и переводы с Funding уже учтены и пропускаются.
 * Перевод, которого в Funding нет, пришёл снаружи: например, пополнение сразу на торговый счёт. Исполнения одной заявки складываются.
 */
export const tradeLines = (log, moves) => {
  const inner = moves.filter(isInner).map((r) => ({ at: r.createTime * 1000, amount: -lineOf(r).amount }));
  const orders = new Map();
  for (const r of log) {
    const amount = r.change === '' || r.change === undefined ? NaN : Number(r.change); const at = Number(r.transactionTime);
    if (!Number.isFinite(amount) || !Number.isFinite(at) || !at) return null;
    if (SAVING.test(r.type)) continue;
    if (/^TRANSFER_/.test(r.type)) {
      const i = inner.findIndex((x) => Math.abs(x.amount - amount) < 1e-6 && Math.abs(x.at - at) <= 120000);
      if (i >= 0) { inner.splice(i, 1); continue; }
    }
    const swap = /^(TRADE|CURRENCY_BUY|CURRENCY_SELL)$/.test(r.type);
    const key = swap && r.orderId ? r.orderId : r.id || orders.size;
    const old = orders.get(key);
    orders.set(key, { date: old?.date ?? D.localToday(new Date(at)), amount: round((old?.amount ?? 0) + amount), text: swap ? SWAP : `Торговый счёт: ${String(r.type).toLowerCase().replaceAll('_', ' ')}` });
  }
  return [...orders.values()];
};

/**
 * Движения и остатки. from — { USDT: день, … }, с какого дня нужна каждая монета.
 * Возвращает { expires, blind, totals, coins: { USDT: { lines, closing, places, raw } } }: raw — ответ биржи без номера владельца, он хранится как исходник.
 * blind — движения торгового счёта ключу не видны.
 */
export const readBybit = async (own, from, signal) => {
  const { ask, now } = await connect(own, signal);
  const { expires } = await inspect(ask);
  const [first, last] = [Object.values(from).sort()[0], Math.floor(now() / 1000)];
  const all = await history(ask, first, last);
  const log = await tradeLog(ask, first, last);
  const places = await balances(ask, Math.max(0, ...all.filter(isInner).map((r) => Number(r.createTime) * 1000)));
  const total = totals(places);
  const coins = {};
  for (const coin of Object.keys(from)) {
    const moves = all.filter((r) => r.currency === coin);
    const trades = (log ?? []).filter((r) => r.currency === coin);
    const lines = moves.every(lineOf) ? [...whole(moves).filter((r) => !isInner(r)).map(lineOf), ...(tradeLines(trades, moves) ?? [null])] : [null];
    if (lines.includes(null)) throw fail('Bybit прислал движение, которое приложение не понимает. Ничего не загружено');
    const own = Object.fromEntries(Object.entries(places).map(([k, p]) => [k, p[coin]]));
    coins[coin] = { lines: lines.filter((l) => l.amount && l.date >= from[coin]).sort((a, b) => a.date.localeCompare(b.date)), closing: total[coin], places: own, raw: { places: own, moves, trades } };
  }
  return { expires, blind: !log, totals: total, coins };
};
