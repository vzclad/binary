@echo off
title Binary Pattern Bot Server
cd /d %~dp0server
where python >/dev/null 2>/dev/null || (echo Python 3 install nahi hai. https://www.python.org/downloads/ se install karein aur "Add to PATH" tick karein. & pause & exit /b 1)
if not exist venv (
  echo Pehli dafa setup ho raha hai, packages install ho rahe hain. 5-10 minute lag sakte hain...
  python -m venv venv || (echo venv banane mein masla & pause & exit /b 1)
  venv\Scripts\python -m pip install --upgrade pip
  venv\Scripts\pip install -r requirements.txt || (echo Install fail hua & rmdir /s /q venv & pause & exit /b 1)
)
echo Server chal raha hai. GUI: http://127.0.0.1:8765/  (band karne ke liye ye window band karein)
venv\Scripts\python app.py
pause
