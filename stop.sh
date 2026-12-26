#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -f run/server.pid ]]; then echo 'Активный процесс English Trainer не найден.'; exit 0; fi
pid="$(cat run/server.pid)"
if [[ ! "$pid" =~ ^[0-9]+$ ]]; then rm -f run/server.pid; echo 'Файл PID повреждён; процессы не остановлены.'; exit 0; fi
if ! kill -0 "$pid" 2>/dev/null; then rm -f run/server.pid; echo 'Процесс уже остановлен.'; exit 0; fi
args="$(ps -p "$pid" -o args= 2>/dev/null || true)"
project_root="$(pwd -P)"
process_cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
if [[ "$args" != *"scripts/launcher.mjs"* || "$process_cwd" != "$project_root" ]]; then
  rm -f run/server.pid
  echo 'PID не принадлежит этому English Trainer; другие процессы не остановлены.'
  exit 2
fi
kill -TERM "$pid"
for _ in {1..30}; do
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 0.1
done
rm -f run/server.pid
echo "English Trainer остановлен (PID $pid)."
