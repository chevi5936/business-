@echo off
chcp 65001 >nul
cd /d "%~dp0"
set /p U=Username (example: kika): 
if "%U%"=="" (echo No username & pause & exit /b 1)
echo Password: at least 10 characters. Typing is hidden.
.venv\Scripts\python.exe -m app.manage create-user %U% admin
pause
