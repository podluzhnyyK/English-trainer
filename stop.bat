@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if not exist "run\server.pid" (
  echo Активный процесс English Trainer не найден.
  exit /b 0
)
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] Не найден PowerShell. Для безопасной остановки проверьте процесс вручную.
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%CD%\scripts\stop-windows.ps1" -ProjectRoot "%CD%" -PidFile "%CD%\run\server.pid"
set "STOP_CODE=%ERRORLEVEL%"
endlocal & exit /b %STOP_CODE%
