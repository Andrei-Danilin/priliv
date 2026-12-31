// Файл выписки → строки таблицы. Каждый вид файла — свой читатель, дальше все одинаковы: string[][]. Без DOM и сети.
import { decode, decimalOf, isDate, isMoney, parseCsv, parseMoney } from './statement.js';
import { currencyCodes } from './format.js';

const LIMIT = 40e6; // распакованный файл: защита от архива, который разворачивается в гигабайты
const fail = (text) => new Error(text);
const text = (bytes) => new TextDecoder().decode(bytes);
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plainText = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return name ? ENTITY[name.toLowerCase()] ?? all : code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Файлы из архива ZIP: { имя: () => Promise<bytes> }. */
const unzip = (bytes) => {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw fail('Файл Excel повреждён');
  const out = {}; let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw fail('Файл Excel повреждён');
    const [method, packed, size] = [v.getUint16(at + 10, true), v.getUint32(at + 20, true), v.getUint32(at + 24, true)];
    const [name, extra, note, from] = [v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true), v.getUint32(at + 42, true)];
    out[text(bytes.subarray(at + 46, at + 46 + name))] = async () => {
      if (size > LIMIT) throw fail('Таблица слишком большая. Выгрузи выписку за меньший срок');
      const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
      const data = bytes.subarray(start, start + packed);
      if (!method) return data;
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const parts = []; let total = 0;
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        total += r.value.length;
        if (total > LIMIT) { await reader.cancel(); throw fail('Таблица слишком большая. Выгрузи выписку за меньший срок'); }
        parts.push(r.value);
      }
      return new Uint8Array(await new Blob(parts).arrayBuffer());
    };
    at += 46 + name + extra + note;
  }
  return out;
};

/** Номер столбца из адреса ячейки: 'AB12' → 27. */
const column = (ref) => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
/** Дата Excel — дни от 30.12.1899. */
const excelDate = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400) * 1000).toISOString().replace('T', ' ').slice(0, 19).replace(' 00:00:00', '');
/** Число без лишних знаков двоичной дроби и так, чтобы точку нельзя было принять за разделитель тысяч. */
export const plain = (v) => (Number.isFinite(v) ? v.toFixed(Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? 2 : 8) : '');

const strings = (xml) => [...xml.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(([, s]) => said(s));
const said = (s) => plainText([...s.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map(([, t]) => t ?? '').join(''));
/** Какие стили ячеек — даты: у них встроенный номер 14–22 или в формате есть год или день. */
const dateStyles = (xml) => {
  const own = Object.fromEntries([...xml.matchAll(/<(?:\w+:)?numFmt\b[^>]*>/g)].map(([t]) => [attr(t, 'numFmtId'), plainText(attr(t, 'formatCode') ?? '')]));
  const list = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(xml)?.[1] ?? '';
  return [...list.matchAll(/<(?:\w+:)?xf\b[^>]*>/g)].map(([t]) => {
    const id = attr(t, 'numFmtId');
    return (id >= 14 && id <= 22) || /[yd]/i.test((own[id] ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));
  });
};
const sheetRows = (xml, shared, dates) => [...xml.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)].map(([, row]) => {
  const out = [];
  for (const [, tag, body = ''] of (row ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
    const at = attr(tag, 'r') ? column(attr(tag, 'r')) : out.length;
    if (at > 200) continue;
    const [type, value] = [attr(tag, 't'), /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1] ?? ''];
    const n = Number(value);
    out[at] = type === 's' ? shared[n] ?? '' : type === 'inlineStr' ? said(body) : type || value === '' || !Number.isFinite(n) ? plainText(value)
      : dates[attr(tag, 's') ?? 0] && n > 0 && n < 2958466 ? excelDate(n) : Number.isInteger(n) ? value : plain(n);
  }
  return Array.from(out, (c) => (c ?? '').replace(/\s+/g, ' ').trim());
});
const readXlsx = async (bytes) => {
  const files = unzip(bytes);
  const read = async (name) => (files[name] ? text(await files[name]()) : '');
  const [shared, dates] = [strings(await read('xl/sharedStrings.xml')), dateStyles(await read('xl/styles.xml'))];
  const names = Object.keys(files).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!names.length) throw fail('В файле Excel нет листов');
  const out = [];
  for (const n of names) out.push(sheetRows(await read(n), shared, dates).filter((r) => r.some(Boolean)));
  return out;
};
/** Банки часто отдают под именем .xls страницу HTML с таблицей. */
const readHtml = (s) => [[...s.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tr>|<\/table>|$)/gi)]
  .map(([, r]) => [...r.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)(?=<t[dh]\b|<\/t[dh]>|$)/gi)].map(([, c]) => plainText(c.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim())).filter((r) => r.some(Boolean))];

const starts = (b, ...sign) => sign.every((x, i) => b[i] === x);
// Читатели файлов: fits узнаёт файл по содержимому, а не по имени. Новый вид файла — новая строка.
const READERS = [
  { fits: (b) => starts(b, 0x50, 0x4b, 3, 4), read: readXlsx },
  { fits: (b) => starts(b, 0xd0, 0xcf, 0x11, 0xe0), read: () => { throw fail('Это старый формат Excel. Открой файл и сохрани его как XLSX или CSV'); } },
  { fits: (b) => /<(table|html)\b/i.test(decode(b.subarray(0, 4000))), read: (b) => readHtml(decode(b)) },
  { fits: () => true, read: (b) => [parseCsv(decode(b))] },
];
/** PDF и снимки таблицей не бывают: их читает агент. Тип по содержимому или ''. */
export const paperType = (b) => {
  if (starts(b, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (starts(b, 0xff, 0xd8)) return 'image/jpeg';
  if (starts(b, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  return starts(b, 0x52, 0x49, 0x46, 0x46) && text(b.subarray(8, 12)) === 'WEBP' ? 'image/webp' : '';
};
/** Листы файла: string[][][]. У CSV лист один. */
const CODES = new Set(currencyCodes());
/**
 * У каждой валюты свой столбец (Date, Details, GEL, USD) → обычная таблица со столбцами «Валюта», «Сумма» и «Остаток».
 * Остатки банк пишет отдельной строкой после группы операций, по ней считаются остатки внутри группы. Другие таблицы не меняются.
 */
export const byCurrency = (rows) => {
  const head = rows.findIndex((r) => r.filter((c) => CODES.has(c)).length > 1);
  if (head < 0) return rows;
  const codes = rows[head].flatMap((c, i) => (CODES.has(c) ? [i] : [])); const rest = rows[head].flatMap((_, i) => (codes.includes(i) ? [] : [i]));
  const below = rows.slice(head + 1); const dec = decimalOf(below.flatMap((r) => codes.map((i) => r[i] ?? '')));
  const sum = (r, i) => parseMoney(r[i] ?? '', dec);
  const out = []; let group = [];
  for (const r of below) {
    if (rest.some((i) => isDate(r[i] ?? ''))) {
      for (const i of codes) if (sum(r, i)) group.push({ i, amount: sum(r, i), cells: rest.map((x) => r[x] ?? '') });
    } else if (rest.some((i) => /^(balance|saldo|остаток)/i.test(r[i] ?? '')) && codes.some((i) => isMoney(r[i] ?? ''))) {
      const left = Object.fromEntries(codes.map((i) => [i, sum(r, i)]));
      for (const m of [...group].reverse()) { m.balance = left[m.i]; left[m.i] -= m.amount; }
      out.push(...group); group = [];
    }
  }
  out.push(...group);
  if (!out.length) return rows;
  return [...rows.slice(0, head), [...rest.map((i) => rows[head][i]), 'Валюта', 'Сумма', 'Остаток'], ...out.map((m) => [...m.cells, rows[head][m.i], plain(m.amount), plain(m.balance)])];
};
export const readTables = async (bytes) => (await READERS.find((r) => r.fits(bytes)).read(bytes)).map(byCurrency);
