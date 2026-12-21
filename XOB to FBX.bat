@echo off
title CDD Darkline - xob to fbx
color 0D
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
	echo.
	echo   This needs Node.js, which is free. Get the LTS version from https://nodejs.org
	echo   Install it, then start this again.
	echo.
	pause
	exit /b 1
)
start "CDD Darkline - xob to fbx" /min node xob_app.mjs %*
