// Вход через Google переходом в том же окне: без сторонних скриптов и без секрета.
// Google отдаёт только временный токен (около часа), продлить его без сервера нельзя: нужен новый вход.
import { GOOGLE_CLIENT_ID } from './config.js';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file'; // только файлы, созданные этим приложением
const TTL = 10 * 60000; // сколько ждём возвращения со страницы Google
const fail = (message, code) => Object.assign(new Error(message), { code });

export const available = () => Boolean(GOOGLE_CLIENT_ID);

/** Адрес страницы входа и отметка, по которой узнаём свой ответ. mode: connect — уже есть данные на устройстве, join — забрать данные с Drive. */
export const loginRequest = ({ clientId = GOOGLE_CLIENT_ID, redirect, mode, email, now = Date.now() }) => {
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'token', scope: SCOPE, state, ...(email && { login_hint: email }) });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, pending: { state, mode, at: now } };
};

/** Похож ли адрес на возвращение от Google. */
export const isReturn = (hash) => { const q = new URLSearchParams(hash.replace(/^#/, '')); return q.has('state') && (q.has('access_token') || q.has('error')); };

/** Разбирает ответ Google. Токен без нашей отметки не принимается: его мог подставить чужой сайт. */
export const readReturn = (hash, pending, now = Date.now()) => {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  if (!pending || q.get('state') !== pending.state || now - pending.at > TTL) throw fail('Вход через Google начат в другом окне или устарел. Попробуй ещё раз', 'LOGIN');
  if (q.get('error') === 'access_denied') throw fail('Доступ к Google Drive не выдан', 'LOGIN');
  if (q.has('error')) throw fail('Google не завершил вход. Попробуй ещё раз', 'LOGIN');
  if (!(q.get('scope') ?? '').split(' ').includes(SCOPE)) throw fail('Без доступа к Google Drive синхронизация не работает. Войди ещё раз и разреши его', 'LOGIN');
  const life = Number(q.get('expires_in'));
  // минута запаса, чтобы токен не истёк посреди отправки
  return { mode: pending.mode, token: q.get('access_token'), exp: now + (life > 0 ? life : 3600) * 1000 - 60000 };
};
