@echo off
rem The demos one by one, in a normal window each: close it to get the next.
rem   tools\windows\demo-tour.cmd [-From physics] [-Only kit] [-IncludeWip]
rem See demo-tour.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0demo-tour.ps1" %*
