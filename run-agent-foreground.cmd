@echo off
rem The Blood agent, with its output in a log.
rem
rem run-agent.cmd starts this detached, so the agent keeps running when
rem whatever started run-agent.cmd goes away. Running it directly is
rem fine too.
set "AGENT_DIR=C:\Users\steph\blood-agent"
if "%~1"=="" (set "PORT=8790") else (set "PORT=%~1")

rem A log of its own, named for the port.
rem
rem One log for every instance does not work: the running agent holds
rem its log open, so a second agent cannot open it and says "The
rem process cannot access the file because it is being used by another
rem process" - which is a confusing way to say the port is taken.
set "LOG=%AGENT_DIR%\data\agent-%PORT%.log"
set "BASE="
if exist "%AGENT_DIR%\..\blood-tls-front\target\release\blood-tls-front.exe" set "BASE=--base http://127.0.0.1:8799/v1"
cd /d "%AGENT_DIR%"
if not exist "%AGENT_DIR%\data" mkdir "%AGENT_DIR%\data"
"%AGENT_DIR%\blood-agent.exe" serve --port %PORT% %BASE% >> "%LOG%" 2>&1
