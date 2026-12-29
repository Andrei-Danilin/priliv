// Инструменты MCP. Читают данные владельца и кладут предложения в отдельный файл. Сами данные не меняют.
import * as D from '../js/domain.js';
import { TYPES } from '../js/schema.js';
import { forAgent, GUIDE } from '../js/agent.js';
import { FORMAT, logs, prepare, readChanges } from '../js/changes.js';
import { INBOX, RESULTS, offer, outcome, settle, waiting } from '../js/inbox.js';
import { pull, sync } from '../js/sync.js';
import { open } from '../js/crypto.js';

const guide = [...GUIDE.filter((l) => !l.startsWith('Чтобы предложить изменения')), 'Изменения предлагай инструментом propose_changes. Они появятся в приложении у владельца, до его подтверждения данные прежние.'];
const str = (description) => ({ type: 'string', description });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const types = Object.keys(TYPES).filter((t) => !TYPES[t].system);

export const TOOLS = [
  { name: 'read_data', title: 'Прочитать данные', description: 'Счета, операции, план, тарифы, условия и остатки из «Прилива», описание полей и правила работы. Начни с этого. Личные поля видны, только если владелец их разрешил.',
    inputSchema: schema({ types: { type: 'array', items: { type: 'string', enum: types }, description: 'Только эти виды записей' }, from: str('Операции с этой даты, ГГГГ-ММ-ДД') }), annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: 'propose_changes', title: 'Предложить правки', description: 'Отправить владельцу правки на подтверждение. Данные не меняются, пока он не примет их в приложении. Если хоть одна правка с ошибкой, не отправляется ничего.',
    inputSchema: schema({ title: str('Коротко, что сделано'), changes: { type: 'array', minItems: 1, items: { type: 'object' }, description: 'Новая запись: { type, id: "new-1", set }. Изменение: { id, base, set }. Удаление: { id, base, remove: true }. base — updatedAt записи из read_data' } }, ['title', 'changes']), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  { name: 'propose_undo', title: 'Предложить откат', description: 'Предложить владельцу отменить уже принятые правки. log_id берётся из history.',
    inputSchema: schema({ log_id: str('id записи журнала') }, ['log_id']), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  { name: 'history', title: 'Журнал и предложения', description: 'Принятые правки, которые можно предложить откатить, и судьба отправленных предложений.',
    inputSchema: schema({}), annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: 'withdraw', title: 'Отозвать предложение', description: 'Отозвать предложение, по которому владелец ещё не решил.',
    inputSchema: schema({ offer_id: str('id предложения из history') }, ['offer_id']), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
];

/** session: { cfg, vault, priv }. Каждый вызов берёт с GitHub свежие данные. */
export const callTool = async (session, name, args, by) => {
  const { cfg, vault, priv } = session;
  const load = async (file) => { const r = await pull(cfg, file); return r ? open(vault, r.env) : D.emptyState(); };
  const today = D.localToday();
  const state = await load();
  if (name === 'read_data') {
    const data = forAgent(state, { today, priv });
    const want = (t) => !args.types?.length || args.types.includes(t);
    return { ...data, guide, fields: Object.fromEntries(Object.entries(data.fields).filter(([t]) => want(t))),
      items: data.items.filter((i) => want(i.type) && !(args.from && i.type === 'tx' && i.date < args.from)) };
  }
  const inbox = await load(INBOX);
  const send = (next) => sync(cfg, vault, next, INBOX);
  const add = async (item) => { const id = crypto.randomUUID(); await send(offer(inbox, { ...item, id, by, date: today })); return { offer_id: id, status: 'Отправлено. Владелец увидит предложение в приложении после синхронизации и решит сам.' }; };
  if (name === 'propose_changes') {
    const file = readChanges(JSON.stringify({ format: FORMAT, v: 1, title: args.title, by, changes: args.changes }));
    const errors = prepare(state, file, today).flatMap((r, index) => {
      const texts = [...r.errors, ...(r.before && file.changes[index].base === undefined ? ['Нет base: укажи updatedAt записи из read_data'] : [])];
      return texts.length ? [{ index, errors: texts }] : [];
    });
    if (errors.length) throw Object.assign(new Error('Ничего не отправлено, исправь правки'), { errors });
    return add({ file });
  }
  if (name === 'propose_undo') {
    const log = D.get(state, args.log_id);
    if (log?.type !== 'log') throw new Error('Такой записи в журнале нет');
    if (log.undone) throw new Error('Эти правки уже отменены');
    if (waiting(state, inbox).some((o) => o.undo === log.id)) throw new Error('Такое предложение уже ждёт решения');
    return add({ undo: log.id });
  }
  if (name === 'history') {
    return {
      log: logs(state).map((l) => ({ id: l.id, title: l.title, by: l.by, date: l.date, undone: !!l.undone, records: l.changes.map((c) => ({ id: c.id, type: (c.after ?? c.before)?.type, action: !c.before ? 'add' : c.after ? 'edit' : 'remove' })) })),
      offers: D.list(inbox, 'offer').map((o) => { const r = outcome(state, o); return { id: o.id, title: o.file?.title, undo: o.undo, status: r ? RESULTS[r] : 'ждёт решения' }; }),
    };
  }
  if (!waiting(state, inbox).some((o) => o.id === args.offer_id)) throw new Error('Такого предложения нет или по нему уже решили');
  await send(settle(inbox, args.offer_id, 'withdrawn'));
  return { status: 'Отозвано' };
};
