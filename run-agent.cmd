@echo off
rem Start the Seraph Agent's server with its page.
rem
rem   run-agent.cmd            - the server and the page on port 8790
rem   run-agent.cmd 8794       - on another port
rem
rem The model key is read from the Hermes profile's .env, so the agent
rem reaches the same model everything else on this machine uses.
rem
rem The agent talks to the model through the TLS front, a small Rust
rem program that does the TLS with the operating system's own stack. The
rem reason is in C:\Users\steph\seraph-tls-front\README.md: Blood's own
rem TLS is pre-alpha and unaudited, and the agent sends a bearer token
rem through it on every turn.
rem
rem The front is told to the agent with --base, not with the environment:
rem the saved settings win over the environment, because a change made
rem through the API has to survive a restart. --base says where the model
rem is today, for this run only.

setlocal
set "AGENT_DIR=C:\Users\steph\seraph-agent"
set "FRONT_DIR=C:\Users\steph\seraph-tls-front"
set "ENV_FILE=C:\Users\steph\AppData\Local\hermes\.env"
set "FRONT_BASE=http://127.0.0.1:8799/v1"

if "%~1"=="" (set "PORT=8790") else (set "PORT=%~1")

if exist "%ENV_FILE%" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ENV_FILE%") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

if "%SERAPH_AGENT_DB%"=="" set "SERAPH_AGENT_DB=%AGENT_DIR%\data"
if "%BLOOD_AGENT_DB%"=="" set "BLOOD_AGENT_DB=%SERAPH_AGENT_DB%"

rem Windows' own tools first.
rem
rem This runs under the Git Bash PATH, which has MSYS's find, grep and
rem timeout in it. cmd.exe would run those instead of Windows' own: MSYS
rem find wants a path where Windows find wants switches, and MSYS find
rem cannot even start from cmd.exe, because the DLL it needs is not on a
rem path cmd.exe can read. So Windows' directories go first.
set "PATH=C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0;%PATH%"

rem Where the agent's skills live.
rem
rem The shared library, so the agent can read the skills every other agent
rem on this machine reads - and write its own there, where a person can
rem see what it wrote and delete it. A skill is a markdown file; the
rem riskiest thing an agent can write is one other agents will pick up.
if "%SERAPH_AGENT_SKILLS%"=="" set "SERAPH_AGENT_SKILLS=C:\Users\steph\AppData\Local\hermes\skills"
if "%BLOOD_AGENT_SKILLS%"=="" set "BLOOD_AGENT_SKILLS=%SERAPH_AGENT_SKILLS%"

rem The other agents' skills.
rem
rem They are all the same shape - a SKILL.md with YAML front matter - so
rem one reader serves them all. The name is what the agent and the page
rem call the root, and the path is where it is.
if "%SERAPH_AGENT_SKILL_ROOTS%"=="" set "SERAPH_AGENT_SKILL_ROOTS=claude=C:\Users\steph\.claude\skills;openclaw=C:\Users\steph\.openclaw\plugin-skills;agents=C:\Users\steph\.agents\skills"

rem The front, if it is built.
set "FRONT=%FRONT_DIR%\target\release\seraph-tls-front.exe"
set "BASE="
if exist "%FRONT%" (
  rem Only start one. A second would fail to bind and leave a confusing
  rem message in the log.
  rem findstr, not find: the PATH this runs under can hold MSYS's find.
  netstat -ano | findstr "127.0.0.1:8799" | findstr "LISTENING" >nul
  if errorlevel 1 (
    start "seraph tls front" /min cmd /c "%AGENT_DIR%\run-front.cmd"
    echo The TLS front is starting on http://127.0.0.1:8799/
    rem A pause, so the front is listening before the agent is used.
    rem ping, not timeout: MSYS's timeout does not understand /t.
    ping -n 3 127.0.0.1 >nul
  ) else (
    echo The TLS front is already running on http://127.0.0.1:8799/
  )
  set "BASE=--base %FRONT_BASE%"
) else (
  echo The TLS front is not built, so the agent will talk to the model directly.
)

cd /d "%AGENT_DIR%"
echo The Seraph Agent is starting on http://127.0.0.1:%PORT%/

rem Detached, so the agent outlives whatever started it.
rem
rem Running the agent in the foreground is right for a person
rem double-clicking this file, and wrong for a script that starts it
rem and then goes away: the agent dies with its parent, taking the
rem page and the API with it. The TLS front already has this treatment
rem - it is started with start /min - so the agent gets it too.
rem
rem A separate script, because a redirect cannot be nested inside a
rem quoted start command in a way cmd.exe parses the way a person
rem expects. That is the same reason run-front.cmd exists.
if not exist "%AGENT_DIR%\data" mkdir "%AGENT_DIR%\data"
if "%~2"=="--foreground" (
  "%AGENT_DIR%\seraph-agent.exe" serve --port %PORT% %BASE%
) else (
  start "seraph agent" /min cmd /c "%AGENT_DIR%\run-agent-foreground.cmd %PORT%"
)

endlocal
