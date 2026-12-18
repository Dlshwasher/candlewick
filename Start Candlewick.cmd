@echo off
rem Candlewick launcher: starts the local server if it isn't already running, then opens the app in your browser.
rem The server runs in a minimized window titled "Candlewick server". Close that window to stop it.
setlocal
set "PORT=8080"

call :isup
if not errorlevel 1 goto open

start "Candlewick server - close this window to stop" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port %PORT%

rem Wait up to about 20 seconds for the server to answer.
for /l %%i in (1,1,20) do (
  call :isup
  if not errorlevel 1 goto open
  ping -n 2 127.0.0.1 >nul
)
echo The Candlewick server didn't start. Check the "Candlewick server" window for an error.
pause
exit /b 1

:open
start "" "http://localhost:%PORT%/"
exit /b 0

:isup
powershell -NoProfile -Command "$c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', %PORT%); exit 0 } catch { exit 1 } finally { $c.Close() }"
exit /b %errorlevel%
