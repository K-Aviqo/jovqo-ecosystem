#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-3860}"

echo "============================================================"
echo "  JOVQO 生态系统 v1.0.3 | 作者：JOVQO"
echo "  深松绿+金 · 零遥测 · 永久免费"
echo "============================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js 18+ (https://nodejs.org)"
  exit 1
fi

echo "[启动] 正在启动 JOVQO 本地零遥测服务 (端口: ${PORT})..."
echo "[访问] http://127.0.0.1:${PORT}"
PORT="${PORT}" exec node "${DIR}/server/index.js"
