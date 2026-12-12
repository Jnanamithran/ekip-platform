@echo off
setlocal
pushd "%~dp0apps\backend" || exit /b 1
node src/scripts/reset-local-database.js
set "EKIP_RESET_EXIT=%errorlevel%"
popd
exit /b %EKIP_RESET_EXIT%
