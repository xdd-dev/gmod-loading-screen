#!/usr/bin/env bash
set -euo pipefail

# GMod 加载页 + FastDL 独立 Linux 服务器一键部署脚本
# 用法:
#   bash deploy_linux.sh [监听端口] [安装目录]
# 示例:
#   bash deploy_linux.sh 8089
#   bash deploy_linux.sh 19245

PORT="${1:-8089}"
INSTALL_DIR="${2:-/opt/gmod-loading-site}"
REPO="xdd-dev/gmod-loading-screen"
BRANCH="main"
SERVICE_NAME="gmod-loading"

echo "=================================================="
echo "  GMod 加载页一键部署 (端口: ${PORT})"
echo "  安装目录: ${INSTALL_DIR}"
echo "=================================================="

if ! command -v python3 >/dev/null 2>&1; then
  echo "[错误] 未检测到 python3，请先安装 python3（如 apt install -y python3 或 yum install -y python3）"
  exit 1
fi

mkdir -p "${INSTALL_DIR}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "[1/4] 正在拉取最新加载页静态资源 (${REPO})..."
DOWNLOADED=0

# 优先使用 curl 下载压缩包（支持国内代理镜像自动兜底）
TAR_URLS=(
  "https://ghfast.top/https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz"
  "https://gh-proxy.com/https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz"
  "https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}"
)

if command -v curl >/dev/null 2>&1; then
  for url in "${TAR_URLS[@]}"; do
    echo "  -> 尝试下载: ${url}"
    if curl -fsSL --connect-timeout 10 --max-time 120 "${url}" -o "${TMP_DIR}/site.tar.gz"; then
      if tar -xzf "${TMP_DIR}/site.tar.gz" -C "${TMP_DIR}" 2>/dev/null; then
        DOWNLOADED=1
        break
      fi
    fi
  done
fi

if [ "${DOWNLOADED}" -eq 0 ] && command -v git >/dev/null 2>&1; then
  echo "  -> 尝试 git clone..."
  if git clone --depth=1 -b "${BRANCH}" "https://github.com/${REPO}.git" "${TMP_DIR}/repo"; then
    DOWNLOADED=1
  fi
fi

if [ "${DOWNLOADED}" -eq 0 ]; then
  echo "[错误] 无法下载仓库文件，请检查服务器网络连通性。"
  exit 1
fi

SRC_DIR="$(find "${TMP_DIR}" -maxdepth 2 -name "index.html" -printf '%h\n' | head -n 1)"
if [ -z "${SRC_DIR}" ] || [ ! -f "${SRC_DIR}/index.html" ]; then
  echo "[错误] 下载的文件中未找到 index.html"
  exit 1
fi

echo "[2/4] 正在同步静态文件到 ${INSTALL_DIR}..."
rm -rf "${INSTALL_DIR}/assets" "${INSTALL_DIR}/fastdl"
cp -a "${SRC_DIR}/." "${INSTALL_DIR}/"
rm -rf "${INSTALL_DIR}/.git"

echo "[3/4] 正在生成轻量高性能 HTTP 服务脚本..."
cat > "${INSTALL_DIR}/serve_static.py" <<'PY'
#!/usr/bin/env python3
import os
import sys
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

SITE_DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8089


class StaticHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=SITE_DIR, **kwargs)

    def end_headers(self):
        path = urllib.parse.urlsplit(getattr(self, "path", "/") or "/").path
        if path.startswith("/assets/") or path.startswith("/fastdl/"):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("X-Frame-Options", "ALLOWALL")
        self.send_header("Connection", "close")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stdout.write("[LoadingHTTP] %s - %s\n" % (self.address_string(), fmt % args))
        sys.stdout.flush()


if __name__ == "__main__":
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), StaticHandler)
    print(f"GMod loading static server listening on 0.0.0.0:{PORT} (dir={SITE_DIR})", flush=True)
    httpd.serve_forever()
PY
chmod +x "${INSTALL_DIR}/serve_static.py"

echo "[4/4] 正在启动并配置后台常驻服务..."
if [ -d /run/systemd/system ] && [ "$(id -u)" -eq 0 ] && command -v systemctl >/dev/null 2>&1; then
  cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=GMod Loading Screen & FastDL Static Server
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/serve_static.py ${PORT}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true
  systemctl restart "${SERVICE_NAME}"
  sleep 1
  systemctl --no-pager -l status "${SERVICE_NAME}" | head -n 12 || true
else
  # 非 systemd 环境（如容器或普通用户）使用 nohup 后台运行
  pkill -f "${INSTALL_DIR}/serve_static.py" 2>/dev/null || true
  sleep 1
  nohup python3 "${INSTALL_DIR}/serve_static.py" "${PORT}" > "${INSTALL_DIR}/server.log" 2>&1 &
  sleep 1
fi

echo ""
echo "=== 本机连通性自检 ==="
if command -v curl >/dev/null 2>&1; then
  HTTP_CODE="$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT}/config.js" || echo "000")"
  echo "  http://127.0.0.1:${PORT}/config.js -> HTTP ${HTTP_CODE}"
  if [ "${HTTP_CODE}" = "200" ]; then
    echo ""
    echo "✅ 部署成功！服务已在 0.0.0.0:${PORT} 稳定运行。"
    echo "   测试预览地址:"
    echo "   http://<你的服务器公网IP>:${PORT}/?mode=mc_bedwars&mapname=bw_ivory_castle"
    echo "   http://<你的服务器公网IP>:${PORT}/?mode=murder&mapname=ttt_cluedo_b5"
    echo ""
    echo "   注意：若该服务器仅对外开放了 19245 端口（而非端口映射到 8089），"
    echo "   请改用 19245 端口运行，或在防火墙/安全组中放行 ${PORT} 端口。"
  else
    echo "⚠️  自检返回 ${HTTP_CODE}，请检查日志: ${INSTALL_DIR}/server.log 或 journalctl -u ${SERVICE_NAME}"
  fi
fi
