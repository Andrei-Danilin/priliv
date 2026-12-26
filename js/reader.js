// Чтение тарифов и выписок из PDF и фото через Gemini. Файл уходит в Google только по нажатию «Прочитать».
import * as D from './domain.js';
import { askGemini, MODEL, TERMS, STATEMENT, termChanges, statementTable } from './gemini.js';
import { esc, num } from './format.js';
import { sheet, input, seg } from './forms.js';
import { reviewSheet } from './review.js';
import { reviewStatement, sha } from './import.js';

const LIMIT = 15e6;
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

export const geminiForm = (app, done) => sheet({
  title: 'Gemini', save: 'Сохранить',
  body: `<p class="note">Нужен твой ключ из Google AI Studio. Подключи к нему оплату: на бесплатном тарифе Google использует присланное для обучения.</p>
    ${input('Ключ', 'key', '', 'type="password" autocomplete="off"', app.ai ? 'Ключ сохранён. Оставь пустым, чтобы не менять.' : 'Хранится только на этом устройстве, зашифрован твоим паролем.')}
    ${input('Модель', 'model', app.ai?.model ?? MODEL, 'autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"')}`,
  onSave: async (v) => {
    const key = v.key.trim() || app.ai?.key;
    if (!key) throw new Error('Вставь ключ');
    await app.saveAi({ key, model: v.model.trim() || MODEL });
    app.toast('Ключ сохранён');
    if (!done) return true;
    done();
    return false;
  },
  onDelete: app.ai && (() => { app.saveAi(null); app.toast('Ключ удалён'); }),
});

export const readerSheet = (app, accountId, done) => {
  if (!app.ai) return geminiForm(app, () => readerSheet(app, accountId, done));
  const acc = D.get(app.state, accountId);
  const { form } = sheet({
    title: 'PDF или фото', save: 'Прочитать',
    body: `${seg('kind', [['terms', 'Тарифы, договор'], ['statement', 'Выписка']], 'terms')}
      ${input('Файл', 'file', '', 'type="file" accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png"')}
      <p class="note">Счёт: ${esc(acc.name)}, ${esc(acc.currency)}. Файл целиком уйдёт в Google Gemini. Остальные данные приложения туда не отправятся.</p>
      <p class="note" data-wait role="status"></p>`,
    onSave: async (v) => {
      if (!v.file?.size) throw new Error('Выбери файл');
      if (v.file.size > LIMIT) throw new Error('Файл больше 15 МБ. Раздели его на части');
      const mime = Object.values(MIME).includes(v.file.type) ? v.file.type : MIME[v.file.name.split('.').pop().toLowerCase()];
      if (!mime) throw new Error('Нужен PDF, JPG или PNG');
      const bytes = new Uint8Array(await v.file.arrayBuffer());
      const wait = form.querySelector('[data-wait]');
      wait.textContent = 'Gemini читает файл. Это может занять минуту.';
      let got;
      try { got = await askGemini(app.ai, v.kind === 'terms' ? TERMS : STATEMENT, { bytes, mime }); } finally { wait.textContent = ''; }
      if (!form.isConnected || !form.closest('dialog').open) return false; // лист закрыли, пока ждали ответ
      if (v.kind === 'terms') { reviewSheet(app, termChanges(got, { accountId, today: app.today }), done); return false; }
      const { found, off } = statementTable(got);
      const note = off === null ? 'В выписке не нашлось остатков для сверки. Проверь строки по документу.'
        : off ? `Строки не сходятся с остатками выписки на ${num(Math.abs(off))}. Gemini мог пропустить или исказить строку.` : 'Строки сошлись с остатками выписки.';
      reviewStatement(app, accountId, found, await sha(bytes), done, `Прочитал Gemini. ${note}`);
      return false;
    },
  });
};
