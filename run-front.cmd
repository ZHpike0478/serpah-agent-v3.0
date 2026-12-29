@echo off
rem The TLS front, with its output in a log file.
rem
rem A separate script so the agent's launcher does not have to nest a
rem redirect inside a quoted `start` command, which cmd.exe parses in
rem ways nobody can remember.
set "FRONT=C:\Users\steph\blood-tls-front\target\release\blood-tls-front.exe"
set "LOG=C:\Users\steph\blood-agent\data\tls-front.log"
if not exist "C:\Users\steph\blood-agent\data" mkdir "C:\Users\steph\blood-agent\data"
"%FRONT%" >> "%LOG%" 2>&1
