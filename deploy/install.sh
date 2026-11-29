#!/usr/bin/env bash
# DSH Pods installer: run as the user dsh runs as (no root needed).
# Installs dsh-pod-ui and the five default modules; the login plugin, the email
# plugin and AGY (Gemini relay) are optional and chosen here.
#
#   bash deploy/install.sh                      # asks for each optional part
#   bash deploy/install.sh --yes --with-email   # no questions; optional parts off unless named
#   bash deploy/install.sh --dry-run ...        # print what would run, change nothing
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
WORK_DIR="${POD_WORK_DIR:-$HOME/work}"
PLUGIN_DIR="${POD_PLUGIN_DIR:-$HOME/plugins}"
AGY_DIR="${POD_AGY_DIR:-$HOME/agy}"
DSH_BIN="${DSH_BIN:-dsh}"
MODULES=(inbox todo ops surf radar)
AUTH="" EMAIL="" AGY="" ASSUME_YES=0 DRY_RUN=0

usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
	case "$1" in
		--profile) PROFILE="$2"; shift ;;
		--work-dir) WORK_DIR="$2"; shift ;;
		--with-auth) AUTH=1 ;; --no-auth) AUTH=0 ;;
		--with-email) EMAIL=1 ;; --no-email) EMAIL=0 ;;
		--with-agy) AGY=1 ;; --no-agy) AGY=0 ;;
		-y|--yes) ASSUME_YES=1 ;;
		--dry-run) DRY_RUN=1 ;;
		-h|--help) usage; exit 0 ;;
		*) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
	esac
	shift
done

run() {
	echo "+ $*"
	[[ $DRY_RUN -eq 1 ]] || "$@"
}

ask() { # ask <var> <question>; empty answer = no
	local var="$1" question="$2" reply
	[[ -n "${!var}" ]] && return
	if [[ $ASSUME_YES -eq 1 || ! -t 0 ]]; then printf -v "$var" 0; return; fi
	read -r -p "$question [y/N] " reply
	[[ "$reply" =~ ^[Yy] ]] && printf -v "$var" 1 || printf -v "$var" 0
}

if [[ $DRY_RUN -eq 0 ]]; then
	command -v node &>/dev/null || { echo "Node.js ^22.19 or >=24 is required" >&2; exit 1; }
	command -v "$DSH_BIN" &>/dev/null || { echo "dsh not found: npm install -g @deepseek-ai/dsh" >&2; exit 1; }
fi

echo "DSH Pods -> profile '$PROFILE', work dir $WORK_DIR"
ask AUTH "Install the login plugin (dsh-auth-gate, password login for a public URL)?"
ask EMAIL "Install the email plugin (dsh-email, used by Inbox)?"
ask AGY "Install AGY (Gemini relay for the @gemini helper)?"

# 1. UI plugin
run node "$REPO_DIR/dsh-pod-ui/tools/build.mjs"
run mkdir -p "$PLUGIN_DIR"
run rm -rf "$PLUGIN_DIR/dsh-pod-ui.new"
run cp -R "$REPO_DIR/dsh-pod-ui" "$PLUGIN_DIR/dsh-pod-ui.new"
run rm -rf "$PLUGIN_DIR/dsh-pod-ui"
run mv "$PLUGIN_DIR/dsh-pod-ui.new" "$PLUGIN_DIR/dsh-pod-ui"
run "$DSH_BIN" plugin --profile "$PROFILE" add "link:$PLUGIN_DIR/dsh-pod-ui"

# 2. Default modules: seed instructions once, never overwrite what is there
for module in "${MODULES[@]}"; do
	if [[ -e "$WORK_DIR/modules/$module/AGENTS.md" ]]; then
		echo "= keep $WORK_DIR/modules/$module"
	else
		run mkdir -p "$WORK_DIR/modules/$module"
		run cp -Rn "$REPO_DIR/modules/$module/." "$WORK_DIR/modules/$module/"
	fi
done

# 3. Optional parts
if [[ "$AUTH" == 1 ]]; then
	run "$DSH_BIN" plugin --profile "$PROFILE" add "dsh-auth-gate@0.23.1"
	echo "  login: open the dsh URL once and create the admin account in the setup page."
fi
if [[ "$EMAIL" == 1 ]]; then
	run "$DSH_BIN" plugin --profile "$PROFILE" add "dsh-email"
	echo "  email: add accounts in dsh Settings; Inbox's guide walks you through it."
fi
if [[ "$AGY" == 1 ]]; then
	run mkdir -p "$AGY_DIR"
	run cp -R "$REPO_DIR/pod-gemini/." "$AGY_DIR/"
	echo "  AGY: set externalBoards: { gemini: true } in the dsh-pod-ui config to show its board."
fi

echo "Done: login=$AUTH email=$EMAIL agy=$AGY. Reload the dsh page (Ctrl+Shift+R)."
