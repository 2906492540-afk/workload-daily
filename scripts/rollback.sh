#!/usr/bin/env bash
# 施工日报 PWA 版本回退 / 重新上线脚本（Git Bash / macOS / Linux）
#
# 用法：
#   scripts/rollback.sh status        查看当前 HEAD、最近提交与标签
#   scripts/rollback.sh to-v1.2       把 main 回退到 v1.2.0（保留历史：git revert + push）
#   scripts/rollback.sh to <tag>      回退到任意标签（例如 scripts/rollback.sh to v1.2.0）
#   scripts/rollback.sh re-release    撤销回退提交，重新上线到 v1.17.2
#
# 需要：本地已克隆本仓库、有 origin 推送权限（通常用已登录 GitHub 的凭据）。
# 可用环境变量覆盖：REMOTE（默认 origin）、BRANCH（默认 main）、ROLLBACK_TAG（默认 v1.2.0）、RELEASE_TAG（默认 v1.17.2）。
# 说明见仓库根目录 ROLLBACK.md。

set -euo pipefail

REMOTE="${REMOTE:-origin}"
BRANCH="${BRANCH:-main}"
ROLLBACK_TAG="${ROLLBACK_TAG:-v1.2.0}"
RELEASE_TAG="${RELEASE_TAG:-v1.17.2}"

usage() {
  sed -n '4,13p' "$0"
}

need_git() {
  command -v git >/dev/null 2>&1 || { echo "错误：没有找到 git 命令"; exit 1; }
}

tag_exists() {
  git rev-parse -q --verify "refs/tags/$1^{commit}" >/dev/null 2>&1
}

sync_main() {
  git fetch "$REMOTE" --tags --prune
  git checkout "$BRANCH"
  git pull --ff-only "$REMOTE" "$BRANCH"
}

cmd="${1:-help}"
case "$cmd" in
  to-v1.2)
    MODE=to; TARGET="$ROLLBACK_TAG"; shift || true;;
  to)
    MODE=to; TARGET="${2:-}"; shift 2 || true
    if [ -z "$TARGET" ]; then echo "用法：scripts/rollback.sh to <tag>"; exit 1; fi;;
  re-release)
    MODE=re; TARGET="$RELEASE_TAG"; shift || true;;
  status)
    need_git
    git fetch "$REMOTE" --tags --prune
    echo "分支：$(git rev-parse --abbrev-ref HEAD)"
    git log --oneline -5 --decorate
    echo ""
    echo "标签（按时间倒序）："
    git tag -l --sort=-creatordate | head -10
    exit 0;;
  -h|--help|help)
    usage; exit 0;;
  *)
    usage; exit 1;;
esac

need_git

if [ "$MODE" = to ]; then
  tag_exists "$TARGET" || { echo "错误：找不到标签 $TARGET（先运行 git fetch --tags）"; exit 1; }
  sync_main
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse "$TARGET^{commit}")" ]; then
    echo "当前已经在 $TARGET，无需回退。"
    exit 0
  fi
  if ! git merge-base --is-ancestor "$TARGET" HEAD; then
    echo "错误：$TARGET 不是 $BRANCH 的祖先，无法用 revert 安全回退。"
    exit 1
  fi
  git revert --no-edit "$TARGET..HEAD"
  git push "$REMOTE" "$BRANCH"
  echo ""
  echo "已回退到 $TARGET 的代码（新增回退提交并推送到 $REMOTE/$BRANCH）。"
  echo "GitHub Pages 通常 1–2 分钟后生效；手机端请重新打开页面或点「设置 → 检查更新」。"
  echo "不要忘记：旧版设置里的日报模板若含「{issues}」字样，请点「恢复默认模板 → 保存设置」，或导入 v1.2 兼容备份。"
  echo "提示：回退后本脚本会随新版代码从工作区消失；重新上线请执行：git show $RELEASE_TAG:scripts/rollback.sh > /tmp/rollback.sh && bash /tmp/rollback.sh re-release"
  exit 0
fi

if [ "$MODE" = re ]; then
  tag_exists "$TARGET" || { echo "错误：找不到标签 $TARGET（先运行 git fetch --tags）"; exit 1; }
  sync_main
  if [ "$(git rev-parse HEAD)" = "$(git rev-parse "$TARGET^{commit}")" ]; then
    echo "当前已经在 $TARGET。"
    exit 0
  fi
  if ! git merge-base --is-ancestor "$TARGET" HEAD; then
    echo "错误：$TARGET 不是 $BRANCH 的祖先，无法确认回退范围。"
    exit 1
  fi
  mapfile -t REVERTS < <(git log --format=%H --grep='^Revert "' "$TARGET..HEAD")
  if [ "${#REVERTS[@]}" -eq 0 ]; then
    echo "错误：在 $TARGET..$BRANCH 中没有找到回退提交（Revert 提交）。"
    echo "请检查当前分支状态："
    git log --oneline -5
    exit 1
  fi
  git revert --no-edit "${REVERTS[@]}"
  git push "$REMOTE" "$BRANCH"
  echo ""
  echo "已重新上线到 $TARGET 的代码（撤销回退提交并推送）。"
  echo "GitHub Pages 通常 1–2 分钟后生效；手机端请重新打开页面或点「设置 → 检查更新」。"
  exit 0
fi
