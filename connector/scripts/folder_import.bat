@echo off
chcp 65001 >nul
rem OrderBot: imports every Excel order dropped into "Documents\OrderBot\הזמנות לקליטה"
rem into Hashavshevet PRACTICE company as UNISSUED drafts. Checks every 60 seconds. Window stays open.
call "%~dp0masofon_env.bat"
cd /d "%~dp0.."
if exist .venv\Scripts\python.exe (set PY=.venv\Scripts\python.exe) else (set PY=python)
%PY% -m tools.folder_import --loop
pause
