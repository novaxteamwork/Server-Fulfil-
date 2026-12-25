#!/usr/bin/env bash
# Khởi động một chạm: cài thư viện (lần đầu) → migrate → seed Demo → build giao diện → chạy server → mở trình duyệt.
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Cần cài Node.js >= 22.13: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --cache ./.npm-cache
export NODE_OPTIONS="--no-warnings=ExperimentalWarning"
# Công cụ cắt nhãn (Python + PyMuPDF) và đọc mã vạch (Apple Vision, macOS)
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv && .venv/bin/pip install -q pymupdf || echo "⚠ Không cài được PyMuPDF — nhãn sẽ không được cắt"; fi
if [ ! -x tools/bin/barcode ] && command -v swiftc >/dev/null 2>&1; then mkdir -p tools/bin && swiftc -O tools/barcode.swift -o tools/bin/barcode || echo "⚠ Không biên dịch được công cụ đọc mã vạch"; fi
node server/migrate.js
node server/seed.js --if-empty
if [ ! -f web/dist/index.html ] || [ -n "$(find web/src web/index.html server/logic.js -newer web/dist/index.html 2>/dev/null | head -1)" ]; then npm run build; fi
PORT="${PORT:-5178}"
if lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then echo "Server đã chạy tại http://localhost:$PORT"; else
  (sleep 1.5; open "http://localhost:$PORT" 2>/dev/null || xdg-open "http://localhost:$PORT" 2>/dev/null || true) &
  exec node server/index.js
fi
open "http://localhost:$PORT" 2>/dev/null || true
