@echo off
setlocal
chcp 65001 >nul
"%~dp0运行时\python.exe" -B -X utf8 -u "%~dp0程序\launch.py" cafe %*
if errorlevel 1 pause
