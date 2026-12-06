@echo off
rem One process retains refreshed Node PATH; no persistent execution policy change.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap-win.ps1" -Pack %*
exit /b %ERRORLEVEL%
