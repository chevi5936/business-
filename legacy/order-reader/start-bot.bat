@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Installing...
  call npm install
)
if not exist .env (
  copy .env.example .env >nul
  echo Fill in the .env file, save it, then run start-bot.bat again.
  notepad .env
  exit /b
)
node bot.js
pause
