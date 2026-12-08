@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0runtime\python.exe" goto bundled
py -3.13 -c "import sys" >nul 2>&1
if not errorlevel 1 goto launcher
python -B -X utf8 "%~dp0app\paths.py"
goto finish

:launcher
py -3.13 -B -X utf8 "%~dp0app\paths.py"
goto finish

:bundled
"%~dp0runtime\python.exe" -B -X utf8 "%~dp0app\paths.py"

:finish
set "status=%errorlevel%"
if not "%status%"=="0" pause
exit /b %status%
