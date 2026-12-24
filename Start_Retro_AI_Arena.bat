@echo off
chcp 65001 >nul
title Retro AI Console
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Install Node.js LTS from https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing Node dependencies...
  call npm install
)

if not exist "public\cores\genesis_plus_gx_libretro.wasm" (
  echo Downloading offline emulator cores - one-time setup...
  call npm run setup
)

echo Starting Retro AI Console on http://localhost:8765 ...
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:8765'"
node server.js
if errorlevel 1 (
  echo.
  echo [ERROR] Retro AI Console server exited with code %errorlevel%.
  pause
)
