// Исходники документов: проверка файла, упаковка для шифрования и обратно. Без DOM и сети.
// Описание файла — запись file в общих данных, содержимое — отдельный зашифрованный файл files/<id>.enc.json.
import { toB64, fromB64 } from './crypto.js';

export const FILE_LIMIT = 10e6;
export const sha = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
const cut = (name) => (name.length > 120 ? `${name.slice(0, 100)}…${name.slice(-15)}` : name); // расширение нужно, чтобы файл открылся

/** Файл из поля ввода → { name, mime, bytes }. Слишком большой не читаем в память. */
export const readSource = async (file, limit = Infinity) => {
  if (file.size > limit) throw new Error(`Файл «${file.name}» больше ${limit / 1e6} МБ`);
  return { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
};

/** Подходит ли файл под accept поля: 'application/pdf,.pdf'. */
const fits = ({ name, type }, accept) => !accept || accept.split(',').some((a) => (a.startsWith('.') ? name.toLowerCase().endsWith(a) : a === type));
/** Файлы, вставленные из буфера или брошенные в окно, → что должно оказаться в поле. had — что в нём уже есть: в поле на несколько файлов новые добавляются. */
export const chosen = (added, { accept, multiple, had = [] }) => {
  const odd = added.find((f) => !fits(f, accept));
  if (odd) throw new Error(`Файл «${odd.name}» сюда не подходит. Нужен ${accept.split(',').filter((a) => a.startsWith('.')).join(', ')}`);
  if (!multiple && added.length > 1) throw new Error('Сюда можно добавить только один файл');
  return multiple ? [...had, ...added] : added;
};

/** { name, mime, bytes } → запись file (docId добавит D.addFiles) и содержимое, которое нужно зашифровать. */
export const pack = async ({ name, mime, bytes }, id) => {
  if (!bytes.length) throw new Error(`Файл «${name}» пустой`);
  if (bytes.length > FILE_LIMIT) throw new Error(`Файл «${name}» больше 10 МБ`);
  const clean = cut(String(name ?? '').replace(/[\\/\u0000-\u001f]/g, ' ').trim()) || 'Документ';
  return { record: { id, type: 'file', name: clean, mime: /^[\w.+-]+\/[\w.+-]+$/.test(mime ?? '') ? mime : 'application/octet-stream', size: bytes.length, hash: await sha(bytes) }, body: { id, data: toB64(bytes) } };
};
/** Содержимое → байты. Отпечаток из записи не даёт подменить один файл другим. */
export const unpack = async (record, body) => {
  const bytes = body?.id === record.id && typeof body.data === 'string' ? fromB64(body.data) : null;
  if (!bytes || await sha(bytes) !== record.hash) throw new Error('Файл повреждён или подменён');
  return bytes;
};
/** Картинка, которую браузер покажет сам, судя по содержимому. '' — показывать нечем, только сохранить. */
export const pictureType = (b) => {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return '';
};
