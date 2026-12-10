@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Installing...
  call npm install
)
if not exist .env (
  copy .env.example .env >nul
  echo Please put your ANTHROPIC_API_KEY in the .env file, then run again.
  notepad .env
  exit /b
)
start "" http://localhost:3000
node server.js
pause
