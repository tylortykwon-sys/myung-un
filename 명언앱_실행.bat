@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  =============================================
echo    한 문장 서재 (명언 앱) 을 실행합니다...
echo  =============================================
echo.
start "" "http://127.0.0.1:3456"
node server.js
pause
