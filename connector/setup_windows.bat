@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY="
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if not defined PY if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined PY (
  where py >nul 2>nul || (echo Python 3.12+ is required: https://www.python.org/downloads/windows/ & pause & exit /b 1)
)
if not exist .venv (
  if defined PY ("%PY%" -m venv .venv) else (py -3 -m venv .venv)
)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
python -m pip install -r requirements.txt || (echo install failed & pause & exit /b 1)
if not exist .env copy .env.example .env
echo.
echo Done. Next: create_admin.bat
pause
