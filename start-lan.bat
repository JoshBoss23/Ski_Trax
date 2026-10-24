@echo off
cd /d "%~dp0"
echo Starting Ski Trax LAN server...
powershell -ExecutionPolicy Bypass -File "%~dp0start.ps1" -Lan
pause
