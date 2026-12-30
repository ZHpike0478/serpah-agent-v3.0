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
rem The build tools live in MSYS2's bin directory. Without this the agent's
rem shell cannot find cmake, ninja or make, and a build that needs them
rem stops with "cmake is not recognized as an internal or external command".
rem
rem The agent sets a Windows-first PATH for its commands, and it inherits
rem this one, so putting MSYS2 here is what makes it findable.
if exist "C:\Users\steph\ruby40\msys64\usr\bin" set "PATH=C:\Users\steph\ruby40\msys64\usr\bin;%PATH%"
rem ucrt64 comes LAST of the two, so it is FIRST in the PATH: the
rem cmake in usr\bin is an MSYS2 build that works in POSIX paths
rem (/ucrt64/bin/cc.exe) and cannot drive a native Windows build,
rem while the one in ucrt64\bin is a native Windows build that matches
rem the gcc beside it.
if exist "C:\Users\steph\ruby40\msys64\ucrt64\bin" set "PATH=C:\Users\steph\ruby40\msys64\ucrt64\bin;%PATH%"

cd /d "%AGENT_DIR%"
if not exist "%AGENT_DIR%\data" mkdir "%AGENT_DIR%\data"
"%AGENT_DIR%\seraph-agent.exe" serve --port %PORT% %BASE% >> "%LOG%" 2>&1
