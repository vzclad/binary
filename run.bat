@echo off
setlocal
title Binary Pattern Bot Server
cd /d "%~dp0server" || (echo "server" folder nahi mila. Poora repo unzip karein, sirf extension folder nahi. & pause & exit /b 1)

rem ---- Python dhoondo: pehle "py -3", phir "python" ----
set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY (python --version >nul 2>nul && set "PY=python")
if not defined PY (python3 --version >nul 2>nul && set "PY=python3")
rem PATH mein na ho to aam install folders dekho
if not defined PY for /d %%D in ("%LocalAppData%\Programs\Python\Python3*" "%ProgramFiles%\Python3*" "C:\Python3*" "%AppData%\Python\Python3*") do if exist "%%~D\python.exe" set "PY="%%~D\python.exe""
if not defined PY (
  echo Python 3 nahi mila.
echo Agar install hai to: Python installer dobara chalayein, "Modify" chunein aur "Add Python to environment variables" tick karein.
  echo 1. https://www.python.org/downloads/ se Python 3.11 ya 3.12 install karein.
  echo 2. Install screen par "Add python.exe to PATH" zaroor tick karein.
  echo 3. Ye window band karke run.bat dobara chalayein.
  pause & exit /b 1
)
echo Python: & %PY% --version

if not exist "venv\Scripts\python.exe" (
  echo Pehli dafa setup: packages install ho rahe hain, 5-10 minute lag sakte hain...
  %PY% -m venv venv || (echo venv banane mein masla. & pause & exit /b 1)
  "venv\Scripts\python.exe" -m pip install --upgrade pip
  "venv\Scripts\python.exe" -m pip install -r requirements.txt || (echo Install fail hua. Internet check karein. & rmdir /s /q venv & pause & exit /b 1)
)
echo.
echo Server chal raha hai. GUI: http://127.0.0.1:8799/
echo Band karne ke liye ye window band karein.
"venv\Scripts\python.exe" app.py
pause
