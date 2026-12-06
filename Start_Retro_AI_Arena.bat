@echo off
title Retro AI Arena
cd /d "%~dp0"
if not exist "public\cores\genesis_plus_gx_libretro.wasm" (
  echo Downloading offline emulator cores (one-time setup)...
  call npm run setup
)
echo Starting Retro AI Arena on http://localhost:8765 ...
start "" "http://localhost:8765"
node server.js
pause
