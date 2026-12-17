@echo off
rem Builds the benchmark in out\ and runs it. See README.md.
setlocal
cd /d "%~dp0"
call ..\..\..\tools\windows\devenv.cmd >NUL || exit /b 1
if not exist out mkdir out
set "WEPOLL=..\..\..\third-party\wepoll"
set "OPTS=/nologo /MD /O2 /DNDEBUG /D_CRT_SECURE_NO_WARNINGS /DWIN32_LEAN_AND_MEAN /DNOMINMAX /I%WEPOLL%"
clang-cl %OPTS% /c %WEPOLL%\wepoll.c /Foout\wepoll.obj || exit /b 1
clang-cl %OPTS% /std:c++20 /EHsc wake.cpp /Foout\wake.obj /Fe:out\wake.exe /link out\wepoll.obj ws2_32.lib winmm.lib advapi32.lib || exit /b 1
out\wake.exe
