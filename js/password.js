// Требования к паролю и случайный пароль. Без DOM и сети.
export const MIN = 15;

const CHUNKS = ['1234567890', '0987654321', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю', 'abcdefghijklmnopqrstuvwxyz', 'абвгдежзийклмнопрстуфхцчшщъыьэюя'];
const WORDS = /password|пароль|priliv|прилив|admin|админ|iloveyou|letmein|welcome/g;
/** Убирает ряды клавиш и алфавита от трёх знаков: их подбирают первыми. */
const noRows = (s) => {
  let out = '';
  for (let i = 0; i < s.length;) {
    let n = 3;
    if (!CHUNKS.some((c) => c.includes(s.slice(i, i + n))) || i + n > s.length) { out += s[i]; i += 1; continue; }
    while (i + n < s.length && CHUNKS.some((c) => c.includes(s.slice(i, i + n + 1)))) n += 1;
    i += n;
  }
  return out;
};

/** Почему пароль не подходит, или '' — подходит. Обязательных цифр и знаков нет: длина важнее. */
export const weakness = (password) => {
  const s = password.normalize('NFKC').toLowerCase();
  if ([...s].length < MIN) return `Пароль короче ${MIN} символов`;
  const own = noRows(s.replace(/\s/g, '').replace(WORDS, '')).replace(/(.+?)\1+/g, '$1');
  return [...own].length < 6 ? 'Такой пароль легко подобрать: в нём повторы или соседние клавиши. Придумай другой или создай случайный' : '';
};

/** Новый пароль, введённый дважды. Бросает Error с текстом для формы. */
export const checkNew = (password, again) => {
  const why = weakness(password);
  if (why) throw new Error(why);
  if (password !== again) throw new Error('Пароли не совпадают');
  return password;
};

const ABC = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 знака без похожих l, o, 0 и 1: по 5 бит на знак
/** 125 случайных бит: пять групп по пять знаков. */
export const randomPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(25)), (b, i) => `${i && i % 5 === 0 ? '-' : ''}${ABC[b % 32]}`).join('');
