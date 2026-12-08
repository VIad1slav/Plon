@echo off
chcp 65001 >nul
rem Plon launcher: double-click to start. Close the window to stop the server.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
if errorlevel 1 pause
