// Расчётное ядро: чистые функции без DOM и сети.
// Даты везде — строки 'YYYY-MM-DD', курсы — единиц валюты за 1 USD.

// Начальные списки. Свои хранятся в записи settings.
export const DEFAULT_CURRENCIES = ['USD', 'ARS', 'EUR', 'RUB', 'USDT'];
export const DEFAULT_CATEGORIES = ['Еда', 'Аренда', 'Школа', 'Кружки', 'Подписки', 'Транспорт', 'Здоровье', 'Дом', 'Досуг', 'Другое'];
export const DEFAULT_ROUTES = ['SWIFT', 'USDT', 'P2P', 'Обмен', 'Свой счёт'];

// ---------- даты ----------
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const parts = (s) => s.split('-').map(Number);
const ms = (s) => { const [y, m, d] = parts(s); return Date.UTC(y, m - 1, d); };
const fromMs = (t) => new Date(t).toISOString().slice(0, 10);

export const localToday = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const addDays = (s, n) => fromMs(ms(s) + n * DAY);
export const diffDays = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthOf = (s) => s.slice(0, 7);

/** Прибавляет месяцы, сохраняя исходное число: 31 янв + 1 = 28 фев, + 2 = 31 мар. */
export const addMonths = (s, n) => {
  const [y, m, d] = parts(s);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysInMonth(ny, nm)))}`;
};
export const endOfMonth = (s) => { const [y, m] = parts(s); return `${y}-${pad(m)}-${pad(daysInMonth(y, m))}`; };
/** Понедельник той же недели. */
export const weekOf = (s) => addDays(s, -((new Date(ms(s)).getUTCDay() + 6) % 7));
const maxDate = (a, b) => (a > b ? a : b);

// ---------- состояние ----------
// { v: 1, items: { [id]: { id, type, updatedAt, deleted?, ... } } }
// Одинаковая структура записей делает слияние устройств тривиальным.
export const emptyState = () => ({ v: 1, items: {} });
export const list = (state, type) => Object.values(state.items).filter((i) => i.type === type && !i.deleted);
export const get = (state, id) => { const i = state.items[id]; return i && !i.deleted ? i : null; };

export const put = (state, item, now = Date.now()) => {
  const prev = state.items[item.id];
  const updatedAt = Math.max(now, prev ? prev.updatedAt + 1 : 0);
  return { ...state, items: { ...state.items, [item.id]: { ...item, updatedAt } } };
};
/** Поле, которым документы, условия и записи базы знаний ссылаются на запись плана или операцию. */
const LINK = { rule: 'ruleId', tx: 'txId' };
export const remove = (state, id, now = Date.now()) => {
  const prev = state.items[id];
  if (!prev) return state;
  // Исходники уходят вместе с документом, условия и документы — вместе с записью плана или операцией
  const link = LINK[prev.type];
  const own = prev.type === 'doc' ? filesOf(state, id) : link ? papersOf(state, id) : [];
  const rest = own.reduce((s, i) => remove(s, i.id, now), link ? unlink(state, link, id, now) : state);
  const next = put(rest, { id, type: prev.type, deleted: true }, now);
  return prev.type === 'rule' && (prev.groupId || prev.people) ? keepOwn(state, next, now) : next;
};
/** Группа и люди, которые операция получала от удалённой записи плана, остаются у неё самой: иначе прошлые месяцы обнулились бы. */
const keepOwn = (before, after, now) => {
  const [was, is] = [grouper(before), grouper(after)];
  return list(after, 'tx').reduce((s, t) => {
    const own = { ...(was(t) && !is(t) && { groupId: was(t) }), ...(!t.people && peopleOf(before, t) && { people: peopleOf(before, t) }) };
    return Object.keys(own).length ? put(s, { ...t, ...own }, now) : s;
  }, after);
};
/** Исходники документа: описания, само содержимое лежит отдельно. */
export const filesOf = (state, docId) => list(state, 'file').filter((f) => f.docId === docId);
/** Файл пора убрать: удалён сам или его документ (другое устройство могло приложить файл, не зная об удалении). */
export const fileGone = (state, f) => !!f && !!(f.deleted || state.items[f.docId]?.deleted);
/** Прикладывает файлы к документу. Тот же файл второй раз не добавляется. */
export const addFiles = (state, docId, files, now = Date.now()) => files.reduce((s, f) => (filesOf(s, docId).some((x) => x.hash === f.hash) ? s : put(s, { ...f, docId }, now)), state);

/** Документы и условия счёта, записи плана или операции. Удаляются вместе с ними. */
export const papersOf = (state, id) => ['doc', 'term'].flatMap((t) => list(state, t)).filter((i) => i.accountId === id || i.ruleId === id || i.txId === id);
/** Важное в действующих условиях: чем они могут удивить. */
export const warnings = (terms, today) => terms.filter((t) => t.type === 'term' && t.warn && !(t.to < today));
/** Записи базы знаний остаются без ссылки на удалённое: сам текст ещё может пригодиться. */
const unlink = (state, field, id, now) => list(state, 'note').filter((n) => n[field] === id).reduce((s, { [field]: _, ...n }) => put(s, n, now), state);
export const removeAccount = (state, id, now = Date.now()) => [...papersOf(state, id), ...list(state, 'reserve').filter((r) => r.accountId === id)].reduce((s, i) => remove(s, i.id, now), unlink(remove(state, id, now), 'accountId', id, now));

const sumOn = (state, accountId, txs, today) => txs.filter((t) => t.date <= today).reduce((s, t) => s + effects(state, t).filter(([id]) => id === accountId).reduce((x, [, d]) => x + d, 0), 0);
const shift = (state, id, by, now) => { const a = get(state, id); return a && by ? put(state, { ...a, opening: (a.opening || 0) + by }, now) : state; };
export const statementTxs = (state, docId) => list(state, 'tx').filter((t) => t.docId === docId);
/** Отмена загрузки прежних версий: удаляет выписку и её операции. doc.keep — начальный остаток тогда сдвигали на их сумму, он возвращается. */
export const removeStatement = (state, docId, today, now = Date.now()) => {
  const doc = get(state, docId);
  const txs = statementTxs(state, docId);
  const next = [doc, ...txs].reduce((s, i) => remove(s, i.id, now), state);
  return doc.keep ? shift(next, doc.accountId, sumOn(state, doc.accountId, txs, today), now) : next;
};

/** Тарифы, лимиты и документы описывают сам сервис и удаляются с ним, счета остаются без сервиса. */
export const ofService = (state, id) => ['route', 'law', 'doc', 'term'].flatMap((t) => list(state, t)).filter((i) => [i.serviceId, i.fromServiceId, i.toServiceId].includes(id));
export const removeService = (state, id, now = Date.now()) => {
  const next = [{ id }, ...ofService(state, id)].reduce((s, i) => remove(s, i.id, now), unlink(state, 'serviceId', id, now));
  return list(next, 'account').filter((a) => a.serviceId === id).reduce((s, { serviceId, ...a }) => put(s, a, now), next);
};

// ---------- банк с несколькими валютами ----------
// Валюта = отдельный счёт. Банк — это сервис, на который такие счета ссылаются.
/** Строка счетов, которую владелец двигает целиком: организация или счёт без неё. */
export const orgId = ({ service, accounts }) => service?.id ?? accounts[0].id;
/** Счета по банкам: [{ service, accounts }], в порядке владельца. Счёт без сервиса — сам по себе, service: null. */
export const accountGroups = (state) => {
  const out = []; const by = {};
  for (const a of list(state, 'account')) {
    const service = get(state, a.serviceId);
    if (service && by[service.id]) by[service.id].accounts.push(a);
    else { const g = { service, accounts: [a] }; out.push(g); if (service) by[service.id] = g; }
  }
  return inOrder(state, 'accounts', out.map((g) => ({ ...g, accounts: inOrder(state, 'accounts', g.accounts) })), orgId);
};
/** Валюта, остаток которой стоит в строке организации главным. Пусто — общая сумма: валюту не выбрали или счёта в ней больше нет. */
export const mainCurrency = ({ service, accounts }) => (accounts.some((a) => a.currency === service?.mainCurrency) ? service.mainCurrency : '');
/** Наличные — счёт, который лежит в сервисе вида cash. Каждое место хранения («Дома», «С собой») — отдельный сервис. */
export const isCash = (state, acc) => get(state, acc?.serviceId)?.kind === 'cash';
/** Куда можно переложить наличные без обмена: та же валюта в другом месте. */
export const cashTargets = (state, acc) => (isCash(state, acc) ? list(state, 'account').filter((a) => a.id !== acc.id && a.currency === acc.currency && isCash(state, a)) : []);
export const bankAccountName = (name, currency) => `${name} ${currency}`;
/**
 * Записывает банк, присоединяет уже внесённые счета (join) и добавляет новые (add: { id, currency, opening, locked }).
 * Сам банк переписывается, только если изменились название или основная валюта.
 * Название счёта вида «Банк» или «Банк USD» следует за названием банка, своё название остаётся.
 */
export const saveBank = (state, { service, name = service.name, join = [], add = [] }, now = Date.now()) => {
  const old = get(state, service.id);
  let next = old && old.name === service.name && old.mainCurrency === service.mainCurrency ? state : put(state, service, now);
  const mine = () => list(next, 'account').filter((a) => a.serviceId === service.id);
  const taken = (n) => mine().some((a) => a.name === n);
  for (const a of [...mine(), ...join.map((id) => get(state, id)).filter(Boolean)]) {
    const auto = [service.name, old?.name].some((n) => n && (a.name === n || a.name === bankAccountName(n, a.currency)));
    const want = bankAccountName(service.name, a.currency);
    const to = auto && !taken(want) ? want : a.name;
    if (to !== a.name || a.serviceId !== service.id) next = put(next, { ...a, name: to, serviceId: service.id }, now);
  }
  for (const { id, currency, opening, locked } of add) {
    const to = bankAccountName(name, currency);
    if (taken(to)) throw new Error(`Счёт «${to}» уже есть. Второй счёт в той же валюте добавь отдельно, под другим названием`);
    next = put(next, { id, type: 'account', name: to, currency, opening, locked: !!locked, serviceId: service.id }, now);
  }
  return next;
};

/** Декларация уходит вместе с отметками о подаче, доходы остаются. */
export const removeLaw = (state, id, now = Date.now()) => {
  const next = [{ id }, ...list(state, 'filing').filter((f) => f.lawId === id)].reduce((s, i) => remove(s, i.id, now), state);
  return list(next, 'tx').filter((t) => t.declarationIds?.includes(id)).reduce((s, { declarationIds, ...t }) => {
    const rest = declarationIds.filter((x) => x !== id);
    return put(s, rest.length ? { ...t, declarationIds: rest } : t, now);
  }, next);
};

/** Побеждает более поздняя правка записи; при равенстве — удаление. */
export const merge = (a, b) => {
  const items = { ...a.items };
  for (const [id, r] of Object.entries(b.items)) {
    const l = items[id];
    if (!l || r.updatedAt > l.updatedAt || (r.updatedAt === l.updatedAt && r.deleted && !l.deleted)) items[id] = r;
  }
  return { v: 1, items };
};
export const sameState = (a, b) => {
  const ka = Object.keys(a.items);
  return ka.length === Object.keys(b.items).length
    && ka.every((k) => b.items[k] && b.items[k].updatedAt === a.items[k].updatedAt && !!b.items[k].deleted === !!a.items[k].deleted);
};

// ---------- порядок списков ----------
// order-<список> хранит, в каком порядке владелец расставил записи. Сами записи не меняются: перестановка не спорит с правкой суммы на другом устройстве.
const orderId = (key) => `order-${key}`;
/** Строки в порядке владельца. Чего он не расставлял, идёт следом в прежнем порядке. */
export const inOrder = (state, key, items, idOf = (x) => x.id) => {
  const at = new Map((get(state, orderId(key))?.ids ?? []).map((id, i) => [id, i]));
  const place = (x) => at.get(idOf(x)) ?? at.size;
  return at.size ? [...items].sort((a, b) => place(a) - place(b)) : items;
};
const GROUPED = ['income', 'expense']; // списки, где есть группы. Расставлены они везде одинаково
/** Группы в порядке владельца там, где доходы и расходы вместе. */
export const inGroupOrder = (state, items, idOf) => GROUPED.reduce((xs, key) => inOrder(state, key, xs, idOf), items);
/**
 * Запоминает порядок соседних строк ids. Строки меняются местами между собой, остальные стоят где стояли: в периоде видны не все группы.
 * key — список или 'groups', когда переставлены только группы. Перестановка групп действует и в доходах, и в расходах.
 */
export const saveOrder = (state, key, ids, now = Date.now()) => {
  const groups = inGroupOrder(state, list(state, 'group').sort((a, b) => a.name.localeCompare(b.name))).map((g) => g.id);
  const write = (s, k, moved) => {
    const old = (get(s, orderId(k))?.ids ?? []).filter((id) => !s.items[id]?.deleted);
    const all = [...new Set([...old, ...(GROUPED.includes(k) ? groups : []), ...moved])];
    const next = moved.values();
    return put(s, { id: orderId(k), type: 'order', ids: all.map((id) => (moved.includes(id) ? next.next().value : id)) }, now);
  };
  const own = key === 'groups' ? state : write(state, key, ids);
  const moved = ids.filter((id) => groups.includes(id));
  return moved.length > 1 ? GROUPED.filter((k) => k !== key).reduce((s, k) => write(s, k, moved), own) : own;
};

// ---------- списки пользователя ----------
/** Валюты для выбора. Валюта, которая уже используется, остаётся в списке, даже если её убрали в настройках. */
export const currencies = (state) => {
  const st = get(state, 'settings');
  return [...new Set([...(st?.currencies ?? DEFAULT_CURRENCIES), ...(st?.base ? [st.base] : []), ...list(state, 'account').map((a) => a.currency), ...list(state, 'rule').map((r) => r.currency), ...list(state, 'goal').map((g) => g.currency)])];
};
export const categories = (state) => get(state, 'settings')?.categories ?? DEFAULT_CATEGORIES;
/** Новая категория в конец списка владельца. Такая же, но другими буквами, второй раз не заводится. */
export const addCategory = (state, name, now = Date.now()) => {
  const all = categories(state);
  return all.some((c) => c.toLowerCase() === name.toLowerCase()) ? state : put(state, { ...get(state, 'settings'), id: 'settings', type: 'settings', categories: [...all, name] }, now);
};
export const routes = (state) => get(state, 'settings')?.routes ?? DEFAULT_ROUTES;
/** Приравнены к доллару, пока не задан свой курс. */
const PEGGED = ['USDT', 'USDC'];
/** Валюты, для которых нужен курс к доллару. */
export const ratedCurrencies = (state) => {
  const own = get(state, 'rates')?.values ?? {};
  return currencies(state).filter((c) => c !== 'USD' && (!PEGGED.includes(c) || own[c]));
};

// ---------- валюты ----------
export const ratesOf = (state) => {
  const r = get(state, 'rates');
  const out = { USD: 1, ...Object.fromEntries(PEGGED.map((c) => [c, 1])) };
  for (const [c, x] of Object.entries(r?.values ?? {})) if (x?.v > 0) out[c] = x.v;
  out.USD = 1;
  return out;
};
/**
 * Автообновление курсов. Метка чуть новее записи, на которой основано, а не «сейчас»:
 * иначе устройство, ещё не видевшее ручной курс с другого, победило бы его при слиянии.
 * Случайная добавка разводит метки двух устройств, обновившихся от одной записи.
 */
export const refreshRates = (state, got, today) => {
  const cur = get(state, 'rates') ?? { id: 'rates', type: 'rates', arsSource: 'cripto', values: {} };
  const values = { ...cur.values };
  for (const [c, v] of Object.entries(got)) if (!values[c]?.manual) values[c] = { v };
  return put(state, { ...cur, values, date: today }, (cur.updatedAt ?? 0) + 1 + Math.floor(Math.random() * 1000));
};
/** null, если курса нет: лучше показать «нет курса», чем неверную сумму. */
export const convert = (amount, from, to, rates) => {
  if (from === to) return amount;
  if (!rates[from] || !rates[to]) return null;
  return (amount / rates[from]) * rates[to];
};
/** Доля, потерянная на переводе относительно рыночного курса, в процентах. fee — отдельная комиссия в валюте отправки, null — её курс неизвестен. */
export const transferLoss = (sent, fromCur, received, toCur, rates, fee = 0) => {
  const fair = fee === null ? null : convert(sent + fee, fromCur, toCur, rates);
  return fair ? (1 - received / fair) * 100 : null;
};

// ---------- остатки ----------
/** Списание отдельной комиссии: [счёт, сумма]. null — счёт неизвестен, комиссия входит только в цену перевода. */
export const feeDebit = (state, tx) => {
  if (tx.kind !== 'transfer' || !(tx.fee > 0)) return null;
  const own = state.items[tx.accountId]?.currency;
  const cur = tx.feeCurrency ?? own;
  const id = tx.feeAccountId ?? (cur === own ? tx.accountId : null);
  return id && state.items[id]?.currency === cur ? [id, -tx.fee] : null;
};
const effects = (state, tx) => {
  if (tx.kind === 'income') return [[tx.accountId, tx.amount]];
  if (tx.kind === 'expense') return [[tx.accountId, -tx.amount]];
  const fee = feeDebit(state, tx);
  return [[tx.accountId, -tx.amount], [tx.toAccountId, tx.toAmount], ...(fee ? [fee] : [])];
};
/** Входит ли счёт в «доступно». */
export const isFree = (acc) => !acc.locked && acc.access !== 'blocked';
export const balances = (state, onDate) => {
  const out = Object.fromEntries(list(state, 'account').map((a) => [a.id, a.opening || 0]));
  for (const tx of list(state, 'tx')) {
    if (onDate && tx.date > onDate) continue;
    for (const [id, d] of effects(state, tx)) if (id in out) out[id] += d;
  }
  return out;
};

// ---------- выравнивание ----------
// Остаток счёта поправили руками: разница становится обычным расходом или доходом с отметкой adjust.
/** Категория такого расхода. Бюджет на неё не заводят, поэтому траты без записи не уменьшают бюджеты, пока владелец не выберет настоящую категорию. */
export const ADJUST = 'Выравнивание';
/** Настоящий доход. Выравнивание в плюс им не считается: откуда деньги, неизвестно. */
export const isIncome = (t) => t.kind === 'income' && !t.adjust;
const signed = (t) => (t.kind === 'income' ? t.amount : -t.amount);
/** Владелец ещё не дописал, что это было: такую запись можно поправить вслед за остатком. */
const isBare = (state, t) => t.adjust && !t.note && (t.kind === 'income' || t.category === ADJUST) && !papersOf(state, t.id).length;
/**
 * Сдвигает остаток счёта на by. opening — ошибка в начальном остатке, операции не будет.
 * Иначе за день одно выравнивание на счёт: вторая правка меняет первое, а вернули прежний остаток — оно исчезает.
 * id вычисляется: два устройства, поправившие один остаток без связи, не вычтут разницу дважды.
 */
export const moveBalance = (state, accountId, by, { today, opening = false }, now = Date.now()) => {
  if (!by || !get(state, accountId)) return state;
  if (opening) return shift(state, accountId, by, now);
  const base = `adjust-${accountId}-${today}`;
  let id = base; let prev = get(state, id);
  for (let n = 2; prev && !(prev.accountId === accountId && prev.date === today && isBare(state, prev)); n++) { id = `${base}-${n}`; prev = get(state, id); }
  const sum = round8((prev ? signed(prev) : 0) + by);
  if (!sum) return prev ? remove(state, id, now) : state;
  return put(state, { id, type: 'tx', kind: sum > 0 ? 'income' : 'expense', date: today, accountId, amount: Math.abs(sum), adjust: true, ...(sum < 0 && { category: ADJUST }) }, now);
};
/** Сколько за месяц прошло без записи, по валютам: [{ currency, spent, got }]. */
export const adjusted = (state, month) => {
  const out = {};
  for (const t of list(state, 'tx')) {
    const currency = state.items[t.accountId]?.currency;
    if (!t.adjust || monthOf(t.date) !== month || !currency) continue;
    const x = out[currency] ??= { currency, spent: 0, got: 0 };
    x[t.kind === 'income' ? 'got' : 'spent'] += t.amount;
  }
  return Object.values(out).sort((a, b) => a.currency.localeCompare(b.currency));
};

// ---------- цели и отложенное ----------
// goal — на что копим, reserve — сколько на это отложено на одном счёте, в валюте счёта.
// Сами деньги никуда не переходят: остаток счёта прежний, но общая сумма, «доступно» и прогноз считаются без отложенного.
const reserves = (state) => list(state, 'reserve').filter((r) => get(state, r.goalId) && get(state, r.accountId));
/** Сколько отложено на каждом счёте: { [id счёта]: сумма }. except — без этой цели. */
export const reservedOn = (state, except) => {
  const out = {};
  for (const r of reserves(state)) if (r.goalId !== except) out[r.accountId] = (out[r.accountId] ?? 0) + r.amount;
  return out;
};
/**
 * Цели по сроку, без срока — в конце. parts — где лежат деньги: [{ account, amount }]. saved — в валюте цели.
 * left — сколько осталось, monthly — по сколько в месяц до срока; null — сумма, срок или курс неизвестны.
 */
export const goals = (state, today) => {
  const rates = ratesOf(state);
  return list(state, 'goal').map((goal) => {
    const by = {};
    for (const r of reserves(state)) if (r.goalId === goal.id) by[r.accountId] = (by[r.accountId] ?? 0) + r.amount;
    const parts = Object.entries(by).map(([id, amount]) => ({ account: get(state, id), amount }));
    const missing = new Set();
    let saved = 0;
    for (const { account, amount } of parts) {
      const v = convert(amount, account.currency, goal.currency, rates);
      if (v === null) missing.add(rates[account.currency] ? goal.currency : account.currency); else saved += v;
    }
    const left = goal.amount && !missing.size ? Math.max(0, goal.amount - saved) : null;
    let n = 1;
    while (goal.date && n < 1200 && addMonths(today, n + 1) <= goal.date) n++;
    return { goal, parts, saved, missing: [...missing], left, monthly: left && goal.date > today ? left / n : null };
  }).sort((a, b) => (a.goal.date ?? '9').localeCompare(b.goal.date ?? '9') || a.goal.name.localeCompare(b.goal.name));
};
/** Записывает цель и сколько на неё отложено: sums { [id счёта]: сумма }, 0 — больше не отложено. Счета, которых в sums нет, не меняются. */
export const saveGoal = (state, goal, sums = {}, now = Date.now()) => Object.entries(sums).reduce((s, [accountId, amount]) => {
  // id вычисляется: два устройства не заведут две записи на один счёт
  const id = `reserve-${goal.id}-${accountId}`;
  const next = list(s, 'reserve').filter((r) => r.goalId === goal.id && r.accountId === accountId && !(r.id === id && amount > 0)).reduce((x, r) => remove(x, r.id, now), s);
  return amount > 0 ? put(next, { ...get(next, id), id, type: 'reserve', goalId: goal.id, accountId, amount }, now) : next;
}, put(state, goal, now));
/** Цель уходит вместе с отметками об отложенном, деньги снова доступны. */
export const removeGoal = (state, id, now = Date.now()) => list(state, 'reserve').filter((r) => r.goalId === id).reduce((s, r) => remove(s, r.id, now), remove(state, id, now));

// ---------- группы: составные расходы и доходы ----------
// group — контейнер без своей суммы: «Ребёнок» → «Скалодром» → записи плана «Занятия» и «Такси», у каждой свой период и категория.
/** Группа верхнего уровня, в которую входит эта. Глубже двух уровней не бывает: если два устройства вложили группы друг в друга, обе считаются верхними. */
export const parentGroup = (state, group) => {
  const up = get(state, group.parentId);
  return up && !get(state, up.parentId) ? up : null;
};
export const innerGroups = (state, id) => list(state, 'group').filter((g) => parentGroup(state, g)?.id === id);
/** Группа вместе с вложенными. */
const groupIds = (state, id) => new Set([id, ...innerGroups(state, id).map((g) => g.id)]);
/** «Ребёнок / Скалодром». */
export const groupName = (state, id) => { const g = get(state, id); return g ? [parentGroup(state, g), g].filter(Boolean).map((x) => x.name).join(' / ') : ''; };
/** Все группы для выбора: [id, полное название]. */
export const groupOptions = (state) => list(state, 'group').map((g) => [g.id, groupName(state, g.id)]).sort((a, b) => a[1].localeCompare(b[1]));
/** Название записи плана там, где группы не видно: «Скалодром: Такси». */
export const ruleTitle = (state, rule) => {
  const g = get(state, rule.groupId);
  return !g || rule.name.toLowerCase().includes(g.name.toLowerCase()) ? rule.name : `${g.name}: ${rule.name}`;
};
/**
 * Функция «запись → id её группы или null». У операции своя группа важнее, потом группа записи плана,
 * а у траты не из плана — группа бюджета её категории: бюджет она и так уменьшает.
 */
export const grouper = (state) => {
  const live = (id) => get(state, id)?.id ?? null;
  const budgets = list(state, 'rule').filter((r) => r.freq === 'budget' && !r.byGroup && live(r.groupId)).sort(budgetOrder);
  const byBudget = (t) => (t.kind === 'expense' && (!t.ruleId || t.inBudget) ? budgets.find((r) => r.category === t.category && r.start <= t.date && !(r.end < t.date))?.groupId ?? null : null);
  return (item) => {
    if (!item || item.kind === 'transfer') return null;
    return live(item.groupId) ?? (item.type === 'tx' ? live(get(state, item.ruleId)?.groupId) ?? byBudget(item) : null);
  };
};
/** Проверка «входит ли запись в группу или вложенные в неё». */
export const inGroup = (state, id) => { const [of, ids] = [grouper(state), groupIds(state, id)]; return (item) => ids.has(of(item)); };
/** Записи плана по группам: { groups: [{ group, parts, inner: [{ group, parts }] }], loose }. Группы без таких записей не входят; empty — добавить те, в которых нет ни одной записи из among, по умолчанию всего плана. Вместо записей могут быть любые строки, тогда item(строка) — её запись. */
export const groupTree = (state, rules, { empty = false, among = list(state, 'rule'), item = (x) => x } = {}) => {
  const of = grouper(state);
  const parts = (g, rs) => rs.filter((r) => of(item(r)) === g.id);
  const used = new Set(among.map(of));
  const by = (a, b) => a.group.name.localeCompare(b.group.name);
  const groups = list(state, 'group').filter((g) => !parentGroup(state, g)).map((group) => ({
    group, parts: parts(group, rules), inner: innerGroups(state, group.id).map((g) => ({ group: g, parts: parts(g, rules) })).filter((x) => x.parts.length || (empty && !used.has(x.group.id))).sort(by),
  })).filter((x) => x.parts.length || x.inner.length || (empty && ![x.group, ...innerGroups(state, x.group.id)].some((g) => used.has(g.id)))).sort(by);
  return { groups, loose: rules.filter((r) => !of(item(r))) };
};
/** Сколько записи дают в среднем за месяц (monthly) и разово (once): суммы totals(). approx — есть примерные. */
export const groupLoad = (state, rules, today) => {
  const entry = (r) => ({ kind: r.kind, amount: amountAt(r, today), currency: r.currency });
  return {
    monthly: totals(state, rules.filter((r) => r.freq !== 'once').map((r) => ({ ...entry(r), amount: monthlyAmount({ ...r, amount: amountAt(r, today) }) }))),
    once: totals(state, rules.filter((r) => r.freq === 'once').map(entry)), approx: rules.some(isApprox),
  };
};
/** Итоги: groupLoad() действующих записей, left — что ещё ожидается в этом месяце по прогнозу, paid — что в нём по плану уже оплачено, months — прошедшее по месяцам, новые первыми. part(запись, сумма) — сколько из суммы сюда входит. */
const statsOf = (state, today, part) => {
  const active = activeRules(state, today);
  const months = {};
  for (const t of list(state, 'tx')) {
    const amount = t.date <= today ? part(t, t.amount) : 0;
    if (amount) (months[monthOf(t.date)] ??= []).push({ kind: t.kind, amount, currency: state.items[t.accountId]?.currency });
  }
  const ahead = forecast(state, today, 0).months[0].events.map((e) => ({ ...e, amount: part({ ...get(state, e.ruleId ?? e.txId), ...(e.people && { people: e.people, amount: e.amount }) }, e.amount) })).filter((e) => e.amount);
  const first = `${monthOf(today)}-01`;
  const paid = paidEvents(state, today, first, endOfMonth(first)).map((e) => ({ ...e, amount: part(get(state, e.txId ?? e.ruleId), e.amount) })).filter((e) => e.amount);
  return {
    ...groupLoad(state, list(state, 'rule').filter((r) => active.has(r.id)).map((r) => ({ ...r, amount: part(r, r.amount) })).filter((r) => r.amount), today),
    left: totals(state, ahead), paid: totals(state, paid), months: Object.keys(months).sort().reverse().map((month) => ({ month, ...totals(state, months[month]) })),
  };
};
export const groupStats = (state, id, today) => { const mine = inGroup(state, id); return statsOf(state, today, (item, amount) => (mine(item) ? amount : 0)); };
/** Группа по тому, что вписали: «Скалодром» или «Дети / Скалодром». null — такой ещё нет. */
export const findGroup = (state, text) => {
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const all = list(state, 'group');
  return all.find((g) => same(groupName(state, g.id), text)) ?? all.find((g) => same(g.name, text)) ?? null;
};
/** Группы, которых не хватает для вписанного названия: { id, add }. id — сама группа, add — новые записи, верхняя первой. ids — id для новых. */
export const groupFor = (state, text, ids) => {
  const names = text.split(' / ').map((x) => x.trim()).filter(Boolean);
  if (!names.length) return { add: [] };
  const found = findGroup(state, names.join(' / '));
  if (found) return { id: found.id, add: [] };
  if (names.length > 2) throw new Error('Группы вкладываются не глубже двух уровней');
  if (names.some((n) => n.length > 60)) throw new Error('Название группы: не длиннее 60 знаков');
  if (names.length === 1) return { id: ids[0], add: [{ id: ids[0], type: 'group', name: names[0] }] };
  const root = list(state, 'group').find((g) => !parentGroup(state, g) && g.name.toLowerCase() === names[0].toLowerCase());
  const up = root ?? { id: ids[1], type: 'group', name: names[0] };
  return { id: ids[0], add: [...(root ? [] : [up]), { id: ids[0], type: 'group', name: names[1], parentId: up.id }] };
};
export const putAll = (state, items, now = Date.now()) => items.reduce((s, i) => put(s, i, now), state);

// ---------- люди: для кого ----------
// Группа отвечает «на что», people — «для кого»: [{ id, amount }] — у каждого своя доля, [{ id }] — сумма общая на всех.
// Запись при этом одна: один платёж, одна строка плана. Доли считаются от суммы записи, поэтому индексация растит и их.
/** До восьми знаков: точнее суммы не бывают даже у криптовалют. + 0 убирает минус у нуля, NaN остаётся NaN. */
export const round8 = (v) => Math.round(v * 1e8) / 1e8 + 0;
/** Одна и та же сумма: разница только от округления. */
export const near = (a, b) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-6;
/** «Аня, Боря и Вера». */
export const listNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} и ${names.at(-1)}` : names.join(''));
export const persons = (state) => list(state, 'person').sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
/** Доли в новой сумме: 50 и 50 из 100 → 60 и 60 из 120. */
export const fitPeople = (people, from, to) => (people?.some((p) => p.amount) && to > 0 && from > 0 && from !== to ? people.map((p) => ({ id: p.id, amount: round8((p.amount * to) / from) })) : people);
/** Люди записи. Операция без своей отметки берёт их из записи плана, с долями от своей суммы. */
export const peopleOf = (state, item) => {
  if (!item || item.kind === 'transfer') return undefined;
  if (item.people?.length || item.type !== 'tx') return item.people?.length ? item.people : undefined;
  const rule = get(state, item.ruleId);
  return rule ? fitPeople(rule.people, rule.amount, item.amount) : undefined;
};
/** Сумма по тем, кому она досталась: [{ who: [id], amount }]. Пустой who — общее. Двое в who — потрачено на них вместе, на доли не делится. */
const shareOut = (state, item, amount = item.amount) => {
  const people = peopleOf(state, item) ?? [];
  if (!people.some((p) => p.amount)) return [{ who: people.map((p) => p.id).sort(), amount }];
  const given = people.reduce((s, p) => s + p.amount, 0);
  const k = amount / Math.max(given, item.amount); // сумму могли поправить мимо долей: больше самой траты они не дадут
  const rest = amount - given * k;
  return [...people.map((p) => ({ who: [p.id], amount: p.amount * k })), ...(rest > amount * 1e-9 ? [{ who: [], amount: rest }] : [])];
};
/**
 * Строки по людям: [{ key, who: [id], list }] — сначала каждый по имени, потом общее на нескольких, в конце без отметки.
 * entries — любые строки с amount, item(строка) — её запись. Строка с долями попадает к каждому со своей частью суммы.
 */
export const byPeople = (state, entries, item = (x) => x) => {
  const out = new Map();
  for (const e of entries) {
    for (const { who, amount } of shareOut(state, item(e), e.amount)) {
      const key = who.join('+');
      if (!out.has(key)) out.set(key, { key, who, list: [] });
      out.get(key).list.push({ ...e, amount });
    }
  }
  const name = (g) => g.who.map((id) => get(state, id)?.name ?? '').sort((a, b) => a.localeCompare(b)).join(', ');
  const place = (g) => g.who.length || Infinity;
  return [...out.values()].sort((a, b) => (place(a) === place(b) ? name(a).localeCompare(name(b)) : place(a) - place(b)));
};
const personName = (state, id, lost) => get(state, id)?.name ?? lost;
/** Подпись строки из byPeople(). lost — вместо имени, которого не видно. */
export const whoTitle = (state, who, lost = 'удалённый человек') => (who.length ? `${listNames(who.map((id) => personName(state, id, lost)).sort((a, b) => a.localeCompare(b)))}${who.length > 1 ? ' вместе' : ''}` : 'Вся семья');
/** Люди записи одной строкой для таблиц и агента: «Аня 50000; Боря 30000», без долей — «Аня и Боря вместе». */
export const forWhom = (state, item, lost) => {
  const people = peopleOf(state, item);
  if (!people) return '';
  return people.some((p) => p.amount) ? people.map((p) => `${personName(state, p.id, lost ?? 'удалённый человек')} ${p.amount}`).join('; ') : whoTitle(state, people.map((p) => p.id), lost);
};
/** Сумма поровну. Остаток от округления достаётся последнему. */
const evenly = (ids, amount) => {
  const step = amount >= ids.length ? 100 : 1e8;
  const part = Math.floor((amount / ids.length) * step + 1e-6) / step;
  return ids.map((id, i) => ({ id, amount: i < ids.length - 1 ? part : round8(amount - part * (ids.length - 1)) }));
};
/** Итоги человека: только его доли. Общее с другими считается отдельно. */
export const personStats = (state, id, today) => statsOf(state, today, (item, amount) => shareOut(state, item, amount).filter((x) => x.who.length === 1 && x.who[0] === id).reduce((s, x) => s + x.amount, 0));
/** Человека больше нет в списке: записи остаются, его доля становится общей. */
export const removePerson = (state, id, now = Date.now()) => remove([...list(state, 'rule'), ...list(state, 'tx')].filter((i) => i.people?.some((p) => p.id === id)).reduce((s, { people, ...i }) => {
  const rest = people.filter((p) => p.id !== id);
  return put(s, rest.length ? { ...i, people: rest } : i, now);
}, state), id, now);

// ---------- разложить и разделить уже внесённое ----------
/** Записи без группы. Операция по записи плана получает группу от неё, поэтому в списке стоит сама запись плана. */
export const ungrouped = (state) => {
  const of = grouper(state);
  const free = (i) => i.kind !== 'transfer' && !i.adjust && !of(i);
  return { tx: list(state, 'tx').filter((t) => free(t) && !get(state, t.ruleId)).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt), rule: list(state, 'rule').filter(free).sort((a, b) => a.name.localeCompare(b.name)) };
};
/** Отмеченным записям — группа и люди. Чего не выбрали, то не меняется. even — сумму каждой записи поделить между людьми поровну; бюджет на доли не делится. */
export const arrange = (state, ids, { groupId, who = [], even }, now = Date.now()) => ids.map((id) => get(state, id)).filter(Boolean)
  .reduce((s, i) => put(s, { ...i, ...(groupId && { groupId }), ...(who.length && { people: even && who.length > 1 && i.freq !== 'budget' ? evenly(who, i.amount) : who.map((p) => ({ id: p })) }) }, now), state);
/** Можно ли разделить операцию: перевод, выравнивание и оплата по плану — одно целое. */
export const canSplit = (state, tx) => tx.kind !== 'transfer' && !tx.adjust && !get(state, tx.ruleId);
/**
 * Делит операцию на части с тем же днём и счётом. Остаток счёта не меняется: сумма частей обязана совпасть.
 * parts — [{ id, amount, … }]. Первая остаётся прежней записью, с её чеком и обменом; у всех общий splitId, чтобы выписка узнала одно списание.
 */
export const splitTx = (state, id, parts, now = Date.now()) => {
  const tx = get(state, id);
  if (parts.length < 2) throw new Error('Нужны хотя бы две части');
  if (Math.abs(parts.reduce((s, p) => s + p.amount, 0) - tx.amount) > 1e-7) throw new Error('Сумма частей должна совпасть с суммой операции');
  const { note, category, groupId, people, amount, ...first } = tx;
  const { exchangeId, withheld, updatedAt, ...rest } = first;
  return putAll(state, parts.map((p, i) => ({ ...(i ? rest : first), splitId: tx.splitId ?? id, ...p, id: i ? p.id : id })), now);
};
/**
 * Записывает группу и её части одним действием. parent — название верхней группы: есть такая — берём её, нет — заводим с id parentId.
 * rules — новые записи плана, take — id уже внесённых, которые переходят в группу.
 */
export const saveGroup = (state, group, { parent = '', parentId, rules = [], take = [] } = {}, now = Date.now()) => {
  const low = (s) => s.trim().toLowerCase();
  let next = state;
  const own = { ...group };
  if (low(parent) && low(parent) !== low(group.name)) {
    const found = list(state, 'group').find((g) => g.id !== group.id && !parentGroup(state, g) && low(g.name) === low(parent));
    own.parentId = found?.id ?? parentId;
    if (!found) next = put(next, { id: parentId, type: 'group', name: parent.trim() }, now);
  }
  next = put(next, own, now);
  return [...rules, ...take.map((id) => get(state, id)).filter(Boolean)].reduce((s, r) => put(s, { ...r, groupId: own.id }, now), next);
};
/** Переносит запись плана в другую группу, '' — без группы. Её операции идут за ней. Бросает Error, если лимиту там не место. */
export const moveRule = (state, id, groupId, now = Date.now()) => {
  const rule = get(state, id);
  if (!rule || (get(state, rule.groupId)?.id ?? '') === groupId || (groupId && !get(state, groupId))) return state;
  const { groupId: _, ...rest } = rule;
  const next = groupId ? { ...rest, groupId } : rest;
  if (rule.byGroup && !groupId) throw new Error(`«${rule.name}» — лимит на группу, без группы он не работает`);
  const [twin] = rule.byGroup ? budgetClash(list(state, 'rule'), next) : [];
  if (twin) throw new Error(twinText(next, twin, groupName(state, groupId)));
  return put(state, next, now);
};
/** Группа удалена — её содержимое переходит в верхнюю группу, а без неё остаётся без группы. Ни записи, ни операции не пропадают. */
export const removeGroup = (state, id, now = Date.now()) => {
  const up = parentGroup(state, get(state, id))?.id;
  const move = (field) => (s, { [field]: _, byGroup, ...i }) => put(s, up ? { ...i, [field]: up, ...(byGroup && { byGroup }) } : i, now); // без группы лимиту следить не за чем: остаётся обычный бюджет
  const next = list(state, 'group').filter((g) => g.parentId === id).reduce(move('parentId'), state);
  return remove([...list(next, 'rule'), ...list(next, 'tx')].filter((i) => i.groupId === id).reduce(move('groupId'), next), id, now);
};

// ---------- доходы и декларации ----------
/** За сколько дней до срока напоминать о декларации: раз в год и чаще. */
const FILING_DAYS = 30;
const PERIOD_DAYS = 10;
const STEP = { month: 1, quarter: 3 };
/** Сроки одной декларации: [{ year, month, date }]. month — первый месяц периода, у годовой его нет. Повторяющиеся — до to и ещё ближайший после today. */
const lawDates = (law, today, to) => {
  const step = STEP[law.every];
  if (!step) return law.due ?? [];
  const out = [];
  for (let i = 0; i < 600; i++) {
    const date = addMonths(law.start, step * i);
    if (date > to && out.at(-1)?.date >= today) break;
    const [y, m] = parts(date);
    const first = Math.floor((y * 12 + m - 1) / step) * step - (law.lag ?? 1) * step;
    const [year, month] = [Math.floor(first / 12), (first % 12) + 1];
    if (law.to && `${year}-${pad(month)}-01` > law.to) break;
    out.push({ year, month, date });
  }
  return out;
};
const TAX = 'tax-';
const isTaxRule = (rule) => !!rule.id?.startsWith(TAX);
/** Запись плана с налогом за период. id вычисляется: оплату видно, даже если саму запись потом удалили, и два устройства не создадут две. */
export const taxRuleId = (lawId, year, month) => `${TAX}${lawId}-${year}${month ? `-${pad(month)}` : ''}`;
/**
 * Налог за период: { state, date, rule, tx }. paid — оплачен, none — платить нечего, planned — сумма в плане,
 * paused — в плане, но на паузе, open — сумма ещё неизвестна. Оплата сверяется так же, как в прогнозе: по записи плана и её дате. null — декларация без платежа.
 */
const taxOf = (state, law, { year, month, date }, filing) => {
  const id = taxRuleId(law.id, year, month);
  const rule = get(state, id);
  const tx = list(state, 'tx').find((t) => t.ruleId === id && (!rule || t.ruleDate === rule.start));
  if (!law.pay && !rule && !tx) return null;
  const due = rule?.start ?? addDays(date, law.payAfter ?? 0);
  return { state: tx ? 'paid' : filing?.noTax || rule?.skips?.includes(rule.start) ? 'none' : rule?.paused ? 'paused' : rule ? 'planned' : 'open', date: due, rule, tx };
};
/**
 * Все сроки подачи по порядку. Доход относится к периоду по своей дате, суммы не пересчитываются: у каждой страны свой курс.
 * Подача за период, которого в расписании больше нет, остаётся в списке.
 */
export const declarations = (state, today, to = addDays(today, FILING_DAYS)) => list(state, 'law').filter((l) => l.kind === 'declaration').flatMap((law) => {
  const filings = list(state, 'filing').filter((f) => f.lawId === law.id);
  const of = (d) => filings.find((f) => f.year === d.year && f.month === d.month);
  const dates = lawDates(law, today, to);
  const past = filings.filter((f) => (f.month || law.every) && !dates.some((d) => of(d) === f)).map((f) => ({ ...f, date: f.due ?? f.date }));
  const income = list(state, 'tx').filter((t) => isIncome(t) && t.declarationIds?.includes(law.id));
  return [...past, ...dates].map(({ year, month, date }) => {
    const filing = of({ year, month });
    const from = `${year}-${pad(month ?? 1)}-01`;
    const till = endOfMonth(addMonths(from, month ? (STEP[law.every] ?? 1) - 1 : 11));
    const txs = income.filter((t) => t.date >= from && t.date <= till);
    const sums = {};
    for (const t of txs) { const c = state.items[t.accountId]?.currency ?? ''; sums[c] = (sums[c] ?? 0) + t.amount; }
    const soon = addDays(today, month ? PERIOD_DAYS : FILING_DAYS);
    return { law, year, ...(month && { month }), date, filing, tax: taxOf(state, law, { year, month, date }, filing), n: txs.length, sums, state: filing ? 'filed' : date < today ? 'late' : date <= soon ? 'soon' : 'later' };
  });
}).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.law.name.localeCompare(b.law.name)));
/** Чего не хватает, чтобы подтвердить доход. */
export const incomeGaps = (tx) => [!tx.origin && 'origin', !tx.proof && 'proof', !tx.declarationIds?.length && 'declarations'].filter(Boolean);

/** Документы о начальном остатке, которые не удалены. */
const openingDocs = (state, account) => (account.proofIds ?? []).map((id) => get(state, id)).filter((d) => d?.type === 'doc');
/** 'proved' — есть документ, 'legal' — только отметка владельца, 'none' — ничего. */
export const openingState = (state, account) => (account.proof || openingDocs(state, account).length ? 'proved' : account.openingLegal ? 'legal' : 'none');

/**
 * Из каких поступлений состоят деньги: первыми уходят самые ранние.
 * Часть: { from — id дохода или счёта (его начальный остаток), null — неизвестно, amount, confirmed, legal }.
 * legal — документа нет, но владелец отметил начальный остаток законным.
 */
const trace = (state, until, wanted) => {
  const lots = {}; const debt = {};
  let found = [];
  const add = (id, parts) => {
    for (const p of parts) {
      const pay = Math.min(debt[id] ?? 0, p.amount); // сначала закрывается прежний минус
      if (pay) debt[id] -= pay;
      if (p.amount - pay > 1e-9) (lots[id] ??= []).push({ ...p, amount: p.amount - pay });
    }
  };
  const take = (id, amount) => {
    const out = []; const own = lots[id] ??= [];
    let left = amount;
    while (left > 1e-9 && own.length) {
      const part = Math.min(left, own[0].amount);
      out.push({ ...own[0], amount: part }); own[0].amount -= part; left -= part;
      if (own[0].amount <= 1e-9) own.shift();
    }
    if (left > 1e-9) { out.push({ from: null, amount: left, confirmed: false }); debt[id] = (debt[id] ?? 0) + left; }
    return out;
  };
  const has = (t) => (lots[t.accountId] ?? []).reduce((s, p) => s + p.amount, 0) >= t.amount - 1e-9;
  for (const a of list(state, 'account')) {
    const proof = openingState(state, a);
    if (a.opening > 0) add(a.id, [{ from: a.id, amount: a.opening, confirmed: proof === 'proved', ...(proof === 'legal' && { legal: true }) }]);
    else if (a.opening < 0) debt[a.id] = -a.opening;
  }
  const days = {};
  for (const t of list(state, 'tx')) if (t.date <= until) (days[t.date] ??= []).push(t);
  for (const d of Object.keys(days).sort()) {
    const of = (kind) => days[d].filter((t) => t.kind === kind).sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const t of of('income')) add(t.accountId, [t.adjust ? { from: null, amount: t.amount, confirmed: false } : { from: t.id, amount: t.amount, confirmed: !!t.proof }]);
    // Порядок внутри дня неизвестен: сначала переводы, на которые уже хватает денег
    for (const rest = of('transfer'); rest.length;) {
      const [t] = rest.splice(Math.max(0, rest.findIndex(has)), 1);
      const parts = take(t.accountId, t.amount);
      if (t.id === wanted) found = parts;
      add(t.toAccountId, parts.map((p) => ({ ...p, amount: (p.amount * t.toAmount) / t.amount })));
      const fee = feeDebit(state, t);
      if (fee) take(fee[0], -fee[1]);
    }
    for (const t of of('expense')) take(t.accountId, t.amount);
  }
  return { lots, found };
};
const joined = (parts) => Object.values(parts.reduce((m, p) => { const k = p.from ?? ''; m[k] = { ...p, amount: (m[k]?.amount ?? 0) + p.amount }; return m; }, {}));
/** Из чего сложился перевод, в валюте отправки. */
export const originOf = (state, txId) => { const t = get(state, txId); return t ? joined(trace(state, t.date, txId).found) : []; };
/** Из чего состоит остаток счёта на дату. */
export const moneyOf = (state, accountId, date) => joined(trace(state, date).lots[accountId] ?? []);

// ---------- план ----------
// rule.freq: 'once' | 'week' | 'month' | 'budget'; rule.interval — каждые N недель/месяцев
export const occurrences = (rule, from, to) => {
  const until = rule.end && rule.end < to ? rule.end : to;
  const start = rule.start;
  if (rule.freq === 'once') return start >= from && start <= until ? [start] : [];
  const step = Math.max(1, rule.interval || 1);
  const out = [];
  for (let i = 0; i < 2000; i++) {
    const d = rule.freq === 'week' ? addDays(start, 7 * step * i) : addMonths(start, step * i);
    if (d > until) break;
    if (d >= from) out.push(d);
  }
  return out;
};

/** Сумма на дату с учётом индексации: +pct % начиная с index.next и далее каждые index.every месяцев. */
export const amountAt = (rule, date) => {
  const ix = rule.index;
  if (!ix || !ix.pct || !ix.next || date < ix.next) return rule.amount;
  const every = Math.max(1, ix.every || 1);
  let steps = 1;
  while (steps < 600 && addMonths(ix.next, every * steps) <= date) steps++;
  return rule.amount * (1 + ix.pct / 100) ** steps;
};

/**
 * Смена расписания действует с сегодняшнего дня (rule.from): иначе прошлые даты нового
 * расписания не совпали бы с уже подтверждёнными и вернулись как «опоздавшие».
 * Снятие с паузы — тоже: платежи, пропущенные за время паузы, не возвращаются.
 */
export const reschedule = (prev, next, today) => {
  const same = prev && prev.start === next.start && prev.freq === next.freq && (prev.interval || 1) === (next.interval || 1);
  const resumed = !!prev?.paused && !next.paused;
  if (prev && (!same || resumed) && next.freq !== 'budget' && next.start < today) return { ...next, from: today };
  return same && prev.from ? { ...next, from: prev.from } : next;
};

/** Примерная трата (подарки, отпуск): расход плана без точной суммы. Операций по ней может быть несколько. */
export const isApprox = (rule) => !!rule?.approx && canApprox(rule);
/** Может ли расход быть примерным. У налога, подписки и бюджета сумма считается по-своему. */
export const canApprox = (rule) => rule.kind === 'expense' && rule.freq !== 'budget' && !isSubscription(rule) && !isTaxRule(rule);
/** Уже потрачено по примерным тратам: { 'id|дата': { rule, date, spent, missing } }, в валюте записи. У разовой дату можно двигать, прежние траты остаются с ней. */
const approxSpent = (state) => {
  const rates = ratesOf(state);
  const out = {};
  for (const t of list(state, 'tx')) {
    const rule = t.ruleId && get(state, t.ruleId);
    if (!isApprox(rule)) continue;
    const date = rule.freq === 'once' ? rule.start : t.ruleDate;
    if (!date) continue; // операция связана с записью, но не с её датой
    const x = out[`${rule.id}|${date}`] ??= { rule, date, spent: 0, missing: [] };
    const currency = state.items[t.accountId]?.currency;
    if (!currency) continue; // счёт удалён, сумма неизвестна: трата останется открытой, пока её не закроют или не пройдёт срок
    const v = convert(t.amount, currency, rule.currency, rates);
    if (v === null) x.missing.push(rates[currency] ? rule.currency : currency); else x.spent += v;
  }
  return out;
};
/**
 * Подтверждённые события плана. Примерная трата закрыта, когда потрачена почти вся сумма или когда после её даты прошло APPROX_DAYS
 * и хоть что-то потрачено: иначе новый курс или другая сумма в плане открывали бы прошлогоднюю. Раньше её закрывает владелец (skips).
 */
const APPROX_DAYS = 30;
const APPROX_DONE = 0.95;
/** Трату раз в неделю закрывает уже следующий раз: иначе за месяц накопились бы остатки прошлых поездок. */
const approxOver = ({ rule, date }, today) => addDays(date, APPROX_DAYS) < today || (rule.freq === 'week' && addDays(date, 7 * (rule.interval || 1)) <= today);
/** За кого уже оплачено событие плана, если платили не за всех: { 'id|дата': Set(id) }. */
const partly = (state) => {
  const out = {};
  for (const t of list(state, 'tx')) {
    if (!t.partial || !get(state, t.ruleId) || isApprox(get(state, t.ruleId))) continue;
    const paid = out[`${t.ruleId}|${t.ruleDate}`] ??= new Set();
    for (const p of t.people ?? []) paid.add(p.id);
  }
  return out;
};
/** Что осталось оплатить: { amount, people }. paid — за кого уже платили, их доли из суммы уходят. */
const unpaid = (rule, date, paid = new Set()) => {
  const full = amountAt(rule, date);
  const people = fitPeople(rule.people, rule.amount, full);
  const gone = (people ?? []).filter((p) => paid.has(p.id));
  if (!gone.length) return { amount: full, people };
  const rest = people.filter((p) => !paid.has(p.id));
  const amount = round8(full - gone.reduce((s, p) => s + (p.amount ?? 0), 0));
  return { amount: rest.length || amount > full * 1e-6 ? amount : 0, people: rest.length ? rest : undefined };
};
/** Сумма и люди события плана: у оплаченного не за всех — только оставшиеся. */
export const dueOf = (state, rule, date) => unpaid(rule, date, partly(state)[`${rule.id}|${date}`]);
const doneSet = (state, today) => new Set([
  ...list(state, 'tx').filter((t) => t.ruleId && !t.partial && !isApprox(get(state, t.ruleId))).map((t) => `${t.ruleId}|${t.ruleDate}`),
  ...Object.entries(partly(state)).filter(([key, who]) => { const [id, date] = key.split('|'); return unpaid(get(state, id), date, who).amount <= 0; }).map(([key]) => key),
  ...Object.entries(approxSpent(state)).filter(([, x]) => x.spent >= amountAt(x.rule, x.date) * APPROX_DONE || approxOver(x, today)).map(([key]) => key),
]);

const openDates = (rule, done, to) => {
  const skips = new Set(rule.skips ?? []);
  return occurrences(rule, rule.from > rule.start ? rule.from : rule.start, to).filter((d) => !done.has(`${rule.id}|${d}`) && !skips.has(d));
};
/** Расход, счёт которого выбирают при оплате. Удалённый счёт — другое дело: ссылка на него в записи остаётся. */
export const paidLater = (rule) => rule.kind === 'expense' && !rule.accountId && !rule.accountIds?.length;
/** Счета записи плана, которые ещё есть. У расхода их может быть несколько (accountIds), accountId важнее: его могла поставить прежняя версия. */
export const payers = (state, rule) => [...new Set(rule.accountId ? [rule.accountId] : rule.accountIds)].map((id) => get(state, id)).filter(Boolean);
/** Ждёт ли запись плана оплаты с этого счёта. */
export const canPay = (state, rule, accountId) => paidLater(rule) || payers(state, rule).some((a) => a.id === accountId);
const hasAccounts = (state, rule) => paidLater(rule) || (payers(state, rule).length > 0 && (rule.kind !== 'transfer' || !!get(state, rule.toAccountId)));

/** Правила, которые выпали из прогноза только потому, что их счёт удалён. */
export const orphanRules = (state, today) => {
  const done = doneSet(state, today);
  const ahead = (r) => (r.freq === 'budget' ? !(r.end && r.end < today)
    : openDates(r, done, addMonths(maxDate(r.start, today), Math.max(12, r.interval || 1))).length > 0);
  return list(state, 'rule').filter((r) => !r.paused && !hasAccounts(state, r) && ahead(r));
};

/** Ещё не подтверждённые события плана (кроме бюджетов) с номинальной датой не позже to. У примерной траты amount — остаток, spent — уже потрачено. */
export const pending = (state, today, to) => {
  const done = doneSet(state, today);
  const used = approxSpent(state);
  const paid = partly(state);
  const out = [];
  for (const rule of list(state, 'rule')) {
    if (rule.freq === 'budget' || rule.paused || !hasAccounts(state, rule)) continue;
    for (const date of openDates(rule, done, to)) {
      const latest = rule.kind === 'income' ? addDays(date, rule.delay || 0) : date;
      const { spent = 0, missing = [] } = used[`${rule.id}|${date}`] ?? {};
      const { amount, people } = unpaid(rule, date, paid[`${rule.id}|${date}`]);
      out.push({ rule, date, latest, when: maxDate(latest, today), late: latest < today, amount: amount - spent, ...(people && { people }), ...(isApprox(rule) && { approx: true, spent, missing }) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rule.name.localeCompare(b.rule.name)));
};

/** id действующих записей плана. Разовая действует, пока её не отметили: день мог уже пройти, а оплатить могли и заранее. */
export const activeRules = (state, today) => {
  const done = doneSet(state, today);
  return new Set(list(state, 'rule').filter((r) => !r.paused && !(r.end && r.end < today) && (r.freq !== 'once' || openDates(r, done, r.start).length > 0)).map((r) => r.id));
};

// ---------- напоминания ----------
/**
 * Неотмеченные даты своего напоминания до to и ещё ближайшая после today.
 * Пропущенные подряд — одна, последняя: отметка закрывает и более ранние.
 */
const ownDates = (r, today, to) => {
  const from = r.doneTo ? addDays(r.doneTo, 1) : r.start;
  const ahead = addMonths([r.start, from, today].reduce(maxDate), (r.interval || 1) + 1);
  const all = occurrences(r, from, maxDate(to, ahead));
  const past = all.filter((d) => d < today);
  return [...past.slice(-1), ...all.slice(past.length).filter((d, i) => !i || d <= to)];
};
/** Ближайшая неотмеченная дата напоминания или undefined, если всё сделано. */
export const nextOwn = (r, today) => ownDates(r, today, today)[0];
/** Разовое и уже сделанное: в списке его нет, но запись остаётся. */
export const doneReminders = (state) => list(state, 'reminder').filter((r) => r.freq === 'once' && r.doneTo >= r.start).sort((a, b) => b.doneTo.localeCompare(a.doneTo));
/** Запись плана или операция, к которой относится напоминание. null — ни к какой или её удалили. */
export const remindedItem = (state, r) => get(state, r.ruleId) ?? get(state, r.txId);
export const itemName = (i) => i.name || i.note || i.category || (i.adjust && ADJUST) || { income: 'Доход', expense: 'Расход', transfer: 'Перевод' }[i.kind];
/** Название для списка и календаря: «Пополнить картой (Музыка)». */
const ownName = (state, r) => {
  const item = remindedItem(state, r);
  const about = item ? itemName(item) : '';
  return r.name.toLowerCase().includes(about.toLowerCase()) ? r.name : `${r.name} (${about})`;
};
/** Несделанные напоминания записи: [{ item, date }], ближайшие первыми. link — { ruleId } или { txId }. */
export const remindersOf = (state, link, today) => list(state, 'reminder').filter((r) => Object.entries(link).some(([k, id]) => r[k] === id))
  .map((item) => ({ item, date: nextOwn(item, today) })).filter((x) => x.date).sort((a, b) => a.date.localeCompare(b.date));
/** Сохранение из формы, где показана ближайшая дата shown: новое расписание начинается с выбранной даты, прежние отметки к нему не относятся. */
export const remindAgain = (prev, next, shown) => {
  if (prev && next.start === shown && prev.freq === next.freq && (prev.interval || 1) === (next.interval || 1)) return { ...next, start: prev.start, ...(prev.doneTo && { doneTo: prev.doneTo }) };
  const { doneTo, ...clean } = next;
  return clean;
};

/**
 * Всё, что нужно сделать к сроку, до даты to: расходы плана, подача деклараций, налоги и свои напоминания.
 *   { kind: 'rule' | 'filing' | 'tax' | 'own', key, name, date, state: 'late' | 'soon' | 'later', before — за сколько дней предупредить,
 *     source — строка pending() или declarations(), запись reminder }
 * Налог с известной суммой — обычный расход плана, поэтому второй раз не выводится.
 */
export const deadlines = (state, today, to) => {
  const at = (date, before) => (date < today ? 'late' : date <= addDays(today, before) ? 'soon' : 'later');
  const rules = pending(state, today, to).filter((p) => p.rule.kind === 'expense')
    .map((p) => ({ kind: 'rule', key: p.rule.id, name: ruleTitle(state, p.rule), date: p.date, state: at(p.date, 0), before: 0, source: p }));
  const laws = declarations(state, today, to).flatMap((d) => {
    const before = d.month ? PERIOD_DAYS : FILING_DAYS;
    const key = `${d.law.id}-${d.year}${d.month ? `-${d.month}` : ''}`;
    return [...(d.filing ? [] : [{ kind: 'filing', key, name: d.law.name, date: d.date, state: d.state, before, source: d }]),
      ...(['open', 'paused'].includes(d.tax?.state) ? [{ kind: 'tax', key, name: d.law.name, date: d.tax.date, state: at(d.tax.date, before), before, source: d }] : [])];
  });
  const own = list(state, 'reminder').flatMap((r) => ownDates(r, today, to).map((date) => ({ kind: 'own', key: r.id, name: ownName(state, r), date, state: at(date, r.before ?? 7), before: r.before ?? 7, source: r })));
  return [...rules, ...laws, ...own].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
};
/** Список для экрана: всё просроченное и на 30 дней вперёд, а дальше — только ближайший срок того, чего в этих днях нет. */
export const NEAR_DAYS = 30;
export const reminders = (state, today) => {
  const near = addDays(today, NEAR_DAYS);
  const seen = new Set();
  return deadlines(state, today, addMonths(today, 13)).filter((x) => {
    const id = `${x.kind}|${x.source.law?.id ?? x.key}`;
    if (x.date > near && seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};
/** О чём предупредить: расходы плана — когда день прошёл, остальное — и заранее. */
export const urgent = (items) => items.filter((x) => x.state !== 'later' && (x.kind !== 'rule' || x.state === 'late'));

/** За чем следит бюджет: за категорией или, с отметкой byGroup, за всей группой. */
const budgetKey = (rule) => (rule.byGroup ? `group:${rule.groupId}` : `category:${rule.category ?? ''}`);
/** Другие бюджеты на то же самое, чей срок пересекается со сроком этого. Такой пары быть не должно: трата относилась бы к обоим. */
export const budgetClash = (rules, rule) => {
  const budget = (r) => r.kind === 'expense' && r.freq === 'budget';
  if (!budget(rule)) return [];
  return rules.filter((r) => r.id !== rule.id && budget(r) && budgetKey(r) === budgetKey(rule) && !(r.end && r.end < rule.start) && !(rule.end && rule.end < r.start));
};
/** Что не так с парой: «На группу «Жизнь» уже есть лимит «Прочее»». group — название группы. */
export const twinText = (rule, twin, group) => (rule.byGroup ? `На группу «${group}» уже есть лимит «${twin.name}»` : `На категорию «${rule.category ?? ''}» уже есть бюджет «${twin.name}»`);
/** Действует ли бюджет в этот день. */
const budgetOn = (rule, date) => !rule.paused && rule.start <= date && !(rule.end && rule.end < date);
/**
 * Функция «трата, дата → какому бюджету она принадлежит» (budgetKey), всегда одному. Лимит группы ловит траты, которым группу задали:
 * сначала смотрим её саму, потом верхнюю, и на каждом уровне бюджет категории важнее общего лимита. Иначе — бюджет категории.
 */
const budgetPicker = (state) => {
  const rules = list(state, 'rule').filter((r) => r.kind === 'expense' && r.freq === 'budget' && get(state, r.groupId));
  if (!rules.some((r) => r.byGroup)) return budgetKey;
  return ({ category, groupId, ruleId }, date) => {
    const own = category === ADJUST ? null : get(state, groupId) ?? get(state, get(state, ruleId)?.groupId);
    for (const g of own ? [own, parentGroup(state, own)] : []) {
      const here = g ? rules.filter((r) => r.groupId === g.id && budgetOn(r, date)) : [];
      const hit = here.find((r) => !r.byGroup && r.category === category) ?? here.find((r) => r.byGroup);
      if (hit) return budgetKey(hit);
    }
    return budgetKey({ category });
  };
};
const budgetOrder = (a, b) => a.start.localeCompare(b.start) || String(a.id).localeCompare(String(b.id));
/** Уже заведённые пары бюджетов на одно и то же, которые ещё действуют: [{ category, groupId, rules }], groupId — у лимитов группы. Молча их не убираем, владелец решает сам. */
export const budgetTwins = (state, today) => {
  const rules = list(state, 'rule').filter((r) => !(r.end && r.end < today));
  const out = new Map();
  for (const r of rules) if (budgetClash(rules, r).length) out.set(budgetKey(r), [...(out.get(budgetKey(r)) ?? []), r]);
  return [...out.values()].map((rs) => ({ ...(rs[0].byGroup ? { groupId: rs[0].groupId } : { category: rs[0].category ?? '' }), rules: rs.sort(budgetOrder) }));
};

/** Ещё не оплаченные разовые траты плана, которые владелец считает частью бюджета (rule.inBudget). */
const budgetedAhead = (state, today, to) => (list(state, 'rule').some((r) => r.inBudget && r.freq === 'once') ? pending(state, today, to).filter((p) => p.rule.inBudget && p.rule.freq === 'once') : []);
/**
 * План и траты бюджета за месяц без оглядки на другие бюджеты. Оплата по плану в бюджет входит, только если так отмечена (tx.inBudget).
 * ahead — ещё не потраченное, у чего в прогнозе есть своя дата: внесённые будущей датой операции и разовые траты плана из этого бюджета.
 */
const budgetSpend = (state, rule, month, today) => {
  const first = `${month}-01`;
  const last = endOfMonth(first);
  const from = maxDate(rule.start, first);
  const to = rule.end && rule.end < last ? rule.end : last;
  if (from > to) return null;
  const planned = amountAt(rule, from) * ((diffDays(from, to) + 1) / (diffDays(first, last) + 1));
  const rates = ratesOf(state);
  const [key, keyOf] = [budgetKey(rule), budgetPicker(state)];
  let [spent, ahead] = [0, 0];
  const missing = new Set(); // траты без курса: остаток бюджета завышен, об этом нельзя молчать
  for (const tx of list(state, 'tx')) {
    if (tx.kind !== 'expense' || (tx.ruleId && !tx.inBudget) || tx.date < from || tx.date > to || keyOf(tx, tx.date) !== key) continue;
    const acc = state.items[tx.accountId];
    if (!acc?.currency) continue; // счёт удалён, от него осталась только метка: валюта траты неизвестна
    const v = convert(tx.amount, acc.currency, rule.currency, rates);
    if (v === null) missing.add(rates[acc.currency] ? rule.currency : acc.currency);
    if (tx.date > today) ahead += v ?? 0; else spent += v ?? 0;
  }
  for (const p of budgetedAhead(state, today, to)) {
    if (p.when < from || p.when > to || keyOf(p.rule, p.when) !== key) continue;
    const v = convert(p.amount, p.rule.currency, rule.currency, rates);
    if (v === null) missing.add(rates[p.rule.currency] ? rule.currency : p.rule.currency); else ahead += v;
  }
  return { planned, spent, ahead, from, to, missing: [...missing] };
};
/**
 * Бюджет («понемногу весь месяц»): сколько запланировано, потрачено и осталось в месяце.
 * left — остаток на сегодня. open — сколько прогнозу ещё размазать по дням: без ahead, оно входит в прогноз своей датой.
 * Если на одно и то же заведено несколько бюджетов, трата вычитается один раз: сначала из раннего, остаток из следующего.
 */
export const budgetMonth = (state, rule, month, today) => {
  let share = 1; // доля трат, которую не покрыли более ранние такие же бюджеты
  for (const r of budgetClash(list(state, 'rule'), rule).filter((x) => !x.paused && budgetOrder(x, rule) < 0).sort(budgetOrder)) {
    const b = budgetSpend(state, r, month, today);
    if (!b) continue;
    const all = b.spent + b.ahead;
    share = all * share > b.planned ? (all * share - b.planned) / all : 0;
  }
  const b = budgetSpend(state, rule, month, today);
  if (!b) return null;
  const [spent, ahead] = [b.spent * share, b.ahead * share];
  return { ...b, spent, ahead, left: Math.max(0, b.planned - spent), open: Math.max(0, b.planned - spent - ahead) };
};

/** Средняя нагрузка правила в месяц, в валюте правила. */
const monthlyAmount = (rule) => {
  if (rule.freq === 'once') return 0;
  if (rule.freq === 'week') return (rule.amount * 52) / 12 / (rule.interval || 1);
  return rule.amount / (rule.interval || 1);
};

/** Подписка — обычный регулярный расход плана с этой категорией, поэтому она сразу входит в прогноз. */
export const SUBSCRIPTIONS = 'Подписки';
export const isSubscription = (r) => r.kind === 'expense' && r.category === SUBSCRIPTIONS && (r.freq === 'week' || r.freq === 'month');
/** Подписки по дате ближайшего неподтверждённого списания. next: null — на паузе или закончилась. */
export const subscriptions = (state, today) => {
  const done = doneSet(state, today);
  return list(state, 'rule').filter(isSubscription).map((rule) => {
    const to = addMonths(maxDate(rule.start, today), Math.max(12, (rule.interval || 1) * 2));
    return { rule, next: rule.paused || (rule.end && rule.end < today) ? null : openDates(rule, done, to)[0] ?? null };
  }).sort((a, b) => (a.next ?? '9').localeCompare(b.next ?? '9') || a.rule.name.localeCompare(b.rule.name));
};
/** Сколько записи плана стоят или приносят в среднем за месяц, в валюте итогов. Валюты без курса — в missing. */
export const monthlyTotal = (state, rules, today) => {
  const base = baseOf(state);
  const rates = ratesOf(state);
  const missing = new Set();
  let month = 0;
  for (const rule of rules) {
    const v = convert(monthlyAmount({ ...rule, amount: amountAt(rule, today) }), rule.currency, base, rates);
    if (v === null) missing.add(rates[rule.currency] ? base : rule.currency); else month += v;
  }
  return { month, base, missing: [...missing] };
};

/**
 * Прогноз по дням от today до конца месяца «текущий + months».
 * Доход учитывается по самой поздней ожидаемой дате, просроченное — сегодняшним днём.
 * Расход с нескольких счетов уменьшает общую сумму, но не остаток одного из них: хватит ли этих счетов вместе, говорит shared.
 * Отложенное на цели (reserved) не входит ни в суммы, ни в остатки счетов: пополнить счёт просим раньше, чем придётся тронуть накопления.
 */
export const forecast = (state, today, months) => {
  const end = endOfMonth(addMonths(`${monthOf(today)}-01`, months));
  const n = diffDays(today, end) + 1;
  const base = get(state, 'settings')?.base ?? 'USD';
  const rates = ratesOf(state);
  const accounts = list(state, 'account');
  const byId = Object.fromEntries(accounts.map((a) => [a.id, a]));
  const start = balances(state, today);
  const kept = reservedOn(state);
  const delta = Object.fromEntries(accounts.map((a) => [a.id, new Float64Array(n)]));
  const missing = new Set();
  const events = [];
  // Расходы без счёта: уменьшают общую сумму и «доступно», но не остаток какого-то счёта
  const later = new Float64Array(n);
  const unassigned = [];
  const pools = new Map(); // расходы с нескольких счетов: по одной строке на каждый набор счетов
  const toBase = (amount, cur) => {
    const v = convert(amount, cur, base, rates);
    if (v === null) missing.add(rates[cur] ? base : cur);
    return v ?? 0;
  };
  const inAccount = (amount, cur, acc) => {
    const v = convert(amount, cur, acc.currency, rates);
    if (v === null) missing.add(rates[cur] ? acc.currency : cur);
    return v ?? 0;
  };
  const add = (id, date, amount) => { const i = diffDays(today, date); if (i >= 0 && i < n && delta[id]) delta[id][i] += amount; };

  const poolOf = (accs) => ({ accounts: accs, names: [], currency: accs.every((a) => a.currency === accs[0].currency) ? accs[0].currency : base, owed: new Float64Array(n) });
  /** Расход с любого из счетов: с какого, решится при оплате, поэтому остаток каждого не меняется. days — на сколько дней он размазан. */
  const share = (accs, name, from, amount, cur, days = 1) => {
    const key = accs.map((a) => a.id).sort().join('|');
    if (!pools.has(key)) pools.set(key, poolOf(accs));
    const pool = pools.get(key);
    const v = inAccount(amount, cur, pool);
    const value = toBase(v, pool.currency);
    if (!pool.names.includes(name)) pool.names.push(name);
    for (let i = diffDays(today, from), left = days; left > 0; i++, left--) pool.owed[i] += v / days;
    return value;
  };

  // Уже внесённые операции с будущей датой
  for (const tx of list(state, 'tx')) {
    if (tx.date <= today || tx.date > end || !byId[tx.accountId]) continue;
    for (const [id, d] of effects(state, tx)) add(id, tx.date, d);
    const v = toBase(tx.amount, byId[tx.accountId].currency);
    const got = tx.kind === 'transfer' && byId[tx.toAccountId] ? toBase(tx.toAmount, byId[tx.toAccountId].currency) : 0;
    const [payer, paid] = feeDebit(state, tx) ?? [];
    const fee = byId[payer] ? toBase(-paid, byId[payer].currency) : 0;
    events.push({ date: tx.date, kind: tx.kind, name: tx.note || tx.category || 'Перевод', value: tx.kind === 'transfer' ? v - got + fee : v, amount: tx.amount, currency: byId[tx.accountId].currency, txId: tx.id });
  }

  for (const p of pending(state, today, end)) {
    if (p.when > end) continue;
    const { rule } = p;
    const accs = payers(state, rule);
    const [acc] = accs;
    const ev = { date: p.when, kind: rule.kind, name: ruleTitle(state, rule), amount: p.amount, currency: rule.currency, late: p.late, ruleId: rule.id, ...(p.people && { people: p.approx ? fitPeople(p.people, amountAt(rule, p.date), p.amount) : p.people }), ...(p.approx && { approx: true }) };
    for (const c of p.missing ?? []) missing.add(c);
    if (paidLater(rule)) {
      ev.value = toBase(p.amount, rule.currency);
      later[diffDays(today, p.when)] += ev.value;
      unassigned.push(ev);
    } else if (accs.length > 1) {
      ev.value = share(accs, ev.name, p.when, p.amount, rule.currency);
    } else if (rule.kind === 'transfer') {
      const to = byId[rule.toAccountId];
      const out = inAccount(p.amount, rule.currency, acc);
      const got = inAccount(p.amount, rule.currency, to) * (1 - (rule.loss || 0) / 100);
      add(acc.id, p.when, -out);
      add(to.id, p.when, got);
      ev.value = toBase(out, acc.currency) - toBase(got, to.currency);
    } else {
      const v = inAccount(p.amount, rule.currency, acc);
      add(acc.id, p.when, rule.kind === 'income' ? v : -v);
      ev.value = toBase(v, acc.currency);
    }
    events.push(ev);
  }

  for (const rule of list(state, 'rule')) {
    if (rule.freq !== 'budget' || rule.paused || !hasAccounts(state, rule)) continue;
    const accs = payers(state, rule);
    const [acc] = accs;
    for (let m = 0; m <= months; m++) {
      const month = monthOf(addMonths(`${monthOf(today)}-01`, m));
      const b = budgetMonth(state, rule, month, today);
      for (const c of b?.missing ?? []) missing.add(c);
      if (!b || b.open <= 0 || b.to < today) continue;
      const from = maxDate(b.from, today);
      const days = diffDays(from, b.to) + 1;
      const ev = { date: b.to, from, spread: true, kind: 'expense', name: ruleTitle(state, rule), amount: b.open, currency: rule.currency, ruleId: rule.id };
      if (accs.length > 1) {
        ev.value = share(accs, ev.name, from, b.open, rule.currency, days);
      } else if (acc) {
        const v = inAccount(b.open, rule.currency, acc);
        for (let i = 0; i < days; i++) add(acc.id, addDays(from, i), -v / days);
        ev.value = toBase(v, acc.currency);
      } else {
        ev.value = toBase(b.open, rule.currency);
        for (let i = 0; i < days; i++) later[diffDays(today, from) + i] += ev.value / days;
        unassigned.push({ ...ev, date: from });
      }
      events.push(ev);
    }
  }

  const dates = Array.from({ length: n }, (_, i) => addDays(today, i));
  const total = new Array(n).fill(0);
  const free = new Array(n).fill(0);
  const perAccount = {};
  let startTotal = 0;
  let startFree = 0;
  let reserved = 0;
  for (const acc of accounts) {
    const own = start[acc.id] - (kept[acc.id] ?? 0);
    const s0 = toBase(own, acc.currency);
    reserved += toBase(kept[acc.id] ?? 0, acc.currency);
    startTotal += s0;
    if (isFree(acc)) startFree += s0;
    const series = new Array(n);
    let b = own;
    for (let i = 0; i < n; i++) {
      b += delta[acc.id][i];
      series[i] = b;
      const v = toBase(b, acc.currency);
      total[i] += v;
      if (isFree(acc)) free[i] += v;
    }
    perAccount[acc.id] = { series, reserved: kept[acc.id] ?? 0, topups: topups(series, dates) };
  }

  // Хватит ли наборов счетов. Меньший набор первым: его расходы лежат и на большем, а о чём он уже попросил, второй раз не просим
  // Наборы, у которых есть общий счёт, проверяем ещё и вместе: иначе одни и те же деньги засчитались бы обоим
  const sets = [...pools.values()];
  for (let i = 1; i < sets.length && sets.length < 50; i++) for (const x of sets.slice(0, i)) {
    const accs = accounts.filter((a) => x.accounts.includes(a) || sets[i].accounts.includes(a));
    if (accs.length === x.accounts.length + sets[i].accounts.length || sets.some((s) => s.accounts.length === accs.length && accs.every((a) => s.accounts.includes(a)))) continue;
    sets.push(poolOf(accs));
  }
  const shared = [];
  const ofPools = [0, 0, 0].map(() => new Float64Array(n)); // нарастающим итогом: расходы всех наборов, расходы со свободных счетов, пополнения свободных
  for (const pool of sets.sort((a, b) => a.accounts.length - b.accounts.length)) {
    const { currency } = pool;
    const inside = (x) => x.accounts.every((a) => pool.accounts.includes(a));
    const smaller = shared.filter(inside);
    const loads = [pool, ...smaller].map((x) => (x.currency === currency ? x.owed : x.owed.map((v) => inAccount(v, x.currency, pool))));
    const names = [...new Set([pool, ...smaller].flatMap((x) => x.names))];
    const live = pool.accounts.filter((a) => a.access !== 'blocked');
    let spent = 0;
    const series = dates.map((_, i) => {
      spent += loads.reduce((s, x) => s + x[i], 0);
      // Счёт в минусе другим не помогает, о нём самом говорит его topups
      return live.reduce((s, a) => s + inAccount(Math.max(0, perAccount[a.id].series[i]), a.currency, pool), -spent);
    });
    const asked = smaller.flatMap((x) => x.topups.map((t) => ({ date: t.date, amount: inAccount(t.amount, x.currency, pool) })));
    const plan = topups(series.map((v, i) => asked.reduce((s, t) => (t.date <= dates[i] ? s + t.amount : s), v)), dates);
    shared.push({ accounts: pool.accounts, to: live[0] ?? pool.accounts[0], names, currency, owed: pool.owed, topups: plan });
    const open = pool.accounts.some(isFree);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += toBase(pool.owed[i], currency);
      ofPools[0][i] += sum;
      if (!open) continue;
      ofPools[1][i] += sum;
      ofPools[2][i] += plan.reduce((s, t) => (t.date <= dates[i] ? s + toBase(t.amount, currency) : s), 0);
    }
  }

  let owed = 0;
  const short = new Float64Array(n); // сколько не хватает именно из-за расходов без счёта, сверх нехватки на самих счетах и их наборах
  for (let i = 0; i < n; i++) {
    owed += later[i];
    short[i] = owed > 0 ? Math.min(owed, Math.max(0, owed + ofPools[1][i] - Math.max(0, free[i]) - ofPools[2][i])) : 0;
    total[i] -= owed + ofPools[0][i]; free[i] -= owed + ofPools[1][i];
  }

  const monthRows = [];
  for (let m = 0; m <= months; m++) {
    const month = monthOf(addMonths(`${monthOf(today)}-01`, m));
    const ev = events.filter((e) => monthOf(e.date) === month).sort((a, b) => (a.date < b.date ? -1 : 1));
    const add = (es) => es.reduce((s, e) => s + e.value, 0);
    const sum = (k) => add(ev.filter((e) => e.kind === k));
    const last = diffDays(today, endOfMonth(`${month}-01`));
    monthRows.push({ month, income: sum('income'), expense: sum('expense'), approx: add(ev.filter((e) => e.approx)), loss: sum('transfer'), end: total[last], endFree: free[last], events: ev });
  }
  return { base, dates, total, free, startTotal, startFree, reserved, accounts: perAccount, months: monthRows, missing: [...missing], unassigned: byMonth(unassigned), shared: shared.map(({ owed: _, ...x }) => x), lack: firstLack(short, dates) };
};

/** События прогноза по дате. Для недель бюджет делится по дням: иначе весь он достался бы последней неделе месяца. */
export const planEvents = (state, today, months, by) => forecast(state, today, months).months.flatMap((m) => m.events).flatMap((e) => {
  if (by !== 'week' || !e.spread) return [e];
  const days = diffDays(e.from, e.date) + 1;
  const out = [];
  for (let from = e.from; from <= e.date; from = addDays(weekOf(from), 7)) {
    const last = addDays(weekOf(from), 6);
    const date = last < e.date ? last : e.date;
    out.push({ ...e, from, date, amount: (e.amount * (diffDays(from, date) + 1)) / days });
  }
  return out;
}).sort((a, b) => a.date.localeCompare(b.date));

/**
 * Уже оплаченное по плану, место которого в плане — с from по to. Платёж стоит там, где его ждали: в плановой дате, а оплаченный позже — в дне оплаты
 * (до него он стоял сегодняшним днём). Поэтому оплата не переносит запись в другой месяц, и «оплачено» с «осталось» дают весь план месяца.
 * date — место в плане, paidOn — день оплаты. Траты из бюджета — одной строкой на бюджет за месяц или неделю (by), spread. Операций не из плана здесь нет.
 */
export const paidEvents = (state, today, from, to, by = 'month') => {
  const rates = ratesOf(state);
  const keyOf = budgetPicker(state);
  const budgets = list(state, 'rule').filter((r) => r.kind === 'expense' && r.freq === 'budget').sort(budgetOrder);
  const inside = (e) => e.date >= from && e.date <= to;
  const out = [];
  const spent = {};
  for (const tx of list(state, 'tx')) {
    if (tx.date > today) continue;
    const currency = state.items[tx.accountId]?.currency;
    const rule = get(state, tx.ruleId);
    const e = { date: tx.date, paidOn: tx.date, paid: true, kind: tx.kind, amount: tx.amount, currency };
    if (rule) {
      const planned = isApprox(rule) && rule.freq === 'once' ? rule.start : tx.ruleDate ?? tx.date;
      out.push({ ...e, date: maxDate(planned, tx.date), name: ruleTitle(state, rule), ruleId: rule.id, txId: tx.id, ...(tx.people && { people: tx.people }), ...(tx.partial && { partial: true }) });
    } else if (tx.kind === 'expense' && !tx.ruleId && inside(e)) {
      const key = keyOf(tx, tx.date);
      const budget = budgets.find((r) => budgetKey(r) === key && budgetOn(r, tx.date));
      if (!budget) continue;
      const v = currency ? convert(tx.amount, currency, budget.currency, rates) : null; // нет курса — строка в своей валюте, о ней скажет missing
      const own = v === null ? currency : budget.currency;
      const x = spent[`${budget.id}|${own}|${by === 'week' ? weekOf(tx.date) : monthOf(tx.date)}`] ??= { ...e, amount: 0, currency: own, spread: true, name: ruleTitle(state, budget), ruleId: budget.id };
      x.amount += v ?? tx.amount;
      x.date = x.paidOn = maxDate(x.date, tx.date);
    }
  }
  return [...out.filter(inside), ...Object.values(spent)].sort((a, b) => a.paidOn.localeCompare(b.paidOn));
};

/** Сложение записей [{ kind, amount, currency }] по видам в валюте cur. Запись без суммы (срок, напоминание) или без валюты (счёт удалён) пропускается. */
const adder = (state, cur) => {
  const rates = ratesOf(state);
  const missing = new Set();
  return { missing, zero: () => ({ income: 0, expense: 0, transfer: 0 }), add: (g, e) => {
    if (e.amount === undefined || !e.currency) return;
    const v = convert(e.amount, e.currency, cur, rates);
    if (v === null) missing.add(rates[e.currency] ? cur : e.currency); else g[e.kind] += v;
  } };
};
const baseOf = (state) => get(state, 'settings')?.base ?? 'USD';
/**
 * Записи по неделям или месяцам: { base, missing, groups: [{ key — первый день, list, income, expense, transfer }] }, суммы в валюте итогов по сегодняшнему курсу.
 * entries — [{ date, kind, amount, currency, paid }], группы идут в порядке записей. Оплаченное (paid) складывается отдельно, в paid группы.
 */
export const periods = (state, entries, by) => {
  const base = baseOf(state);
  const { missing, zero, add } = adder(state, base);
  const groups = new Map();
  for (const e of entries) {
    const key = by === 'week' ? weekOf(e.date) : `${monthOf(e.date)}-01`;
    if (!groups.has(key)) groups.set(key, { key, list: [], ...zero() });
    const g = groups.get(key);
    g.list.push(e);
    add(e.paid ? g.paid ??= zero() : g, e);
  }
  return { base, missing: [...missing], groups: [...groups.values()] };
};
/** Сумма всего списка. Валюта у записей одна — сумма точная в ней (exact), разные — в валюте итогов по сегодняшнему курсу. n — у скольких записей есть сумма, lost — сколько из них не сложить: счёт удалён, валюта неизвестна. */
export const totals = (state, entries) => {
  const valued = entries.filter((e) => e.amount !== undefined);
  const used = new Set(valued.map((e) => e.currency).filter(Boolean));
  const exact = used.size === 1;
  const currency = exact ? [...used][0] : baseOf(state);
  const { missing, zero, add } = adder(state, currency);
  const sum = zero();
  for (const e of valued) add(sum, e);
  return { ...sum, currency, exact, missing: [...missing], n: valued.length, lost: valued.filter((e) => !e.currency).length };
};

/** Расходы без счёта по месяцам и валютам: сколько приготовить и к какому дню. */
const byMonth = (events) => {
  const g = {};
  for (const e of events) {
    const x = g[`${monthOf(e.date)}|${e.currency}`] ??= { date: e.date, currency: e.currency, amount: 0, names: [] };
    if (e.date < x.date) x.date = e.date;
    x.amount += e.amount;
    if (e.approx) x.approx = true;
    if (!x.names.includes(e.name)) x.names.push(e.name);
  }
  return Object.values(g).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.currency.localeCompare(b.currency)));
};
/** Каждый счёт в плюсе, а на расходы без счёта денег не хватает: видно только по сумме свободных денег. */
const firstLack = (short, dates) => {
  const i = short.findIndex((v) => v > 0.005);
  return i < 0 ? null : { date: dates[i], amount: Math.max(...short) };
};

/** Когда и сколько завести на счёт, чтобы он не ушёл в минус (по одному пополнению на месяц). */
export const topups = (series, dates) => {
  const out = [];
  let added = 0;
  let i = 0;
  while (i < series.length) {
    const month = monthOf(dates[i]);
    let min = Infinity;
    let first = null;
    for (; i < series.length && monthOf(dates[i]) === month; i++) {
      const v = series[i] + added;
      if (v < -0.005 && !first) first = dates[i];
      if (v < min) min = v;
    }
    if (first) { out.push({ date: first, amount: -min }); added += -min; }
  }
  return out;
};

/** Средние потери по маршрутам переводов. */
export const routeStats = (state) => {
  const g = {};
  for (const t of list(state, 'tx')) {
    if (t.kind !== 'transfer' || t.loss == null || !t.route) continue;
    const a = state.items[t.accountId]?.currency;
    const b = state.items[t.toAccountId]?.currency;
    if (!a || !b) continue;
    const k = `${t.route}|${a}|${b}`;
    g[k] ??= { route: t.route, from: a, to: b, n: 0, sum: 0 };
    g[k].n++;
    g[k].sum += t.loss;
  }
  return Object.values(g).map((x) => ({ ...x, avg: x.sum / x.n })).sort((a, b) => a.avg - b.avg);
};

// ---------- тарифы переводов ----------
/** Тарифы для пары счетов. Привязанные к сервису точнее общих, поэтому идут первыми. */
const routesFor = (state, fromId, toId) => {
  const a = get(state, fromId); const b = get(state, toId);
  if (!a || !b) return [];
  const exact = (r) => !!r.fromServiceId + !!r.toServiceId;
  return list(state, 'route').filter((r) => r.fromCurrency === a.currency && r.toCurrency === b.currency
    && (!r.fromServiceId || r.fromServiceId === a.serviceId) && (!r.toServiceId || r.toServiceId === b.serviceId)).sort((x, y) => exact(y) - exact(x));
};
export const matchRoute = (state, name, fromId, toId) => routesFor(state, fromId, toId).find((r) => r.name === name) ?? null;
export const routeNames = (state) => [...new Set([...routes(state), ...list(state, 'route').map((r) => r.name)])];
/** Цена по тарифу, если со счёта уходит amount. full: false — неизвестна наценка или курс комиссии, настоящая цена выше. */
export const routeCost = (r, amount, rates) => {
  const fixed = r.feeFixed ? convert(r.feeFixed, r.feeCurrency, r.fromCurrency, rates) : 0;
  const kept = Math.max(0, amount - (amount * r.feePct) / 100 - (fixed ?? 0)) * (1 - (r.markupPct ?? 0) / 100);
  return { lost: amount - kept, pct: (1 - kept / amount) * 100, received: convert(kept, r.fromCurrency, r.toCurrency, rates),
    full: fixed !== null && (r.markupPct != null || r.fromCurrency === r.toCurrency) };
};
/** Способы для пары счетов от дешёвого к дорогому: цена по тарифу и средняя по своим переводам (own). Вне пределов суммы — в конце. */
export const offers = (state, fromId, toId, amount) => {
  const a = get(state, fromId); const b = get(state, toId);
  if (!a || !b) return [];
  const rates = ratesOf(state);
  const past = routeStats(state).filter((s) => s.from === a.currency && s.to === b.currency);
  const found = routesFor(state, fromId, toId).map((r) => ({ name: r.name, route: r, ...routeCost(r, amount, rates), own: past.find((s) => s.route === r.name),
    fits: !(amount < r.min) && !(amount > r.max) }));
  const rest = past.filter((s) => !found.some((f) => f.name === s.route)).map((s) => ({ name: s.route, route: null, pct: null, own: s, fits: true }));
  const price = (o) => o.pct ?? o.own.avg;
  return [...found, ...rest].sort((x, y) => y.fits - x.fits || price(x) - price(y));
};
/** Пора проверить снова: по назначенной дате или через reviewDays после прошлой проверки. */
export const reviewDue = (state, item, today) => {
  const again = item.checkAgain ?? (item.checkedOn && addDays(item.checkedOn, get(state, 'settings')?.reviewDays ?? 365));
  return !!again && again <= today;
};
/** 'unconfirmed' — нет источника или даты проверки, 'stale' — пора проверить снова. */
export const checkState = (state, item, today) => {
  if (!item.source || !item.checkedOn) return 'unconfirmed';
  return reviewDue(state, item, today) ? 'stale' : '';
};

// ---------- оплата через обмен ----------
// Две обычные операции: перевод на счёт оплаты и расход с него. Расход помнит свой обмен в exchangeId.
/** Обмен этой оплаты. null, если его нет, удалили или потом перенаправили на другой счёт. */
export const exchangeOf = (state, tx) => {
  const x = tx?.kind === 'expense' && tx.exchangeId ? get(state, tx.exchangeId) : null;
  return x?.kind === 'transfer' && x.toAccountId === tx.accountId ? x : null;
};
/** Оплата удаляется вместе со своим обменом: они внесены одним действием. */
export const removeTx = (state, id, now = Date.now()) => {
  const x = exchangeOf(state, get(state, id));
  return remove(x ? remove(state, x.id, now) : state, id, now);
};
/** Удобнее ли читать курс пары наоборот: «1 480 ARS за 1 USDT», а не «0,0007 USDT за 1 ARS». */
export const flipped = (from, to, rates) => { const fair = convert(1, from, to, rates); return fair !== null && fair < 1; };
/** Курс самой сделки, без отдельной комиссии: { rate, cur, per } — сколько cur за 1 per. null — валюта одна или неизвестна. */
export const dealRate = (sent, from, got, to, rates) => {
  if (!from || !to || from === to || !(sent > 0 && got > 0)) return null;
  const market = convert(1, from, to, rates);
  const flip = market === null ? got < sent : flipped(from, to, rates);
  return flip ? { rate: sent / got, cur: from, per: to } : { rate: got / sent, cur: to, per: from };
};

// ---------- будущее уходит в план ----------
// Операция — то, что уже случилось. Операция с будущей датой становится разовой записью плана.
/** Чего нет среди полей плана: ждёт оплаты в rule.draft и подставляется в операцию. */
const DRAFT = ['origin', 'proof', 'declarationIds', 'withheld', 'taxRates', 'route', 'fee', 'feeCurrency', 'feeAccountId'];
export const draftOf = (tx, keys = DRAFT) => {
  const kept = Object.fromEntries(keys.filter((k) => tx[k] !== undefined).map((k) => [k, tx[k]]));
  return Object.keys(kept).length ? { draft: kept } : {};
};
/** Действующий бюджет или лимит группы, который уменьшит эта трата: { category, groupId, date }. */
export const budgetFor = (state, tx) => {
  const key = budgetPicker(state)(tx, tx.date);
  return list(state, 'rule').find((r) => r.kind === 'expense' && r.freq === 'budget' && budgetOn(r, tx.date) && budgetKey(r) === key);
};
/** Операции, внесённые будущей датой. Строки выписки остаются как есть: их дал банк. Без счёта валюта неизвестна, такие переносить некуда. */
export const aheadTxs = (state, today) => list(state, 'tx').filter((t) => t.date > today && !t.docId && get(state, t.accountId) && (t.kind !== 'transfer' || get(state, t.toAccountId)))
  .sort((a, b) => a.date.localeCompare(b.date));
/** Запись плана, в которую перейдёт операция. id вычисляется: два устройства, перенёсшие одно и то же, не создадут двух записей. */
export const planId = (state, tx) => {
  const rule = tx.ruleId && get(state, tx.ruleId);
  return rule && (rule.freq === 'once' || isApprox(rule)) ? rule.id : `plan-${tx.id}`;
};
/**
 * Переносит операцию с будущей датой в план. Самой операции в состоянии может ещё не быть: её только что ввели.
 * Документы, условия, заметки и напоминания переходят вместе с ней.
 */
export const toPlan = (state, tx, now = Date.now()) => {
  const rule = tx.ruleId && get(state, tx.ruleId);
  const id = planId(state, tx);
  let next = state;
  // Трата по примерной записи просто возвращается в её остаток
  if (!isApprox(rule)) {
    const { currency } = get(state, tx.accountId);
    const own = { id, type: 'rule', kind: tx.kind, name: rule?.name || tx.note || tx.category || { income: 'Доход', expense: 'Расход', transfer: 'Перевод' }[tx.kind], amount: tx.amount, currency, accountId: tx.accountId, freq: 'once', interval: 1, start: tx.date, ...draftOf(tx) };
    if (tx.category) own.category = tx.category;
    const groupId = tx.kind !== 'transfer' && (tx.groupId ?? rule?.groupId);
    if (groupId) own.groupId = groupId;
    const people = peopleOf(state, tx);
    if (people) own.people = people;
    if (tx.kind === 'expense' && (tx.ruleId ? tx.inBudget : budgetFor(state, tx))) own.inBudget = true;
    if (tx.kind === 'transfer') {
      const fair = convert(tx.amount, currency, get(state, tx.toAccountId).currency, ratesOf(state));
      own.toAccountId = tx.toAccountId;
      own.loss = fair ? Math.round(Math.min(99, Math.max(0, (1 - tx.toAmount / fair) * 100)) * 1e6) / 1e6 : 0;
      // Курс, о котором договорились: при оплате «Пришло» посчитается по нему, а не по курсу того дня. Без loss сумму подставило приложение
      if (tx.loss !== undefined || !fair) own.draft = { ...own.draft, accountId: tx.accountId, toAccountId: tx.toAccountId, amount: tx.amount, toAmount: tx.toAmount, loss: own.loss };
    }
    if (rule?.freq === 'once') { // та же разовая запись, но с новой датой и суммой
      const { paused, end, skips, from, index, inBudget, draft, accountIds, ...kept } = rule;
      next = put(next, { ...kept, ...own }, now);
    } else {
      // Это событие расписания заменяет отдельная запись, остальные даты остаются
      if (rule && tx.ruleDate) next = put(next, { ...rule, skips: [...new Set([...(rule.skips ?? []), tx.ruleDate])] }, now);
      next = put(next, own, now);
    }
  }
  if (!get(state, tx.id)) return next;
  for (const { txId, ...i } of ['doc', 'term', 'note', 'reminder'].flatMap((t) => list(next, t)).filter((i) => i.txId === tx.id)) next = put(next, { ...i, ruleId: id }, now);
  return remove(next, tx.id, now);
};
/** Сколько придёт за amount по курсу, вписанному заранее. undefined — его не было или счета, валюту или потери в плане потом изменили. */
export const agreedGot = (state, rule, amount) => {
  const { draft: d } = rule;
  const same = d?.toAmount > 0 && d.amount > 0 && ['accountId', 'toAccountId', 'loss'].every((k) => d[k] === rule[k]) && get(state, rule.accountId)?.currency === rule.currency;
  return same ? d.toAmount * (amount / d.amount) : undefined;
};
/** Переносит всё сразу. */
export const planAhead = (state, today, now = Date.now()) => aheadTxs(state, today).reduce((s, t) => toPlan(s, t, now), state);

/**
 * Связывает три числа обмена: отдал × курс = получил. changed — что только что ввели, typed — введённое руками раньше.
 * Пока «отдал» и «получил» не введены, обмен ровно на сумму оплаты pay, без сдачи. Посчитанное не округлено.
 */
export const solveExchange = ({ sent, rate, got, pay }, changed, typed = []) => {
  const ok = (v) => v > 0;
  const has = (k, v) => ok(v) && (changed === k || typed.includes(k));
  const s = has('sent', sent); const g = has('got', got);
  if (s && g && (changed !== 'rate' || !ok(rate))) return { sent, got, rate: got / sent };
  if (s) return { sent, rate, got: ok(rate) ? sent * rate : NaN };
  const need = g ? got : pay;
  return { got: need, rate, sent: ok(rate) && ok(need) ? need / rate : NaN };
};

/**
 * Перевод, которым записывается обмен перед оплатой. prev — его прежняя запись: незнакомые поля остаются, комиссия — пока счёт отправки тот же.
 * Потери считаются по курсу на момент записи и заново — только если изменились суммы или счета. toCurrency нужна отдельно: счёта оплаты может ещё не быть.
 */
export const exchangeTx = (state, prev, { id, date, accountId, toAccountId, toCurrency, amount, toAmount, route }) => {
  const { loss, routeId, fee, feeCurrency, feeAccountId, ...rest } = prev ?? {};
  const sameFrom = prev?.accountId === accountId;
  const sameWay = sameFrom && prev.toAccountId === toAccountId;
  const out = { ...rest, id: prev?.id ?? id, type: 'tx', kind: 'transfer', date, accountId, toAccountId, amount, toAmount, route };
  if (sameFrom && fee) Object.assign(out, { fee, ...(feeCurrency && { feeCurrency }), ...(feeAccountId && { feeAccountId }) });
  const tariff = sameWay && prev.route === route ? routeId : matchRoute(state, route, accountId, toAccountId)?.id;
  if (tariff) out.routeId = tariff;
  const rates = ratesOf(state);
  const from = get(state, accountId)?.currency;
  const now = sameWay && prev.amount === amount && prev.toAmount === toAmount ? loss
    : from && toCurrency ? transferLoss(amount, from, toAmount, toCurrency, rates, out.fee ? convert(out.fee, out.feeCurrency ?? from, from, rates) : 0) : null;
  if (now != null) out.loss = now;
  return out;
};

// ---------- числа ----------
/** «1 234,56», «1.234,56», «1,234.56». Одиночный разделитель с тремя цифрами после («1.500») — тысячи. */
export const parseNum = (s, { thousands = true } = {}) => {
  let t = String(s ?? '').replace(/[\s\u00a0\u202f']/g, '');
  if (!/^-?[\d.,]+$/.test(t)) return NaN;
  const dot = t.lastIndexOf('.');
  const com = t.lastIndexOf(',');
  if (dot >= 0 && com >= 0) {
    const [th, dec] = dot > com ? [',', '.'] : ['.', ','];
    t = t.split(th).join('').replace(dec, '.');
  } else if (thousands && /^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else t = t.replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
};

/** Ячейка таблицы. Ведущие = + - @ экранируются, чтобы таблица не приняла текст за формулу. */
export const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+@-]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (state) => {
  const name = (id) => state.items[id]?.name ?? '';
  const cur = (id) => state.items[id]?.currency ?? '';
  const rows = [['date', 'kind', 'account', 'amount', 'currency', 'to_account', 'to_amount', 'to_currency', 'category', 'route', 'loss_pct', 'note', 'fee', 'fee_currency', 'adjustment', 'group', 'people']];
  const of = grouper(state);
  for (const t of list(state, 'tx').sort((a, b) => (a.date < b.date ? -1 : 1))) {
    rows.push([t.date, t.kind, name(t.accountId), t.amount, cur(t.accountId), name(t.toAccountId), t.toAmount, cur(t.toAccountId), t.category, t.route, t.loss?.toFixed(2), t.note, t.fee, t.fee ? t.feeCurrency ?? cur(t.accountId) : '', t.adjust ? 'yes' : '', groupName(state, of(t)), forWhom(state, t)]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
};

// ---------- кто что видит и риски ----------
const acts = (i, on) => !(i.from > on) && !(i.to < on);
/** Страны, которым могут передать данные: действующие резидентства и гражданство США (FATCA смотрит на него). */
export const residencies = (state, today) => list(state, 'status').filter((s) => s.kind === 'residency' && acts(s, today)).map((s) => s.country);
/**
 * Какая страна получает данные о каком счёте. rows: { account, service, to, law, state, known, current }.
 *   state    состояние правила; 'home' — счёт в самой стране; 'unknown' — правила нет, это не значит «не передаётся»
 *   known    указана ли страна в анкете сервиса, null — анкета не внесена
 *   current  действует ли резидентство сейчас
 * blind — счета, у которых страна не указана.
 */
export const visibility = (state, today) => {
  const mine = [...new Set([...residencies(state, today), ...list(state, 'status').filter((s) => s.kind === 'citizenship' && s.country === 'US' && acts(s, today)).map((s) => s.country)])];
  const rules = list(state, 'law').filter((l) => l.kind === 'exchange' && acts(l, today));
  const rows = []; const blind = [];
  for (const account of list(state, 'account')) {
    const service = get(state, account.serviceId);
    if (!service?.country) { blind.push(account); continue; }
    const told = service.residencies?.length ? service.residencies : null;
    for (const to of new Set([...mine, ...(told ?? [])])) {
      const row = { account, service, to, known: told && told.includes(to), current: mine.includes(to) };
      const found = to === service.country ? [] : rules.filter((l) => l.country === service.country && l.toCountry === to);
      if (found.length) rows.push(...found.map((law) => ({ ...row, law, state: law.state })));
      else rows.push({ ...row, state: to === service.country ? 'home' : 'unknown' });
    }
  }
  return { rows, blind };
};
/** Сколько отправлено переводами в счёт лимита за текущий день, месяц или год. used: null — для одной из валют нет курса. */
export const limitUse = (state, law, today) => {
  const start = { day: today, month: `${today.slice(0, 7)}-01`, year: `${today.slice(0, 4)}-01-01` }[law.period];
  const rates = ratesOf(state);
  let used = 0;
  for (const t of list(state, 'tx')) {
    if (t.kind !== 'transfer' || t.date < start || t.date > today) continue;
    const acc = state.items[t.accountId];
    if (law.serviceId && acc?.serviceId !== law.serviceId) continue;
    if (law.routeId && t.routeId !== law.routeId) continue;
    if (law.country && get(state, acc?.serviceId)?.country !== law.country) continue;
    const x = acc?.currency ? convert(t.amount, acc.currency, law.currency, rates) : null;
    if (x === null) return { used: null, pct: null };
    used += x;
  }
  return { used, pct: (used / law.amount) * 100 };
};
/** Причины, по которым счёт могут ограничить или деньги окажутся недоступны. Вероятность не оценивается. */
export const risks = (state, today) => {
  const set = { docsDays: 60, sharePct: 50, ...get(state, 'settings') };
  const rates = ratesOf(state);
  const out = [];
  const now = residencies(state, today);
  const accounts = list(state, 'account');
  for (const p of pending(state, today, addDays(today, 31))) {
    const all = payers(state, p.rule);
    const from = all.every((a) => a.access === 'blocked') ? all[0] : null; // с другого из счетов заплатить можно
    const to = p.rule.kind === 'transfer' ? get(state, p.rule.toAccountId) : null;
    const account = [from, to].find((a) => a?.access === 'blocked');
    if (account) out.push({ kind: 'blocked', account, rule: p.rule, date: p.date });
  }
  for (const law of list(state, 'law').filter((l) => l.kind === 'limit' && acts(l, today))) {
    const { used, pct } = limitUse(state, law, today);
    if (pct === null) out.push({ kind: 'norate', law });
    else if (pct >= 80) out.push({ kind: pct > 100 ? 'over' : 'near', law, used, pct });
  }
  const bal = balances(state, today);
  const worth = (a) => Math.max(0, convert(bal[a.id], a.currency, 'USD', rates) ?? 0);
  const total = accounts.reduce((s, a) => s + worth(a), 0);
  for (const service of list(state, 'service')) {
    const own = accounts.filter((a) => a.serviceId === service.id);
    if (!own.length) continue;
    if (service.docsUntil <= addDays(today, set.docsDays)) out.push({ kind: service.docsUntil < today ? 'expired' : 'docs', service, date: service.docsUntil });
    const told = service.residencies ?? [];
    const extra = told.filter((c) => !now.includes(c)); const missing = now.filter((c) => !told.includes(c));
    if (now.length && told.length && (extra.length || missing.length)) out.push({ kind: 'residency', service, extra, missing });
    const pct = total ? (own.reduce((s, a) => s + worth(a), 0) / total) * 100 : 0;
    if (own.length < accounts.length && pct > set.sharePct && service.kind !== 'cash' && service.kind !== 'wallet') out.push({ kind: 'share', service, pct });
  }
  for (const account of accounts) {
    const proof = openingState(state, account);
    if (account.opening > 0 && proof !== 'proved') out.push({ kind: 'opening', account, legal: proof === 'legal' });
  }
  const year = addDays(today, -365);
  const bare = list(state, 'tx').filter((t) => isIncome(t) && !t.proof && t.date > year && t.date <= today);
  for (const account of accounts) { const n = bare.filter((t) => t.accountId === account.id).length; if (n) out.push({ kind: 'income', account, n }); }
  return out;
};
