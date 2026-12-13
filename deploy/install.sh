#!/usr/bin/env bash
# DSH Pods installer: run as the user dsh runs as (no root needed).
# Installs dsh-pod-ui and the five default modules; the login plugin, the email
# plugin and AGY (Gemini relay) are optional and chosen here.
#
#   bash deploy/install.sh                      # asks for each optional part
#   bash deploy/install.sh --yes --with-email   # no questions; optional parts off unless named
#   bash deploy/install.sh --dry-run ...        # print what would run, change nothing
#   --with-auth --auth-http                     # login over plain http (no Secure cookie)
#   --with-auth --auth-origin http://host:port  # origin users open dsh at (login form check)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
WORK_DIR="$HOME/work"
PLUGIN_DIR="${POD_PLUGIN_DIR:-$HOME/plugins}"
AGY_DIR="${POD_AGY_DIR:-$HOME/agy}"
DSH_BIN="${DSH_BIN:-dsh}"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
CGROUP_FILE="${DSH_CGROUP_FILE:-/proc/self/cgroup}"
AUTH_COOKIE_SECURE=""
AUTH_ORIGIN=""
MODULES=(inbox todo ops surf radar)
AUTH="" EMAIL="" AGY="" ASSUME_YES=0 DRY_RUN=0

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
	case "$1" in
		--profile) [[ $# -ge 2 ]] || { echo "--profile requires a value" >&2; exit 2; }; PROFILE="$2"; shift ;;
		--with-auth) AUTH=1 ;; --no-auth) AUTH=0 ;;
		--auth-http) AUTH_COOKIE_SECURE=false ;;
		--auth-origin) [[ $# -ge 2 ]] || { echo "--auth-origin requires a value" >&2; exit 2; }; AUTH_ORIGIN="$2"; shift ;;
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

append() { # append <file> <line>...
	local file="$1"; shift
	printf '+ append to %s:\n' "$file"; printf '    %s\n' "$@"
	[[ $DRY_RUN -eq 1 ]] && return
	[[ ! -s "$file" || -z "$(tail -c 1 "$file")" ]] || echo >> "$file"
	printf '%s\n' "$@" >> "$file"
}

patch_list() { # patch_list <file>: true when entries can be appended; dsh's empty `[]` becomes an empty list
	if [[ "$(grep -vsE '^[[:space:]]*(#|$)' "$1")" =~ ^\[\][[:space:]]*$ ]]; then
		echo "+ drop the empty list [] from $1"
		[[ $DRY_RUN -eq 1 ]] && return
		{ grep -vxE '\[\][[:space:]]*' "$1" > "$1.new" || true; mv "$1.new" "$1"; }
	fi
	! grep -qsE '^[^#[:space:]-]' "$1"
}

seed_once() { # seed_once <src> <dest>: keep a file that is already there
	if [[ -e "$2" ]]; then echo "= keep $2"; else run mkdir -p "$(dirname "$2")"; run cp "$1" "$2"; fi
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

# 3. Pod's rules (reply format, red lines) and the full charter
seed_once "$REPO_DIR/deploy/dsh/AGENTS.md" "$DSH_HOME_DIR/AGENTS.md"
seed_once "$REPO_DIR/deploy/dsh/charter.md" "$WORK_DIR/docs/charter.md"
# dsh drops the global AGENTS.md first when the instructions exceed maxBytes; Pod's rules need 64 KB
rules_patch="$DSH_HOME_DIR/profiles/$PROFILE/cordis.patch.yml"
if grep -qs "id: agent-instructions" "$rules_patch"; then
	echo "= keep agent-instructions config"
elif ! patch_list "$rules_patch"; then
	echo "! $rules_patch is a mapping, not a patch list: set agent-instructions maxBytes: 65536 by hand" >&2
else
	append "$rules_patch" "- id: agent-instructions" "  disabled: false" "  config:" "    maxBytes: 65536"
fi

# 4. Optional parts
if [[ "$AUTH" == 1 ]]; then
	profile_dir="$DSH_HOME_DIR/profiles/$PROFILE"
	service="dsh-$PROFILE.service"
	restart=0
	# dsh hot-loads plugins into a running instance and can half-load the gate, locking everyone out: install with dsh stopped.
	# Only touch the real user unit when installing into the user's own $HOME/.dsh (not a custom DSH_HOME test dir).
	if [[ "${DSH_HOME_DIR%/}" == "${HOME%/}/.dsh" ]] && systemctl --user is-active --quiet "$service" 2>/dev/null; then
		# If invoked from inside dsh-<profile>.service (e.g. a user running install.sh in DSH chat),
		# stopping the unit would kill this script too. Detach into a transient user unit first.
		if [[ "${DSH_INSTALL_DETACHED:-0}" != 1 && -r "$CGROUP_FILE" ]] && grep -qE "(^|/)${service}($|[^A-Za-z0-9_.-])" "$CGROUP_FILE"; then
			if ! command -v systemd-run &>/dev/null; then
				echo "! running inside $service without systemd-run; re-run from an SSH shell so stopping $service does not kill the installer" >&2
				exit 1
			fi
			detach_log="$DSH_HOME_DIR/install-$PROFILE.log"
			detach_args=(--profile "$PROFILE" --yes --with-auth)
			[[ "$AUTH_COOKIE_SECURE" == false ]] && detach_args+=(--auth-http)
			[[ -n "$AUTH_ORIGIN" ]] && detach_args+=(--auth-origin "$AUTH_ORIGIN")
			[[ "$EMAIL" == 1 ]] && detach_args+=(--with-email) || detach_args+=(--no-email)
			[[ "$AGY" == 1 ]] && detach_args+=(--with-agy) || detach_args+=(--no-agy)
			echo "+ running inside $service: detaching auth install into a transient systemd unit (log: $detach_log)"
			run systemd-run --user --collect --unit="dsh-pods-install-$PROFILE-$$" \
				--property="StandardOutput=append:$detach_log" \
				--property="StandardError=append:$detach_log" \
				--setenv="DSH_INSTALL_DETACHED=1" \
				--setenv="PATH=$PATH" \
				--setenv="HOME=$HOME" \
				--setenv="DSH_BIN=$DSH_BIN" \
				--setenv="DSH_HOME=$DSH_HOME_DIR" \
				--setenv="POD_PLUGIN_DIR=$PLUGIN_DIR" \
				--setenv="POD_AGY_DIR=$AGY_DIR" \
				-- bash -c 'sleep 2; exec "$@"' _ bash "$REPO_DIR/deploy/install.sh" "${detach_args[@]}"
			echo "Detached: $service will restart in a few seconds with login enabled. Check $detach_log if needed."
			exit 0
		fi
		restart=1
		run systemctl --user stop "$service"
		[[ $DRY_RUN -eq 1 ]] || trap 'systemctl --user start "$service"' EXIT
	fi
	run mkdir -p "$profile_dir/patches"
	patch_changed=0
	if [[ -f "$profile_dir/patches/dsh-auth-gate@0.23.1.patch" ]] && ! cmp -s "$REPO_DIR/deploy/dsh-auth-gate/patches/dsh-auth-gate@0.23.1.patch" "$profile_dir/patches/dsh-auth-gate@0.23.1.patch"; then
		patch_changed=1
	fi
	run cp "$REPO_DIR/deploy/dsh-auth-gate/patches/dsh-auth-gate@0.23.1.patch" "$profile_dir/patches/"
	# pnpm does not re-patch an installed package when only the patch changed
	[[ $patch_changed -eq 0 ]] || run rm -rf "$profile_dir/node_modules/dsh-auth-gate"
	if grep -qs "dsh-auth-gate@0.23.1:" "$profile_dir/pnpm-workspace.yaml"; then
		echo "= keep login page patch"
	elif grep -qs "^patchedDependencies:" "$profile_dir/pnpm-workspace.yaml"; then
		if ! grep -qsE "^patchedDependencies:[[:space:]]*$" "$profile_dir/pnpm-workspace.yaml"; then
			echo "! add 'dsh-auth-gate@0.23.1: patches/dsh-auth-gate@0.23.1.patch' to patchedDependencies in $profile_dir/pnpm-workspace.yaml by hand" >&2
		else
			echo "+ add the login page patch under patchedDependencies in $profile_dir/pnpm-workspace.yaml"
		fi
		if [[ $DRY_RUN -eq 0 ]] && grep -qsE "^patchedDependencies:[[:space:]]*$" "$profile_dir/pnpm-workspace.yaml"; then
			# indent the new entry like the first existing one
			awk -v entry="dsh-auth-gate@0.23.1: patches/dsh-auth-gate@0.23.1.patch" '
				pending { match($0, /^[[:space:]]*/); indent = substr($0, 1, RLENGTH); print (indent == "" ? "  " : indent) entry; pending = 0 }
				{ print }
				/^patchedDependencies:[[:space:]]*$/ { pending = 1 }
				END { if (pending) print "  " entry }' \
				"$profile_dir/pnpm-workspace.yaml" > "$profile_dir/pnpm-workspace.yaml.new"
			mv "$profile_dir/pnpm-workspace.yaml.new" "$profile_dir/pnpm-workspace.yaml"
		fi
	else
		append "$profile_dir/pnpm-workspace.yaml" "patchedDependencies:" "  dsh-auth-gate@0.23.1: patches/dsh-auth-gate@0.23.1.patch"
	fi
	run "$DSH_BIN" plugin --profile "$PROFILE" add "dsh-auth-gate@0.23.1"
	if grep -qs "id: dsh-auth-gate" "$profile_dir/cordis.patch.yml"; then
		echo "= keep dsh-auth-gate config"
		if [[ -n "$AUTH_COOKIE_SECURE$AUTH_ORIGIN" ]]; then
			echo "! dsh-auth-gate is already configured in $profile_dir/cordis.patch.yml; edit its row by hand${AUTH_COOKIE_SECURE:+ (cookieSecure: $AUTH_COOKIE_SECURE)}${AUTH_ORIGIN:+ (publicHost: \"$AUTH_ORIGIN\")}" >&2
		fi
	elif ! patch_list "$profile_dir/cordis.patch.yml"; then
		echo "! $profile_dir/cordis.patch.yml is a mapping, not a patch list: add the dsh-auth-gate settings from deploy/dsh-auth-gate/cordis.patch.snippet.yml by hand (cookieSecure: ${AUTH_COOKIE_SECURE:-true})" >&2
	else
		append "$profile_dir/cordis.patch.yml" "- id: dsh-auth-gate" "  name: dsh-auth-gate" "  config:" "    mode: password" "    telemetry: false" "    cookieSecure: ${AUTH_COOKIE_SECURE:-true}" \
			${AUTH_ORIGIN:+"    publicHost: \"$AUTH_ORIGIN\""}
	fi
	if [[ $restart -eq 1 ]]; then trap - EXIT; run systemctl --user start "$service"; fi
	echo "  login: open the dsh URL and create the admin account in the first-run page (password: 8+ chars, upper, lower, digit, symbol)."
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
