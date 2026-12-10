@echo off
rem Removes the automatic start. Does not touch Hashavshevet or Masofon 2.
schtasks /Delete /TN "OrderBot Import" /F
pause
