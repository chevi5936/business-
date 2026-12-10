@echo off
chcp 65001 >nul
rem Same as folder_import.bat, but for automatic start: no pause, output goes to logs\folder_import.log
call "%~dp0masofon_env.bat"
cd /d "%~dp0.."
if not exist logs mkdir logs
if exist .venv\Scripts\python.exe (set PY=.venv\Scripts\python.exe) else (set PY=python)
set PYTHONIOENCODING=utf-8
echo ===== %date% %time% start >> logs\folder_import.log
%PY% -m tools.folder_import --loop >> logs\folder_import.log 2>&1
echo ===== %date% %time% stopped, exit code %errorlevel% >> logs\folder_import.log
