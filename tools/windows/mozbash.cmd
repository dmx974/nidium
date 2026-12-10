@ECHO OFF
REM Copyright 2016 Nidium Inc. All rights reserved.
REM Use of this source code is governed by a MIT license
REM that can be found in the LICENSE file.
REM
REM Run a command with the bash of MozillaBuild, in the current directory, with the
REM environment of devenv.cmd (Visual Studio x64, clang-cl, ...) when it isn't
REM set already. Used to build SpiderMonkey with mach, which needs MozillaBuild.
REM
REM usage: tools\windows\mozbash.cmd COMMAND...    e.g. mozbash.cmd ./build.sh release

SETLOCAL
IF NOT DEFINED VCINSTALLDIR (
    CALL "%~dp0devenv.cmd" || EXIT /B 1
)
IF NOT EXIST "%MOZILLABUILD%msys2\usr\bin\bash.exe" (
    ECHO mozbash: MozillaBuild not found in "%MOZILLABUILD%" 1>&2
    EXIT /B 1
)

REM What msys2_shell.cmd -full-path does: the PATH of Windows is kept (clang-cl,
REM link.exe...), behind the directories of MozillaBuild added by its profile.
SET MSYSTEM=MSYS
SET MSYS2_PATH_TYPE=inherit
SET CHERE_INVOKING=1

"%MOZILLABUILD%msys2\usr\bin\bash.exe" -l -c "%*"
EXIT /B %ERRORLEVEL%
