#!/usr/bin/env bash
# DSH Pods uninstaller: removes dsh-pod-ui and dsh-auth-gate cleanly from a dsh profile.
# Clears pnpm-workspace.yaml patchedDependencies before `dsh plugin remove` so pnpm does not fail with ERR_PNPM_UNUSED_PATCH.
#
#   bash deploy/uninstall.sh --profile web               # remove plugins & patch, keep ~/work data
#   bash deploy/uninstall.sh --profile web --purge-work  # also remove seeded modules, charter.md, and global AGENTS.md
#   bash deploy/uninstall.sh --dry-run ...               # print what would run, change nothing
set -euo pipefail

PROFILE="${DSH_PROFILE:-web}"
WORK_DIR="$HOME/work"
PLUGIN_DIR="${POD_PLUGIN_DIR:-$HOME/plugins}"
DSH_BIN="${DSH_BIN:-dsh}"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
CGROUP_FILE="${DSH_CGROUP_FILE:-/proc/self/cgroup}"
MODULES=(inbox todo ops surf radar)
PURGE_WORK=0 DRY_RUN=0

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
	case "$1" in
		--profile) [[ $# -ge 2 ]] || { echo "--profile requires a value" >&2; exit 2; }; PROFILE="$2"; shift ;;
		--purge-work) PURGE_WORK=1 ;;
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

profile_dir="$DSH_HOME_DIR/profiles/$PROFILE"
service="dsh-$PROFILE.service"
restart=0

if [[ "${DSH_HOME_DIR%/}" == "${HOME%/}/.dsh" ]] && systemctl --user is-active --quiet "$service" 2>/dev/null; then
	if [[ "${DSH_UNINSTALL_DETACHED:-0}" != 1 && -r "$CGROUP_FILE" ]] && grep -qE "(^|/)${service}($|[^A-Za-z0-9_.-])" "$CGROUP_FILE"; then
		if ! command -v systemd-run &>/dev/null; then
			echo "! running inside $service without systemd-run; re-run from an SSH shell so stopping $service does not kill the uninstaller" >&2
			exit 1
		fi
		detach_log="$DSH_HOME_DIR/uninstall-$PROFILE.log"
		detach_args=(--profile "$PROFILE")
		[[ $PURGE_WORK -eq 1 ]] && detach_args+=(--purge-work)
		echo "+ running inside $service: detaching uninstall into a transient systemd unit (log: $detach_log)"
		run systemd-run --user --collect --unit="dsh-pods-uninstall-$PROFILE-$$" \
			--property="StandardOutput=append:$detach_log" \
			--property="StandardError=append:$detach_log" \
			--setenv="DSH_UNINSTALL_DETACHED=1" \
			--setenv="PATH=$PATH" \
			--setenv="HOME=$HOME" \
			--setenv="DSH_BIN=$DSH_BIN" \
			--setenv="DSH_HOME=$DSH_HOME_DIR" \
			--setenv="POD_PLUGIN_DIR=$PLUGIN_DIR" \
			-- bash -c 'sleep 2; exec "$@"' _ bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/uninstall.sh" "${detach_args[@]}"
		echo "Detached: $service will restart in a few seconds without DSH Pods. Check $detach_log if needed."
		exit 0
	fi
	restart=1
	run systemctl --user stop "$service"
	[[ $DRY_RUN -eq 1 ]] || trap 'systemctl --user start "$service"' EXIT
fi

ws="$profile_dir/pnpm-workspace.yaml"
if [[ -f "$ws" ]] && grep -qs "dsh-auth-gate@0.23.1:" "$ws"; then
	echo "+ remove dsh-auth-gate@0.23.1 from patchedDependencies in $ws"
	if [[ $DRY_RUN -eq 0 ]]; then
		awk '
			/^[[:space:]]+dsh-auth-gate@0\.23\.1:/ { next }
			{ lines[++n] = $0 }
			END {
				for (i = 1; i <= n; i++) {
					if (lines[i] ~ /^patchedDependencies:[[:space:]]*$/ && (i == n || lines[i + 1] !~ /^[[:space:]]+[^[:space:]#]/)) continue
					print lines[i]
				}
			}
		' "$ws" > "$ws.new"
		mv "$ws.new" "$ws"
	fi
fi

to_remove=()
for pkg in dsh-pod-ui dsh-auth-gate; do
	if [[ -f "$profile_dir/package.json" ]] && grep -qs "\"$pkg\"" "$profile_dir/package.json"; then
		to_remove+=("$pkg")
	fi
done
if [[ ${#to_remove[@]} -gt 0 ]]; then
	run "$DSH_BIN" plugin --profile "$PROFILE" remove "${to_remove[@]}"
fi

run rm -f "$profile_dir/patches/dsh-auth-gate@0.23.1.patch"
ui_in_use=0
for other_pkg in "$DSH_HOME_DIR"/profiles/*/package.json; do
	[[ -f "$other_pkg" ]] || continue
	[[ "$(dirname "$other_pkg")" == "$profile_dir" ]] && continue
	if grep -qs '"dsh-pod-ui"' "$other_pkg"; then
		ui_in_use=1
		break
	fi
done
if [[ $ui_in_use -eq 1 ]]; then
	echo "= keep $PLUGIN_DIR/dsh-pod-ui (still referenced by another profile)"
else
	run rm -rf "$PLUGIN_DIR/dsh-pod-ui"
fi

if [[ $PURGE_WORK -eq 1 ]]; then
	for module in "${MODULES[@]}"; do
		run rm -rf "$WORK_DIR/modules/$module"
	done
	run rm -f "$WORK_DIR/docs/charter.md" "$DSH_HOME_DIR/AGENTS.md"
fi

if [[ $restart -eq 1 ]]; then trap - EXIT; run systemctl --user start "$service"; fi
echo "Uninstalled DSH Pods from profile '$PROFILE' (purge_work=$PURGE_WORK)."
