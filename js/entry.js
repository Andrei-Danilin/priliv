// Из полей формы — запись операции или плана. Всё, что здесь считается, не зависит от экрана. Без DOM и сети.
import * as D from './domain.js';
import { carry, webUrl } from './schema.js';
import { tidy, num, pct } from './format.js';
import { readRepeat, repeatRule } from './repeat.js';

const positive = (s, what = 'сумму') => { const v = D.parseNum(s); if (!(v > 0)) throw new Error(`Введи ${what} больше нуля`); return v; };
const needAccount = (id) => { if (!id) throw new Error('Выбери счёт'); };
// Поля, которыми управляет форма. Остальные поля записи правка не трогает.
const TX_FORM = 'kind date accountId amount note category toAccountId toAmount route routeId loss fee feeCurrency feeAccountId exchangeId origin proof declarationIds withheld taxRates ruleId ruleDate inBudget adjust groupId people'.split(' ');
const RULE_FORM = 'kind name amount currency accountId toAccountId freq interval start end from paused category delay loss index url note accountIds approx inBudget byGroup groupId people'.split(' ');

// ---------- для кого ----------
/** Как поделена сумма: each — всем поровну, own — у каждого своя доля, all — одна на всех. */
export const shareMode = (people, amount) => {
  if (!people.some((p) => p.amount)) return people.length > 1 ? 'all' : 'each';
  return people.length > 1 && people.every((p) => p.amount === people[0].amount) && D.near(people[0].amount * people.length, amount) ? 'each' : 'own';
};
/** Сумма всей записи и её люди. amount — число в поле суммы: при each это доля одного, own — доли в том же порядке, что ids. */
export const sharePeople = ({ ids, mode, amount, own = [] }) => {
  if (!ids.length) return { total: amount };
  if (mode === 'own') return { total: amount, people: ids.map((id, i) => ({ id, amount: own[i] })) };
  if (ids.length < 2 || mode === 'all') return { total: amount, people: ids.map((id) => ({ id })) };
  return { total: Math.round(amount * ids.length * 1e8) / 1e8, people: ids.map((id) => ({ id, ...(amount > 0 && { amount }) })) };
};
/** Платят не за всех, кого ждёт план: доли остальных остаются в нём. due — люди события плана. */
export const leftOut = (due, people) => (people?.length && due?.some((p) => p.amount) ? due.filter((p) => !people.some((x) => x.id === p.id)).map((p) => p.id) : []);

// ---------- операция ----------
/** Число в поле без округления: нетронутое поле не должно менять запись. */
export const exact = (x) => (x ? String(x).replace('.', ',') : '');
const readNum = (s, was, what) => {
  if (s === exact(was)) return was;
  const x = s.trim() ? D.parseNum(s, { thousands: false }) : 0;
  if (!(x >= 0)) throw new Error(`${what}: введи число`);
  return x || undefined;
};

/** Декларации в том порядке, в котором форма показывает их отметки (law0, law1…). */
export const taxLaws = (state) => D.list(state, 'law').filter((l) => l.kind === 'declaration').sort((a, b) => a.name.localeCompare(b.name));
/** Валюты, в которых подают декларации: на каждую в форме поле курса. */
export const taxCurrencies = (laws) => [...new Set(laws.map((l) => l.currency).filter(Boolean))];

/** Будущее уходит в план. Строка выписки остаётся операцией: её дату дал банк. */
export const isAhead = (v, tx, today) => v.date > today && !tx?.docId;

/** Откуда списана отдельная комиссия: '' — счёт отправки, 'a:id' — другой счёт, 'c:SOL' — счёт неизвестен. */
export const feeSource = (t, currencyOf) => (t.feeAccountId ? `a:${t.feeAccountId}` : t.feeCurrency && t.feeCurrency !== currencyOf(t.accountId) ? `c:${t.feeCurrency}` : '');
/** Поля комиссии для записи; inSent — она же в валюте отправки, null без курса. t — запись, с которой открыта форма. */
export const readFee = (state, t, v, currencyOf) => {
  const feeFrom = feeSource(t, currencyOf);
  const fee = v.fee === exact(t.fee) ? t.fee : v.fee.trim() ? D.parseNum(v.fee) : 0;
  if (!fee) return { inSent: Number.isNaN(fee) ? null : 0, fields: {}, bad: Number.isNaN(fee) };
  const own = currencyOf(v.accountId);
  const id = v.feeFrom.startsWith('a:') ? v.feeFrom.slice(2) : '';
  const c = v.feeFrom === feeFrom && feeFrom ? t.feeCurrency ?? currencyOf(id) : id ? currencyOf(id) : v.feeFrom.slice(2) || own;
  const fields = { fee, ...(c && c !== own && { feeCurrency: c }), ...(id && id !== v.accountId && { feeAccountId: id }) };
  return { inSent: c && own ? D.convert(fee, c, own, D.ratesOf(state)) : null, fields, bad: !(fee > 0) };
};

/** Отправлено, сколько вышло бы по курсу и сколько пришло. Пустое «Пришло» — по курсу, null — курса нет или счёт удалён. */
export const transferSums = (v, currencyOf, rates) => {
  const sent = D.parseNum(v.amount);
  const known = currencyOf(v.accountId) && currencyOf(v.toAccountId); // у удалённого счёта валюта неизвестна
  const fair = sent > 0 && known ? D.convert(sent, currencyOf(v.accountId), currencyOf(v.toAccountId), rates) : null;
  return { sent, fair, got: v.toAmount?.trim() ? D.parseNum(v.toAmount) : fair };
};
/** Строка о потерях под суммами перевода. */
export const lossText = (state, t, v, currencyOf) => {
  const rates = D.ratesOf(state);
  const { sent, fair, got } = transferSums(v, currencyOf, rates);
  const { inSent } = readFee(state, t, v, currencyOf);
  const [a, b] = [currencyOf(v.accountId), currencyOf(v.toAccountId)];
  if (!(sent > 0)) return '';
  if (!a || !b) return 'Счёт удалён, поэтому потери не пересчитать.';
  if (fair === null) return 'Нет курса для этой пары, впиши полученную сумму.';
  if (!v.toAmount?.trim()) return 'Если оставить пустым, запишется сумма по курсу.';
  if (inSent === null) return 'Нет курса для комиссии, поэтому потери не посчитать.';
  if (!(got > 0)) return '';
  const l = D.transferLoss(sent, a, got, b, rates, inSent);
  return l >= 0 ? `Потери ${pct(l)}, это ${num(D.convert(sent + inSent, a, b, rates) - got)} ${b}` : `Выгоднее курса на ${pct(-l)}`;
};

/**
 * Запись операции из полей формы. tx — прежняя запись, если её правят, t — то, с чем форму открыли: она же, заготовка или событие плана.
 * accountId — счёт операции, currencyOf(id) — валюта счёта: счёт наличных может появиться только вместе с операцией.
 */
export const readTx = ({ state, tx, t, v, id, accountId, today, currencyOf }) => {
  if (!v.date) throw new Error('Укажи дату');
  if (!v.kind) throw new Error('Выбери: расход, перевод или доход');
  if (isAhead(v, tx, today) && D.isApprox(D.get(state, t.ruleId))) throw new Error('Эта трата уже в плане как примерная. Запиши её, когда оплатишь');
  needAccount(v.accountId);
  if (v.kind === 'transfer') needAccount(v.toAccountId);
  const amount = positive(v.amount);
  const rates = D.ratesOf(state);
  const laws = taxLaws(state);
  const next = { ...carry(tx, TX_FORM, v.kind), id, type: 'tx', kind: v.kind, date: v.date, accountId, amount };
  if (v.note.trim()) next.note = v.note.trim();
  if (t.ruleId) { next.ruleId = t.ruleId; next.ruleDate = t.ruleDate; }
  if (!tx && t.docId) next.docId = t.docId; // операция из строки выписки помнит, откуда она
  if (v.adjust && v.kind !== 'transfer') next.adjust = true;
  if (v.kind === 'expense') next.category = v.category || (next.adjust ? D.ADJUST : 'Другое');
  if (tx?.adjust && !next.adjust && next.category === D.ADJUST) throw new Error('Выбери категорию этого расхода');
  if (v.kind === 'expense' && t.inBudget) next.inBudget = true;
  if (v.kind !== 'transfer' && v.groupId) next.groupId = v.groupId;
  if (v.kind !== 'transfer' && v.people) next.people = v.people;
  if (v.partial && isAhead(v, tx, today)) throw new Error('Оплату не за всех запиши в тот день, когда она пройдёт');
  if (v.partial) next.partial = true;
  if (!next.people) delete next.partial; // оплачено за всех
  if (v.kind === 'income') {
    if (v.origin) next.origin = v.origin;
    if (v.proof.trim()) next.proof = v.proof.trim();
    const ids = [...(t.declarationIds ?? []).filter((id) => !laws.some((l) => l.id === id)), ...laws.filter((_, i) => v[`law${i}`]).map((l) => l.id)];
    if (ids.length) next.declarationIds = ids;
    const withheld = v.withheld === exact(t.withheld) ? t.withheld : v.withheld.trim() ? D.parseNum(v.withheld) : 0;
    if (withheld !== undefined && !(withheld >= 0)) throw new Error('Удержанный налог: введи число');
    if (withheld) next.withheld = withheld;
    const fx = { ...t.taxRates };
    for (const c of taxCurrencies(laws)) { const x = readNum(v[`fx_${c}`], t.taxRates?.[c], `Курс ${c}`); if (x) fx[c] = x; else delete fx[c]; }
    if (Object.keys(fx).length) next.taxRates = fx;
  }
  if (v.kind === 'transfer') {
    if (v.toAccountId === v.accountId) throw new Error('Выбери два разных счёта');
    const { got } = transferSums(v, currencyOf, rates);
    if (!(got > 0)) throw new Error('Введи, сколько пришло');
    next.toAccountId = v.toAccountId;
    // Введённое записывается как есть, посчитанное по курсу округляется
    next.toAmount = v.toAmount.trim() ? Math.round(got * 1e8) / 1e8 : tidy(got);
    if (v.route) next.route = v.route;
    const { inSent, fields, bad } = readFee(state, t, v, currencyOf);
    if (bad) throw new Error('Комиссия: введи число больше нуля');
    Object.assign(next, fields);
    // Тариф подбирается заново, только если сменился способ или счета
    const kept = tx && tx.route === next.route && tx.accountId === v.accountId && tx.toAccountId === v.toAccountId;
    const routeId = kept ? tx.routeId : D.matchRoute(state, v.route, v.accountId, v.toAccountId)?.id;
    if (routeId) next.routeId = routeId;
    // Потери считаются по курсу на момент записи и потом не пересчитываются
    const same = tx && tx.amount === amount && tx.toAmount === next.toAmount && tx.accountId === v.accountId && tx.toAccountId === v.toAccountId && ['fee', 'feeCurrency', 'feeAccountId'].every((k) => tx[k] === next[k]);
    const loss = same ? tx.loss : v.toAmount.trim() && currencyOf(v.accountId) && currencyOf(v.toAccountId) ? D.transferLoss(amount, currencyOf(v.accountId), next.toAmount, currencyOf(v.toAccountId), rates, inSent) : null;
    if (loss != null) next.loss = loss;
  }
  return next;
};

/** Повтор прямо из новой операции: она сама подтверждает первое событие плана, а будущая целиком уходит в план. */
export const withRepeat = (tx, { freq, currency, today, id, later }) => {
  const rule = repeatRule(tx, freq, currency, today, id);
  if (later) return { tx, rule: { ...rule, ...D.draftOf(tx, ['origin', 'declarationIds']) } };
  const { groupId, ...rest } = tx; // группу операция получает от записи плана
  return { tx: { ...rest, ruleId: rule.id, ruleDate: tx.date }, rule };
};
/**
 * Всё, что записывается вместе с операцией. later — день не наступил, swap — обмен перед оплатой, unused — id обмена, которого, оказывается, не было,
 * cash — { service, account }: счёт наличных, заведённый прямо в форме, add — новые группы и люди.
 */
export const saveTx = (state, { tx, later, rule, swap, unused, cash, add = [] }, now = Date.now()) => {
  let out = D.putAll(unused ? D.remove(state, unused, now) : state, add, now);
  if (cash) out = D.saveBank(out, { service: cash.service, add: [cash.account] }, now);
  return later && !rule ? D.toPlan(out, tx, now) : [swap, rule, later ? null : tx].filter(Boolean).reduce((s, i) => D.put(s, i, now), out);
};

// ---------- запись плана ----------
export const readRule = ({ state, rule, kind, v, id, today }) => {
  const name = v.name.trim();
  if (!name) throw new Error('Дай название');
  if (!v.start) throw new Error('Укажи дату');
  if (v.accountId !== '') needAccount(v.accountId);
  if (kind === 'transfer') needAccount(v.toAccountId);
  const amount = positive(v.amount);
  const next = { ...carry(rule, RULE_FORM), id, type: 'rule', kind, name, amount, currency: v.currency, ...(v.accountId && { accountId: v.accountId }), ...(kind === 'expense' && v.accountIds && { accountIds: v.accountIds }), ...readRepeat(v), start: v.start };
  if (kind === 'expense') next.category = v.category;
  if (v.groupId) next.groupId = v.groupId;
  if (v.byGroup && kind === 'expense' && next.freq === 'budget') {
    if (!v.groupId) throw new Error('Впиши группу: лимит будет на все её траты');
    next.byGroup = true;
  }
  if (v.people && kind !== 'transfer') next.people = v.people;
  if (v.approx && D.canApprox(next)) next.approx = true;
  if (v.inBudget && next.kind === 'expense' && next.freq === 'once') next.inBudget = true;
  if (v.url?.trim()) {
    next.url = webUrl(v.url);
    if (!next.url) throw new Error('Адрес сервиса: нужен сайт, например example.com');
  }
  if (v.note.trim()) next.note = v.note.trim();
  const p = (s, what, max) => { if (!s?.trim()) return 0; const x = D.parseNum(s, { thousands: false }); if (!(x >= 0 && x <= max)) throw new Error(`${what}: число от 0 до ${max}`); return x; };
  if (kind === 'income') next.delay = Math.round(p(v.delay, 'Задержка', 60));
  if (kind === 'transfer') {
    if (v.toAccountId === v.accountId) throw new Error('Выбери два разных счёта');
    next.toAccountId = v.toAccountId; next.loss = p(v.loss, 'Потери', 99);
  }
  const ix = p(v.ixPct, 'Рост', 500);
  if (ix) {
    if (!v.ixNext) throw new Error('Укажи дату ближайшего повышения');
    next.index = { pct: ix, every: Math.max(1, Math.round(p(v.ixEvery, 'Период повышения', 24) || 3)), next: v.ixNext };
    // Сумму обновили после прошедшего повышения — значит, оно уже в ней учтено
    if (rule && rule.amount !== amount) while (next.index.next <= today) next.index.next = D.addMonths(next.index.next, next.index.every);
  }
  if (v.end) { if (v.end < v.start) throw new Error('Последняя дата раньше первой'); next.end = v.end; }
  if (v.paused) next.paused = true;
  // Второй бюджет на ту же категорию или группу не заводим. Пару, которая уже есть, править можно: иначе её не разобрать
  const rules = D.list(state, 'rule');
  const known = new Set(rule ? D.budgetClash(rules, rule).map((x) => x.id) : []);
  const twin = D.budgetClash(rules, next).find((x) => !known.has(x.id));
  if (twin) throw new Error(`${D.twinText(next, twin, D.groupName(state, next.groupId))}. Измени его или выбери другую ${next.byGroup ? 'группу' : 'категорию'}`);
  return next;
};

// ---------- подтверждение события плана ----------
/** Прошлая оплата этой записи плана и её обмен, если счета обоих ещё есть. */
export const lastPayment = (state, rule) => {
  if (rule.kind !== 'expense') return {};
  const before = D.list(state, 'tx').filter((t) => t.ruleId === rule.id && t.kind === 'expense' && D.get(state, t.accountId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt)[0];
  const swap = D.exchangeOf(state, before);
  return { before, sample: swap && D.get(state, swap.accountId) ? swap : null };
};
/**
 * Новую запись плана начали вводить, а деньги уже ушли или пришли: введённое становится началом операции.
 * due — сумма в другой валюте, чем у счёта: форма операции сама пересчитает её, когда выберут счёт.
 */
export const factPreset = (state, kind, v) => {
  const amount = D.parseNum(v.amount);
  const paid = D.get(state, v.accountId)?.currency;
  const sum = amount > 0 ? D.convert(amount, v.currency, paid ?? v.currency, D.ratesOf(state)) : null;
  const preset = { accountId: v.accountId || undefined, toAccountId: v.toAccountId, amount: sum === null ? undefined : tidy(sum), note: v.name.trim(), category: v.category, group: v.group, people: sum === null ? v.people?.map((p) => ({ id: p.id })) : D.fitPeople(v.people, amount, tidy(sum)) };
  return { kind, preset: Object.fromEntries(Object.entries(preset).filter(([, x]) => x)), ...(kind !== 'transfer' && amount > 0 && paid !== v.currency && { due: { amount, currency: v.currency } }) };
};
/**
 * Операция, которой подтверждается событие плана. У перевода с плановыми потерями «Пришло» уже с их учётом,
 * как в прогнозе: иначе галочка зачислила бы больше, чем обещал прогноз.
 */
export const duePreset = (state, rule, date, today) => {
  const { before, sample } = lastPayment(state, rule);
  // Счёт не один или не выбран — как в прошлый раз, если тот счёт ещё подходит
  const all = D.payers(state, rule);
  const again = before && D.canPay(state, rule, before.accountId) ? before.accountId : undefined;
  const accountId = sample ? before.accountId : rule.accountId ?? again ?? (all.length === 1 || D.isApprox(rule) ? all[0]?.id : undefined);
  const due = D.dueOf(state, rule, date);
  const amount = D.isApprox(rule) ? NaN : due.amount; // сколько ушло на самом деле, знает только владелец
  const rates = D.ratesOf(state);
  const sum = (id) => { const x = D.convert(amount, rule.currency, id ? D.get(state, id)?.currency : rule.currency, rates); return x === null || Number.isNaN(x) ? undefined : x; };
  const preset = { kind: rule.kind, date: today, accountId, amount: sum(accountId), note: rule.name, category: rule.category, ruleId: rule.id, ruleDate: date, ...(rule.inBudget && { inBudget: true }) };
  if (preset.amount !== undefined) preset.amount = tidy(preset.amount);
  if (due.people) preset.people = D.fitPeople(due.people, due.amount, preset.amount ?? due.amount);
  // Происхождение и декларации — как в прошлый раз, документ у каждого поступления свой
  const past = rule.kind === 'income' && D.list(state, 'tx').filter((t) => t.ruleId === rule.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (past) Object.assign(preset, { origin: past.origin, declarationIds: past.declarationIds });
  if (rule.draft) {
    const { accountId: _, toAccountId, amount: sent, toAmount, loss, ...details } = rule.draft; // суммы и счета — из самой записи плана
    Object.assign(preset, details, past && { origin: past.origin ?? rule.draft.origin, declarationIds: past.declarationIds ?? rule.draft.declarationIds });
    preset.declarationIds = preset.declarationIds?.filter((id) => D.get(state, id)); // декларацию могли удалить
  }
  if (rule.kind === 'transfer') {
    preset.toAccountId = rule.toAccountId;
    const got = sum(rule.toAccountId);
    const agreed = D.agreedGot(state, rule, preset.amount);
    if (agreed > 0) preset.toAmount = tidy(agreed);
    else if (rule.loss > 0 && got !== undefined) preset.toAmount = tidy(got * (1 - rule.loss / 100));
  }
  return preset;
};
