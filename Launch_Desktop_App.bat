@echo off
set "APP_HTML=%~dp0index.html"
set "APP_URL=file:///%APP_HTML:\=/%"

:: Try opening as a standalone frameless desktop app window in Edge or Chrome
where msedge >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    start "" msedge --app="%APP_URL%"
    exit /b 0
)

if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --app="%APP_URL%"
    exit /b 0
)

if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --app="%APP_URL%"
    exit /b 0
)

:: Fallback to default browser
start "" "%APP_HTML%"
