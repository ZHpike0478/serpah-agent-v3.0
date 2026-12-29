@echo off
rem Start the Blood agent's server with its page.
rem
rem   run-agent.cmd            - the server and the page on port 8790
rem   run-agent.cmd 8794       - on another port
rem
rem The model key is read from the Hermes profile's .env, so the agent
rem reaches the same model everything else on this machine uses.
rem
rem The agent talks to the model through the TLS front, a small Rust
rem program that does the TLS with the operating system's own stack. The
rem reason is in C:\Users\steph\blood-tls-front\README.md: Blood's own
rem TLS is pre-alpha and unaudited, and the agent sends a bearer token
rem through it on every turn. If the front is not running the agent
rem falls back to talking to the model directly, which is fine on a
rem machine you trust and not fine on one you do not.

setlocal
set "AGENT_DIR=C:\Users\steph\blood-agent"
set "FRONT_DIR=C:\Users\steph\blood-tls-front"
set "ENV_FILE=C:\Users\steph\AppData\Local\hermes\.env"

if "%~1"=="" (set "PORT=8790") else (set "PORT=%~1")

if exist "%ENV_FILE%" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ENV_FILE%") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

if "%BLOOD_AGENT_DB%"=="" set "BLOOD_AGENT_DB=%AGENT_DIR%\data"

rem The front, if it is built.
set "FRONT=%FRONT_DIR%\target\release\blood-tls-front.exe"
if exist "%FRONT%" (
  rem Only start one: a second one would fail to bind and leave a
  confusing message in the log.
  netstat -ano | find "127.0.0.1:8799" | find "LISTENING" >nul
  if errorlevel 1 (
    start "blood tls front" /min cmd /c "%AGENT_DIR%\run-front.cmd"
    echo The TLS front is starting on http://127.0.0.1:8799/
    rem A pause, so the front is listening before the agent is used.
    rem `ping` rather than `timeout`: the PATH here can hold MSYS's
    rem timeout, which does not understand /t.
    ping -n 3 127.0.0.1 >nul
  ) else (
    echo The TLS front is already running on http://127.0.0.1:8799/
  )
  set "BLOOD_AGENT_BASE=http://127.0.0.1:8799/v1"
) else (
  echo The TLS front is not built, so the agent will talk to the model directly.
)

cd /d "%AGENT_DIR%"
echo The Blood agent is starting on http://127.0.0.1:%PORT%/
"%AGENT_DIR%\blood-agent.exe" serve --port %PORT%
endlocal
