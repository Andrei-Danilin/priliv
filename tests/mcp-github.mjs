// Подключается через --import: заменяет GitHub файлом на диске, чтобы проверить настоящий процесс MCP-сервера.
import fs from 'node:fs';
const path = process.env.TEST_GITHUB;
globalThis.fetch = async (url, init) => {
  const db = JSON.parse(fs.readFileSync(path, 'utf8'));
  const reply = (status, body) => new Response(JSON.stringify(body ?? {}), { status });
  if (init.headers.Authorization !== 'Bearer t0k') return reply(401);
  if (url.endsWith('/repos/me/data')) return reply(200, { private: true });
  const name = url.split('/contents/')[1];
  if (init.method !== 'PUT') return db[name] ? reply(200, db[name]) : reply(404);
  const b = JSON.parse(init.body);
  if ((db[name]?.sha ?? undefined) !== b.sha) return reply(409);
  db[name] = { content: b.content, sha: String(Number(b.sha ?? 0) + 1) };
  fs.writeFileSync(path, JSON.stringify(db));
  return reply(200);
};
