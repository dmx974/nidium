@echo off
setlocal
cd /d "%~dp0"
call npm ci --no-audit --no-fund --cache .\.work\npm-cache
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
node shop\pictures\make.js
if errorlevel 1 exit /b 1
node video-wall\clips\make.js
