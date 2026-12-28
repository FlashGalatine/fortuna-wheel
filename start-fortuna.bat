@echo off
rem Fortuna sidecar launcher — installs deps on first run, then starts the wheel brain.
rem Requires Node >= 18 and Streamer.bot running with its WebSocket Server on :8080.
cd /d "%~dp0"
if not exist node_modules\ws\package.json (
  echo Installing dependencies...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 exit /b 1
)
node fortuna-sidecar.mjs
pause
