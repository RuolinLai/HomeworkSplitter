@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Please install Node.js 24 or newer from https://nodejs.org
  echo 没有找到 Node.js。请先到 https://nodejs.org 安装 Node.js 24 或更新版本。
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing dependencies... / 第一次运行，正在安装依赖……
  call npm install || goto :fail
)

if not exist web\dist\index.html (
  echo Building the web page... / 正在构建网页……
  call npm run build || goto :fail
)

title Homework
node server/index.ts --open
goto :eof

:fail
echo Failed to start. Please send the error message above to the developer.
echo 启动失败，请把上面的错误信息发给开发者。
pause
