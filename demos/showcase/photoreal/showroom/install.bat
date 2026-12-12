@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node "..\..\..\..\tools\fetch-assets.js" showroom %*
exit /b %errorlevel%
