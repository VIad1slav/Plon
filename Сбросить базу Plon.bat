@echo off
chcp 65001 >nul
rem Deletes the local database and loads fresh demo data, then starts Plon.
choice /M "Delete all data in the local Plon database and load demo data again"
if errorlevel 2 exit /b
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" -ResetDb
if errorlevel 1 pause
