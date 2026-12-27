@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node tools\open.mjs preview
if errorlevel 1 pause
exit /b

:nonode
echo Node.js is not installed on this PC. Please ask Claude for help.
pause
exit /b 1
