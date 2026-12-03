@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
"%~dp0runtime\python.exe" -m desktop.webapp %*
if errorlevel 1 (
  echo.
  echo Startup failed. Please save the messages above.
  pause
)
endlocal
