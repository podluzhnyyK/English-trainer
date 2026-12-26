@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE_EXE="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE (
  echo [ОШИБКА] Node.js не найден.
  echo Установите Node.js LTS с официального сайта https://nodejs.org/ и повторите запуск.
  pause
  exit /b 1
)

if not exist "public\data\dictionary.json" (
  echo [ОШИБКА] Не найден public\data\dictionary.json.
  echo Восстановите исходный файл словаря в папке public\data.
  pause
  exit /b 1
)
if not exist "public\assets\main.js" (
  echo [ОШИБКА] Не найдены скомпилированные файлы приложения.
  echo Если установлен npm, выполните: npm install, затем npm run build:core.
  pause
  exit /b 1
)
if not exist "public\vendor\react.production.min.js" (
  echo [ОШИБКА] Не найден локальный React runtime.
  pause
  exit /b 1
)
if not exist "public\vendor\react-dom.production.min.js" (
  echo [ОШИБКА] Не найден локальный ReactDOM runtime.
  pause
  exit /b 1
)
if not exist "public\assets\logic.js" (
  echo [ОШИБКА] Не найден модуль логики приложения.
  pause
  exit /b 1
)
if not exist "public\assets\db.js" (
  echo [ОШИБКА] Не найден модуль базы данных.
  pause
  exit /b 1
)
if not exist "styles.css" (
  echo [ОШИБКА] Не найден файл стилей.
  pause
  exit /b 1
)
if not exist "scripts\launcher.mjs" (
  echo [ОШИБКА] Не найден сценарий локального запуска.
  pause
  exit /b 1
)
if not exist "run" mkdir "run"

start "English Trainer server" /min "%NODE_EXE%" "%CD%\scripts\launcher.mjs"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Sleep -Milliseconds 500; $deadline=(Get-Date).AddSeconds(20); while ((Get-Date) -lt $deadline) { if (-not (Test-Path 'run\server.pid')) { exit 2 }; try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4173/' -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content -match '<title>English Trainer') { exit 0 } } catch {}; Start-Sleep -Milliseconds 300 }; exit 1"
if errorlevel 1 (
  echo [ОШИБКА] Локальный сервер не запустился или порт 4173 занят.
  echo Проверьте сообщение в окне сервера. Другие процессы Node.js не затронуты.
  pause
  exit /b 1
)

start "" "http://127.0.0.1:4173"
echo English Trainer запущен: http://127.0.0.1:4173
echo Для остановки используйте stop.bat.
endlocal
