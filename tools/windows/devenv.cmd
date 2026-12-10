@ECHO OFF
REM Copyright 2016 Nidium Inc. All rights reserved.
REM Use of this source code is governed by a MIT license
REM that can be found in the LICENSE file.
REM
REM Developer environment to build nidium on Windows: the x64 environment of
REM Visual Studio (headers and libraries of MSVC and of the Windows SDK, used by
REM clang-cl), then the tools of the build first in the PATH.
REM
REM usage: tools\windows\devenv.cmd           (in cmd.exe, changes the current one)
REM        cmd /k tools\windows\devenv.cmd    (opens a new one)
REM
REM NIDIUM_TOOLS is where LLVM, NASM, Strawberry Perl and MozillaBuild are,
REM %USERPROFILE%\nidium-tools by default (see the Windows section of README.md).

IF NOT DEFINED NIDIUM_TOOLS SET "NIDIUM_TOOLS=%USERPROFILE%\nidium-tools"

SET "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
IF NOT EXIST "%VSWHERE%" (
    ECHO devenv: vswhere.exe not found, install Visual Studio 2022 or its Build Tools 1>&2
    EXIT /B 1
)
SET "VSROOT="
FOR /F "usebackq tokens=*" %%I IN (`"%VSWHERE%" -latest -products * -version [17.0^,18.0^) -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) DO SET "VSROOT=%%I"
IF NOT DEFINED VSROOT (
    ECHO devenv: no Visual Studio 2022 with the x64 C++ tools found 1>&2
    EXIT /B 1
)
REM vcvars64.bat runs vswhere.exe too, from the PATH
SET "PATH=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer;%PATH%"
CALL "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" >NUL || EXIT /B 1

REM clang-cl, lld-link and llvm-lib before the ones of Visual Studio, if any.
REM Only perl\bin of Strawberry Perl: its c\bin has gcc and make, which CMake
REM would find. The GNU make of Strawberry Perl (mingw32-make.exe and its 2 DLLs)
REM is copied in make\ as mozmake.exe, the name the build of SpiderMonkey looks for
REM first (mach would download its own otherwise).
SET "PATH=%NIDIUM_TOOLS%\llvm\bin;%NIDIUM_TOOLS%\nasm;%NIDIUM_TOOLS%\make;%NIDIUM_TOOLS%\strawberry-perl\perl\site\bin;%NIDIUM_TOOLS%\strawberry-perl\perl\bin;%USERPROFILE%\.cargo\bin;%PATH%"

REM MozillaBuild (the shell mach needs to build SpiderMonkey). Its profile starts
REM an ssh-agent and loads the keys of ~/.ssh unless this is set.
SET "MOZILLABUILD=%NIDIUM_TOOLS%\mozilla-build\"
SET "EXTERNAL_TO_MOZILLABUILD_SSH_DIR=%SystemRoot%\System32\OpenSSH\"

SET "CC=clang-cl"
SET "CXX=clang-cl"

EXIT /B 0
