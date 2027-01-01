@echo off
setlocal
chcp 65001 >nul
echo BA 3D Studio - 安装换头换身所需的 NumPy 2.4.2
echo 本脚本使用与 start-studio.cmd 相同的 Python 环境，请保持网络连接。
if exist "%~dp0runtime\python.exe" goto bundled
py -3.13 -c "import sys" >nul 2>&1
if not errorlevel 1 goto launcher
python -m pip install --only-binary=:all: numpy==2.4.2
goto finish
:launcher
py -3.13 -m pip install --only-binary=:all: numpy==2.4.2
goto finish
:bundled
"%~dp0runtime\python.exe" -m pip install --only-binary=:all: numpy==2.4.2
:finish
set "status=%errorlevel%"
if "%status%"=="0" (echo 安装完成，请重新启动工作台。) else (echo 安装未完成，请检查上面的提示。)
pause
exit /b %status%
