@echo off
rem Start the Blood agent's server with its page.
rem
rem   run-agent.cmd            - the server and the page on port 8790
rem   run-agent.cmd 8794       - on another port
rem
rem The model key is read from the Hermes profile's .env, so the agent
rem reaches the same model everything else on this machine uses.

setlocal
set "AGENT_DIR=C:\Users\steph\blood-agent"
set "ENV_FILE=C:\Users\steph\AppData\Local\hermes\.env"

if "%~1"=="" (set "PORT=8790") else (set "PORT=%~1")

if exist "%ENV_FILE%" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ENV_FILE%") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

if "%BLOOD_AGENT_DB%"=="" set "BLOOD_AGENT_DB=%AGENT_DIR%\data"

cd /d "%AGENT_DIR%"
echo The Blood agent is starting on http://127.0.0.1:%PORT%/
"%AGENT_DIR%\blood-agent.exe" serve --port %PORT%
endlocal
