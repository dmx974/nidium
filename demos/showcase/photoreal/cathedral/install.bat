@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node "..\..\..\..\tools\fetch-assets.js" cathedral %*
exit /b %errorlevel%
