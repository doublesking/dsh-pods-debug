#!/bin/sh
# Gemini 外援入口（2026-11-09 建，2026-11-10 改为先过中转）
# dsh 的 dsh-subagent-acp 每次委派 spawn 一次本脚本，工作目录 = 委派时给的 cwd。
# 调用链：run.sh（查目录）→ relay.mjs（续会话、选模型、写状态板，跑在沙箱外）→ sandbox.sh（bwrap 里的 agy）。
# 任务目录：主会话 ~/work/gemini/<任务名>，模块 ~/work/modules/<模块>/gemini/<任务名>；以 _ 开头的名字留给状态板。
set -eu
ROOT=/home/dsh/work/gemini
CWD=$(pwd -P)
case "$CWD/" in
  "$ROOT"/_*/|/home/dsh/work/modules/*/gemini/_*/) echo "gemini: 以 _ 开头的任务名是保留名，换一个" >&2; exit 2 ;;
  "$ROOT"/?*/) ;;
  /home/dsh/work/modules/[!./]*/gemini/?*/) ;;
  *) echo "gemini: 任务目录必须是 $ROOT/<任务名> 或 ~/work/modules/<模块>/gemini/<任务名>，当前是 $CWD" >&2; exit 2 ;;
esac
case "$CWD" in *..*) echo "gemini: 路径不能含 .." >&2; exit 2 ;; esac
exec /opt/node/bin/node /home/dsh/agy/relay.mjs
