// Предложения внешнего агента: отдельный зашифрованный файл рядом с данными. Сами данные агент не пишет.
// Запись: { id, type: 'offer', by, date, file | undo } и после решения { id, type: 'offer', result }. Без DOM и сети.
import { get, list, put } from './domain.js';
import { logs } from './changes.js';

export const INBOX = 'inbox.enc.json';
export const RESULTS = { accepted: 'принято', declined: 'отклонено', withdrawn: 'отозвано' };

export const offer = (inbox, item, now) => put(inbox, { ...item, type: 'offer' }, now);
/** Решение принято. Содержимое предложения больше не нужно, остаётся только итог. */
export const settle = (inbox, id, result, now) => (inbox.items[id] ? put(inbox, { id, type: 'offer', result }, now) : inbox);

/**
 * Итог предложения или null, если оно ждёт решения. Принятое узнаём и по журналу:
 * отметка в файле предложений могла не дойти, а второй раз принять его нельзя.
 */
export const outcome = (state, o) => {
  if (o.result) return o.result;
  if (o.undo) { const log = get(state, o.undo); return !log ? 'declined' : log.undone ? 'accepted' : null; }
  return logs(state).some((l) => l.from === o.id) ? 'accepted' : null;
};
export const waiting = (state, inbox) => list(inbox, 'offer').filter((o) => !outcome(state, o)).sort((a, b) => a.updatedAt - b.updatedAt);
