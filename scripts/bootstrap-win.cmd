@echo off
rem Process-scoped only. Organization Group Policy still takes precedence.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap-win.ps1" %*
exit /b %ERRORLEVEL%
