@echo off
TITLE Jojin Media Server - Auto Boot
cd /d "%~dp0"
echo Starting Jojin Media Server...
echo.
REM Start the node server in a minimized window
start /min node server.js
echo Server is launching!
echo Access it at http://localhost:3000
echo.
timeout /t 5
start http://localhost:3000
exit
