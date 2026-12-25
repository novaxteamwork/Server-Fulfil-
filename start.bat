@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Can cai Node.js ^>= 22.13 tu https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --cache .\.npm-cache
set NODE_OPTIONS=--no-warnings=ExperimentalWarning
if not exist .venv\Scripts\python.exe (python -m venv .venv && .venv\Scripts\pip install -q pymupdf)
node server\migrate.js
node server\seed.js --if-empty
if not exist web\dist\index.html call npm run build
start "" http://localhost:5178
node server\index.js
