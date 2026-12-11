#!/bin/bash
# create-repo.sh —— 用已存凭据调 GitHub API 创建仓库
set -u
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill 2>/dev/null | sed -n 's/^password=//p')
USER=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill 2>/dev/null | sed -n 's/^username=//p')
[ -n "$TOKEN" ] || { echo "拿不到 token"; exit 1; }
echo "账号: $USER"
echo "token 长度: ${#TOKEN}"

REPO=dsh-phone-draw

echo "=== 1. 先查仓库是否已存在 ==="
code=$(curl -sk -o /tmp/repo-check.json -w "%{http_code}" -m 30 \
  -H "Authorization: token $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$USER/$REPO")
echo "  GET /repos/$USER/$REPO -> $code"
if [ "$code" = "200" ]; then
  echo "  仓库已存在：$(grep -o '"html_url":"[^"]*"' /tmp/repo-check.json | head -1)"
  exit 0
fi

echo "=== 2. 创建仓库 ==="
code=$(curl -sk -o /tmp/repo-create.json -w "%{http_code}" -m 40 \
  -X POST \
  -H "Authorization: token $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/user/repos" \
  -d "{\"name\":\"$REPO\",\"description\":\"在手机上用本地扩散模型出图 — DeepSeek Harness 插件\",\"private\":false,\"auto_init\":false,\"has_issues\":true,\"has_wiki\":false}")
echo "  POST /user/repos -> $code"
if [ "$code" = "201" ]; then
  echo "  创建成功：$(grep -o '"html_url":"[^"]*"' /tmp/repo-create.json | head -1)"
else
  echo "  失败："
  head -c 400 /tmp/repo-create.json
  echo
fi
