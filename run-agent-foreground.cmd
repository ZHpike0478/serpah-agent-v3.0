@echo off
rem The Seraph Agent, with its output in a log.
rem
rem run-agent.cmd starts this detached, so the agent keeps running when
rem whatever started run-agent.cmd goes away. Running it directly is
rem fine too.
set "AGENT_DIR=C:\Users\steph\seraph-agent"
if "%~1"=="" (set "PORT=8790") else (set "PORT=%~1")

rem The model key, read from the Hermes profile's .env.
rem
rem This script loads it itself, rather than relying on whoever started
rem it to have done so: started on its own, the agent would come up
rem with no key and every turn would fail with a 500 that says
rem nothing about the reason.
set "ENV_FILE=C:\Users\steph\AppData\Local\hermes\.env"
if exist "%ENV_FILE%" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ENV_FILE%") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

rem A log of its own, named for the port.
rem
rem One log for every instance does not work: the running agent holds
rem its log open, so a second agent cannot open it and says "The
rem process cannot access the file because it is being used by another
rem process" - which is a confusing way to say the port is taken.
set "LOG=%AGENT_DIR%\data\agent-%PORT%.log"
set "BASE="
if exist "%AGENT_DIR%\..\seraph-tls-front\target\release\seraph-tls-front.exe" set "BASE=--base http://127.0.0.1:8799/v1"
cd /d "%AGENT_DIR%"
if not exist "%AGENT_DIR%\data" mkdir "%AGENT_DIR%\data"
"%AGENT_DIR%\seraph-agent.exe" serve --port %PORT% %BASE% >> "%LOG%" 2>&1
