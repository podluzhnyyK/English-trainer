import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(root, 'public');
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function resolveFile(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  if (decoded.split('/').includes('..')) return null;
  let filePath;
  if (decoded === '/' || decoded === '/index.html') filePath = path.join(root, 'index.html');
  else if (decoded === '/styles.css') filePath = path.join(root, 'styles.css');
  else if (['/assets/', '/data/', '/vendor/'].some((prefix) => decoded.startsWith(prefix))) filePath = path.join(publicRoot, decoded.replace(/^\//, ''));
  else return undefined;
  const resolved = path.resolve(filePath);
  const allowed = [root, publicRoot].some((base) => resolved === base || resolved.startsWith(base + path.sep));
  return allowed ? resolved : null;
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Method Not Allowed'); return;
  }
  const filePath = resolveFile(req.url || '/');
  if (filePath === null) { res.writeHead(403); res.end('Forbidden'); return; }
  if (filePath === undefined) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
  fs.stat(filePath, (statError, stat) => {
    if (statError || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return; }
    const headers = {
      'Content-Type': contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': filePath.endsWith('dictionary.json') ? 'no-store, no-cache, must-revalidate' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    };
        if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      res.end();
      return;
    }

    if (filePath === path.join(root, 'index.html')) {
      fs.readFile(filePath, 'utf8', (readError, html) => {
        if (readError) {
          res.writeHead(500, {
            'Content-Type': 'text/plain; charset=utf-8'
          });
          res.end('Internal Server Error');
          return;
        }

        res.writeHead(200, headers);
        res.end(html.replaceAll('%BASE_URL%', '/'));
      });
      return;
    }

    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Порт ${port} уже занят. Закройте другое приложение на 127.0.0.1:${port} или остановите предыдущий English Trainer через stop.bat.`);
  } else console.error('Ошибка локального сервера:', error);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`English Trainer запущен: http://${host}:${port}`);
  console.log('Сервер доступен только на этом компьютере. Для остановки используйте stop.bat.');
});
