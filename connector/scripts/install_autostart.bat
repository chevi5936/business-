@echo off
rem Registers "OrderBot Import" in Windows Task Scheduler: starts the folder import (minimized)
rem when this Windows user logs on. Runs as the current user, no admin rights, no password stored.
schtasks /Create /TN "OrderBot Import" /SC ONLOGON /RL LIMITED /F /TR "cmd.exe /c start \"OrderBot\" /min \"%~dp0folder_import_service.bat\""
if errorlevel 1 (echo FAILED & pause & exit /b 1)
echo OK: OrderBot Import will start at every logon. Log: %~dp0..\logs\folder_import.log
pause
