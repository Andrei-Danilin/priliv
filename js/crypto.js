// Шифрование: PBKDF2-SHA256 → AES-256-GCM. Ключ не извлекается из браузера.
const ITER = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const toB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0));

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** vault = { key, salt, iter } — всё, что нужно, чтобы шифровать и открывать данные. */
export const deriveVault = async (password, salt = toB64(crypto.getRandomValues(new Uint8Array(16))), iter = ITER) => {
  // Нижняя граница не даёт подложить файл с ослабленными параметрами
  if (!(iter >= ITER && iter <= 10000000)) throw new Error('Неподдерживаемые параметры шифрования');
  const raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations: iter }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt, iter };
};

export const seal = async (vault, data) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(enc.encode(JSON.stringify(data)), new CompressionStream('gzip'));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vault.key, packed));
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: vault.iter, salt: vault.salt, iv: toB64(iv), data: toB64(ct) };
};

export const open = async (vault, env) => {
  if (env?.v !== 1) throw new Error('Неизвестный формат файла');
  let packed;
  try {
    packed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(env.iv) }, vault.key, fromB64(env.data));
  } catch {
    throw Object.assign(new Error('Пароль не подошёл'), { code: 'PASSWORD' });
  }
  return JSON.parse(dec.decode(await pipe(new Uint8Array(packed), new DecompressionStream('gzip'))));
};
