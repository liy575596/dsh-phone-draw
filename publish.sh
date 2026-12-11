#!/usr/bin/env bash
# publish.sh —— 把插件仓库推到 GitHub，并生成插件市场索引
#
# 用法：
#   bash publish.sh <github-用户名> [仓库名]
#   bash publish.sh yourname                # 默认仓库名 dsh-phone-draw
#
# 前置：
#   1. 先在 GitHub 上建一个【空】仓库（不要勾选 README/LICENSE/gitignore）
#   2. 本机配好凭据（SSH key，或 export GH_TOKEN=<personal access token>）
set -euo pipefail

USER_ARG=${1:-}
REPO=${2:-dsh-phone-draw}
[ -n "$USER_ARG" ] || { echo "用法: bash publish.sh <github-用户名> [仓库名]"; exit 1; }

HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"

REPO_URL="https://github.com/$USER_ARG/$REPO"
say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

say "1/6 设置 git 远程"
git remote remove origin 2>/dev/null || true
git remote add origin "$REPO_URL.git"
git remote -v | head -2

say "2/6 登记作者信息"
cat > package.json.tmp <<EOF
EOF
node -e "
const fs=require('fs');
const p=JSON.parse(fs.readFileSync('package.json','utf8'));
p.repository={ type:'git', url:'git+$REPO_URL.git' };
p.homepage='$REPO_URL#readme';
p.bugs={ url:'$REPO_URL/issues' };
p.author='$USER_ARG';
fs.writeFileSync('package.json', JSON.stringify(p,null,2)+'\n');
console.log('  package.json 已更新 repository/homepage/author');
"
rm -f package.json.tmp

say "3/6 提交"
git -c user.name="$USER_ARG" -c user.email="$USER_ARG@users.noreply.github.com" add -A
git -c user.name="$USER_ARG" -c user.email="$USER_ARG@users.noreply.github.com" \
  commit -q -m "chore: 指向 $REPO_URL" 2>/dev/null || echo "  没有新改动"

say "4/6 推送（仓库 63MB，含 46MB 引擎，首次稍慢）"
if [ -n "${GH_TOKEN:-}" ]; then
  git push -q "https://$GH_TOKEN@github.com/$USER_ARG/$REPO.git" HEAD:main 2>&1 | tail -3
  echo "  已通过 GH_TOKEN 推送"
else
  git branch -M main 2>/dev/null || true
  git push -u origin main 2>&1 | tail -5
fi

say "5/6 生成市场索引（填真实仓库地址 + 最新 commit）"
node make-index.mjs "$REPO_URL"

say "6/6 提交索引"
git -c user.name="$USER_ARG" -c user.email="$USER_ARG@users.noreply.github.com" add market/index.json
git -c user.name="$USER_ARG" -c user.email="$USER_ARG@users.noreply.github.com" \
  commit -q -m "chore: 更新市场索引" 2>/dev/null || echo "  索引无变化"
if [ -n "${GH_TOKEN:-}" ]; then
  git push -q "https://$GH_TOKEN@github.com/$USER_ARG/$REPO.git" HEAD:main 2>&1 | tail -2
else
  git push origin main 2>&1 | tail -3
fi

GHUSER_LC=$(echo "$USER_ARG" | tr '[:upper:]' '[:lower:]')
cat <<EOF

────────────────────────────────────────
推送完成。还差最后一步：开 GitHub Pages

  1. 打开 $REPO_URL/settings/pages
  2. Source 选 "Deploy from a branch"
  3. Branch 选 main，目录选 / (root)，Save
  4. 等 1-2 分钟

之后索引地址就是：
  https://$GHUSER_LC.github.io/$REPO/market/index.json

把它发给别人，或者让他们在 dsh-go 的插件市场里添加这个索引。
────────────────────────────────────────
EOF
