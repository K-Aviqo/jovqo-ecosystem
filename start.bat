@echo off
chcp 65001 >nul
setlocal
if "%PORT%"=="" set PORT=3860

echo ============================================================
echo   JOVQO 生态系统 v1.0.4 ^| 作者：JOVQO
echo   深松绿+金 · 零遥测 · 永久免费
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 18+
  pause
  exit /b 1
)

echo [启动] 正在启动 JOVQO 本地零遥测服务 (端口: %PORT%)...
echo [访问] http://127.0.0.1:%PORT%
start "" "http://127.0.0.1:%PORT%"
node "%~dp0server\index.js"
endlocal
