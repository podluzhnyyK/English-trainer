import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pidDir = path.join(root, 'run');
const pidFile = path.join(pidDir, 'server.pid');
const viteEntry = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
fs.mkdirSync(pidDir, { recursive: true });

if (fs.existsSync(pidFile)) {
  const oldPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
  if (Number.isInteger(oldPid) && oldPid > 0) {
    try { process.kill(oldPid, 0); console.error(`English Trainer уже запущен (PID ${oldPid}).`); process.exit(2); }
    catch { fs.rmSync(pidFile, { force: true }); }
  }
}

const useVite = fs.existsSync(viteEntry);
const command = process.execPath;
const args = useVite
  ? [viteEntry, '--host', '127.0.0.1', '--port', '4173', '--strictPort']
  : [path.join(root, 'scripts', 'server.mjs')];
const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, PORT: '4173' } });
fs.writeFileSync(pidFile, String(process.pid), 'utf8');
console.log(useVite ? 'Режим Vite: используется установленный локальный dev-сервер.' : 'Режим без установки npm-пакетов: используется встроенный Node.js HTTP-сервер.');

let stopping = false;
function cleanup(code = 0) {
  if (stopping) return;
  stopping = true;
  try { fs.rmSync(pidFile, { force: true }); } catch {}
  process.exit(code);
}
function stopChild(signal = 'SIGTERM') {
  try { child.kill(signal); } catch {}
}
process.on('SIGINT', () => { stopChild('SIGINT'); cleanup(0); });
process.on('SIGTERM', () => { stopChild('SIGTERM'); cleanup(0); });
child.on('error', (error) => { console.error('Не удалось запустить локальный сервер:', error.message); cleanup(1); });
child.on('exit', (code) => cleanup(code || 0));
