@echo off
chcp 65001 >nul
title TCS Mobile v2.39 - LAN Mobilni Pokretac
cd /d "%~dp0"
echo.
echo Pokrecem TCS Mobile (odvojeni projekt u F:\tcs-mobile)...
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo [GRESKA] Node.js nije pronadjen u PATH-u. Instaliraj Node.js LTS.
    pause
    exit /b 1
)
node "%~dp0server-mobile.js"
pause
