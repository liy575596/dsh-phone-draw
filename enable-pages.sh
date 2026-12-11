#!/bin/bash
# enable-pages.sh —— 用 API 开启 GitHub Pages
set -u
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill 2>/dev/null | sed -n 's/^password=//p')
USER=liy575596
REPO=dsh-phone-draw

echo "=== 1. 查现有 Pages 配置 ==="
code=$(curl -sk -o /tmp/pages.json -w '%{http_code}' -m 30 \
  -H "Authorization: token $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$USER/$REPO/pages")
echo "  GET /pages -> $code"
if [ "$code" = "200" ]; then
  cat /tmp/pages.json | head -c 300
  echo
else
  echo "=== 2. 创建 Pages（main / root） ==="
  code=$(curl -sk -o /tmp/pages-create.json -w '%{http_code}' -m 40 \
    -X POST \
    -H "Authorization: token $TOKEN" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$USER/$REPO/pages" \
    -d '{"source":{"branch":"main","path":"/"}}')
  echo "  POST /pages -> $code"
  head -c 400 /tmp/pages-create.json
  echo
fi

echo "=== 3. 再查一次 ==="
curl -sk -m 30 -H "Authorization: token $TOKEN" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$USER/$REPO/pages" \
  | grep -oE '"html_url":"[^"]*"|"status":"[^"]*"|"branch":"[^"]*"|"path":"[^"]*"' | head -6
