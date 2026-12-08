@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0runtime\python.exe" goto bundled
py -3.13 -c "import sys" >nul 2>&1
if not errorlevel 1 goto launcher
python -B -X utf8 -u "%~dp0app\launch.py" cafe %*
goto finish

:launcher
py -3.13 -B -X utf8 -u "%~dp0app\launch.py" cafe %*
goto finish

:bundled
"%~dp0runtime\python.exe" -B -X utf8 -u "%~dp0app\launch.py" cafe %*

:finish
set "status=%errorlevel%"
if not "%status%"=="0" pause
exit /b %status%
