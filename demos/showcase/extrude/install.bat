@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node "..\..\..\tools\fetch-assets.js" extrude %*
exit /b %errorlevel%
