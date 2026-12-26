import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForServer(url, child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Сервер завершился с кодом ${child.exitCode}`);
    try { return await fetch(url); } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  throw new Error('Локальный HTTP-сервер не запустился за 6 секунд.');
}

test('локальный HTTP-сервер отдаёт приложение и словарь без кеширования', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['scripts/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (data) => { logs += data.toString(); });
  child.stderr.on('data', (data) => { logs += data.toString(); });
  const base = `http://127.0.0.1:${port}`;
  try {
    const page = await waitForServer(`${base}/`, child);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /English Trainer/);
    assert.match(html, /\/vendor\/react\.production\.min\.js/);
    assert.match(html, /\/assets\/main\.js/);

    for (const url of ['/styles.css', '/assets/main.js', '/assets/logic.js', '/assets/db.js', '/vendor/react.production.min.js', '/vendor/react-dom.production.min.js']) {
      const response = await fetch(`${base}${url}`);
      assert.equal(response.status, 200, `${url} должен отдаваться`);
      assert.ok((await response.arrayBuffer()).byteLength > 0, `${url} не должен быть пустым`);
    }

    const dictionaryResponse = await fetch(`${base}/data/dictionary.json`);
    assert.equal(dictionaryResponse.status, 200);
    assert.match(dictionaryResponse.headers.get('cache-control') || '', /no-store/);
    const dictionary = await dictionaryResponse.json();
    assert.equal(dictionary.entries.length, 1000);

    const missing = await fetch(`${base}/missing-resource`);
    assert.equal(missing.status, 404);
    const sourceFile = await fetch(`${base}/src/main.ts`);
    assert.equal(sourceFile.status, 404, 'исходники не должны раздаваться через локальный runtime-сервер');
    const promptFile = await fetch(`${base}/english_trainer_master_prompt.md`);
    assert.equal(promptFile.status, 404, 'входные документы не должны раздаваться через локальный runtime-сервер');
    const traversal = await fetch(`${base}/..%2f..%2fetc%2fpasswd`);
    assert.ok([403, 404].includes(traversal.status));
    assert.match(logs, /127\.0\.0\.1/);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
