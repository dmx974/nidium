@echo off
setlocal
cd /d "%~dp0"
call npm ci --prefix tools --ignore-scripts --no-audit --no-fund --cache .\build\npm-cache
if errorlevel 1 exit /b 1
node tools\install.mjs %*
if errorlevel 1 exit /b 1
if not defined KALDRON_HOME set "KALDRON_HOME=%~dp0..\..\..\Kaldron"
if exist "%KALDRON_HOME%\data\figures\User\Michone Sheet v0.24.nxn" node tools\build-kaldron.mjs
