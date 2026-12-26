// Рыночные курсы из открытых источников без ключа. Ручной курс никогда не перезаписывается.
export const ARS_SOURCES = { cripto: 'Крипто (USDT)', bolsa: 'MEP', blue: 'Blue', oficial: 'Официальный' };

const json = async (url) => {
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
export const fetchRates = async (arsSource = 'cripto') => {
  const [world, ars] = await Promise.allSettled([json('https://open.er-api.com/v6/latest/USD'), json('https://dolarapi.com/v1/dolares')]);
  const out = {};
  if (world.status === 'fulfilled') for (const c of ['EUR', 'RUB', 'ARS']) if (world.value.rates?.[c] > 0) out[c] = world.value.rates[c];
  if (ars.status === 'fulfilled') {
    const q = ars.value.find((x) => x.casa === arsSource);
    if (q?.compra > 0) out.ARS = q.compra; // compra — сколько песо дают за доллар
  } else if (arsSource !== 'oficial') delete out.ARS; // официальный курс вместо выбранного был бы обманом
  return out;
};
