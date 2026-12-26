// Документ PDF из заголовков, абзацев и таблиц. Без DOM и сети: шрифты TrueType передаёт вызывающий.
// Шрифт встраивается целиком, поэтому кириллица видна везде, а текст можно искать и копировать.
const enc = new TextEncoder();
const PAGE = { w: 842, h: 595, x: 36, top: 40, bottom: 40 }; // A4, альбомная
const STYLE = { h1: { size: 17, bold: true, before: 0, after: 6 }, h2: { size: 12, bold: true, before: 14, after: 5 }, p: { size: 9.5, before: 0, after: 4 }, note: { size: 8, before: 6, after: 2, grey: 0.35 } };
const CELL = { size: 8, pad: 4 };
const LINE = 1.3;

/** Метрики и таблица «знак → глиф» из файла TTF. */
export const readFont = (bytes) => {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = {};
  for (let i = 0; i < v.getUint16(4); i++) { const p = 12 + i * 16; tables[String.fromCharCode(...bytes.subarray(p, p + 4))] = v.getUint32(p + 8); }
  const { head, hhea, hmtx, maxp, cmap } = tables;
  const k = 1000 / v.getUint16(head + 18);
  const metrics = v.getUint16(hhea + 34);
  const widths = Array.from({ length: v.getUint16(maxp + 4) }, (_, g) => Math.round(v.getUint16(hmtx + Math.min(g, metrics - 1) * 4) * k));
  let at = 0;
  for (let i = 0; i < v.getUint16(cmap + 2); i++) { const o = cmap + v.getUint32(cmap + 4 + i * 8 + 4); if (v.getUint16(o) === 4) at = o; }
  if (!at) throw new Error('Шрифт отчёта не читается');
  const segs = v.getUint16(at + 6) / 2;
  const glyphs = new Map();
  for (let i = 0; i < segs; i++) {
    const end = v.getUint16(at + 14 + i * 2); const start = v.getUint16(at + 16 + (segs + i) * 2);
    const delta = v.getUint16(at + 16 + (segs * 2 + i) * 2); const p = at + 16 + (segs * 3 + i) * 2; const offset = v.getUint16(p);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      const g = offset ? v.getUint16(p + offset + (c - start) * 2) : c;
      if (g) glyphs.set(c, (g + delta) & 0xffff);
    }
  }
  return { bytes, widths, glyphs, ascent: Math.round(v.getInt16(hhea + 4) * k), descent: Math.round(v.getInt16(hhea + 6) * k), box: [36, 38, 40, 42].map((o) => Math.round(v.getInt16(head + o) * k)) };
};
// Неразрывные пробелы из форматов чисел и знаки, которых нет в шрифте
const chars = (font, text) => [...String(text).replace(/[\u00a0\u202f\u2009]/g, ' ')].map((c) => (font.glyphs.has(c.codePointAt(0)) ? c : '?'));
const width = (font, text, size) => chars(font, text).reduce((s, c) => s + font.widths[font.glyphs.get(c.codePointAt(0))], 0) * size / 1000;

/** Перенос по словам; слово длиннее строки режется по знакам. */
export const wrap = (font, text, size, max) => String(text ?? '').split('\n').flatMap((par) => {
  const lines = []; let line = '';
  for (let word of par.split(/ +/)) {
    if (line && width(font, `${line} ${word}`, size) <= max) { line += ` ${word}`; continue; }
    if (line) lines.push(line);
    while (width(font, word, size) > max && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && width(font, word.slice(0, n), size) > max) n--;
      lines.push(word.slice(0, n)); word = word.slice(n);
    }
    line = word;
  }
  return [...lines, line];
});

const hex = (n, len = 4) => n.toString(16).padStart(len, '0').toUpperCase();
const utf16 = (s) => `<FEFF${Array.from({ length: s.length }, (_, i) => hex(s.charCodeAt(i))).join('')}>`;
const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

/**
 * doc: { title, lang, blocks, footer(page, pages) }. Блок: { h1 | h2 | p | note: текст } или
 * { table: { cols: [{ title, w, right }], rows: [[текст]], strong: число последних строк жирным } }, w — доли ширины.
 */
export const makePdf = async (doc, { regular, bold }) => {
  const fonts = { F1: readFont(regular), F2: readFont(bold) };
  const used = { F1: new Map(), F2: new Map() };
  const pages = [[]];
  let y = PAGE.h - PAGE.top;
  const n = (x) => String(Math.round(x * 100) / 100);
  const put = (f, size, x, base, text, grey = 0) => {
    const codes = chars(fonts[f], text).map((c) => { const g = fonts[f].glyphs.get(c.codePointAt(0)); used[f].set(g, c); return hex(g); }).join('');
    if (codes) pages.at(-1).push(`${n(grey)} g BT /${f} ${n(size)} Tf ${n(x)} ${n(base)} Td <${codes}> Tj ET`);
  };
  const newPage = () => { pages.push([]); y = PAGE.h - PAGE.top; };
  const full = PAGE.w - PAGE.x * 2;
  const text = (kind, value) => {
    const s = STYLE[kind]; const f = s.bold ? 'F2' : 'F1'; const h = s.size * LINE;
    const lines = wrap(fonts[f], value, s.size, full);
    if (y !== PAGE.h - PAGE.top) y -= s.before;
    // Заголовок раздела не остаётся один внизу страницы
    if (y - h * lines.length - (kind === 'h2' ? 50 : 0) < PAGE.bottom) newPage();
    for (const l of lines) { if (y - h < PAGE.bottom) newPage(); y -= h; put(f, s.size, PAGE.x, y + s.size * 0.25, l, s.grey); }
    y -= s.after;
  };
  const table = ({ cols, rows, strong = 0 }) => {
    const unit = full / cols.reduce((s, c) => s + c.w, 0);
    const h = CELL.size * LINE;
    const row = (cells, f, head) => {
      let parts = cells.map((c, i) => wrap(fonts[f], c, CELL.size, cols[i].w * unit - CELL.pad * 2));
      const room = Math.floor((PAGE.h - PAGE.top - PAGE.bottom - CELL.pad * 4) / h) - 6; // строка длиннее страницы обрезается с пометкой
      parts = parts.map((p) => (p.length > room ? [...p.slice(0, room - 1), '…'] : p));
      const tall = Math.max(...parts.map((p) => p.length)) * h + CELL.pad * 2;
      if (!head && y - tall < PAGE.bottom) { newPage(); row(cols.map((c) => c.title), 'F2', true); }
      if (head) pages.at(-1).push(`0.92 g ${n(PAGE.x)} ${n(y - tall)} ${n(full)} ${n(tall)} re f`);
      let x = PAGE.x;
      parts.forEach((lines, i) => {
        const w = cols[i].w * unit;
        lines.forEach((l, j) => put(f, CELL.size, cols[i].right ? x + w - CELL.pad - width(fonts[f], l, CELL.size) : x + CELL.pad, y - CELL.pad - h * (j + 1) + CELL.size * 0.3, l));
        x += w;
      });
      y -= tall;
      pages.at(-1).push(`0.75 G 0.5 w ${n(PAGE.x)} ${n(y)} m ${n(PAGE.x + full)} ${n(y)} l S`);
    };
    if (y - 60 < PAGE.bottom) newPage();
    row(cols.map((c) => c.title), 'F2', true);
    rows.forEach((r, i) => row(r, i >= rows.length - strong ? 'F2' : 'F1'));
    y -= 6;
  };
  for (const b of doc.blocks) if (b.table) table(b.table); else for (const [kind, value] of Object.entries(b)) text(kind, value);
  if (doc.footer) for (const [i, p] of pages.entries()) { pages.push(p); put('F1', 7.5, PAGE.x, 20, doc.footer(i + 1, pages.length - 1), 0.4); pages.pop(); }

  // ---------- файл ----------
  const parts = [enc.encode('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n')]; let size = parts[0].length;
  const offsets = [];
  const add = (...chunks) => { for (const c of chunks) { const b = typeof c === 'string' ? enc.encode(c) : c; parts.push(b); size += b.length; } };
  const obj = (id, body) => { offsets[id] = size; add(`${id} 0 obj\n${body}\nendobj\n`); };
  const stream = async (id, bytes, extra = '') => { const z = await deflate(bytes); offsets[id] = size; add(`${id} 0 obj\n<< /Length ${z.length} /Filter /FlateDecode${extra} >>\nstream\n`, z, '\nendstream\nendobj\n'); };
  const first = 14; const pageId = (i) => first + i * 2;
  obj(1, `<< /Type /Catalog /Pages 2 0 R /Lang (${doc.lang}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${utf16(doc.title)} >>`);
  for (const [i, [name, font]] of Object.entries(fonts).entries()) {
    const id = 4 + i * 5; const ps = name === 'F2' ? 'DejaVuSans-Bold' : 'DejaVuSans';
    obj(id, `<< /Type /Font /Subtype /Type0 /BaseFont /${ps} /Encoding /Identity-H /DescendantFonts [${id + 1} 0 R] /ToUnicode ${id + 4} 0 R >>`);
    obj(id + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${ps} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${id + 2} 0 R /CIDToGIDMap /Identity /DW 600 /W [0 [${font.widths.join(' ')}]] >>`);
    obj(id + 2, `<< /Type /FontDescriptor /FontName /${ps} /Flags 32 /FontBBox [${font.box.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight 729 /StemV ${name === 'F2' ? 140 : 80} /FontFile2 ${id + 3} 0 R >>`);
    await stream(id + 3, font.bytes, ` /Length1 ${font.bytes.length}`);
    const pairs = [...used[name]].map(([g, c]) => `<${hex(g)}> <${hex(c.codePointAt(0))}>`);
    const maps = []; for (let j = 0; j < pairs.length; j += 100) { const p = pairs.slice(j, j + 100); maps.push(`${p.length} beginbfchar\n${p.join('\n')}\nendbfchar`); }
    await stream(id + 4, enc.encode(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${maps.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
  }
  for (const [i, p] of pages.entries()) {
    obj(pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 4 0 R /F2 9 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`);
    await stream(pageId(i) + 1, enc.encode(p.join('\n')));
  }
  const start = size;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
