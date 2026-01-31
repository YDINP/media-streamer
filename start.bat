@echo off
echo Starting Media Streamer...
cd /d "%~dp0"
npm install
start "" node server.js
timeout /t 2 >nul
echo.
echo Starting Cloudflare Tunnel...
cloudflared tunnel --url http://localhost:3456
