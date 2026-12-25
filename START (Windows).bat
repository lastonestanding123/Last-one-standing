@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org then run this again. & pause & exit /b)
if not exist node_modules (echo Installing, one time only... & call npm install)
echo.
set /p LINK=Paste your YouTube live link, or type fake to test without YouTube: 
node server.js %LINK%
pause
