#!/usr/bin/python3
"""pod-ops runner: 以 root 执行 Ops 模块请求的白名单动作。

Ops（dsh 用户）在 /home/dsh/work/modules/ops/requests/ 放一个 <id>.json：
    {"action": "remount-trans", "reason": "...", "approved": "Doubles 原话…"}
本脚本只认 ACTIONS 里写死的动作，每个动作执行固定的命令，不接受任何参数；
结果写到 /var/lib/pod-ops/results/<id>.txt（root 所有，dsh 可读）。

安全要点：
- 请求目录归 dsh，所以这里只「读」它，并且全程不跟随符号链接、只读普通小文件。
- 处理记录和结果都放在 root 的 /var/lib/pod-ops 下，从不往 dsh 的目录里写。
- 同一个 id 只执行一次；每个动作有频率上限，防止循环触发。
"""
import json
import os
import re
import stat
import subprocess
import sys
import time

REQ_DIR = "/home/dsh/work/modules/ops/requests"
STATE = "/var/lib/pod-ops"
DONE_DIR = f"{STATE}/done"
RESULT_DIR = f"{STATE}/results"
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.json$")
UNIT_RE = re.compile(r"^[A-Za-z0-9@._-]+\.(service|timer|mount|socket|path)$")
MAX_REQ_BYTES = 4096
MAX_OUT = 64 * 1024
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"}

TRANS_ENTRIES = ["/home/dsh/work/trans"] + [f"/home/dsh/work/modules/{m}/trans" for m in ("inbox", "ops", "surf", "todo", "nas")]
# 审计日报看这几个 key（fence_exec 量太大，不在其内）
FENCE_KEYS = ["fence_decoy", "fence_secret", "fence_nas", "fence_gemini", "fence_tamper"]
EXE_RE = re.compile(r'exe="([^"]+)"')
WATCHED_SERVICES = ["dsh-personal", "lucky", "komari", "xray", "tailscaled", "docker", "sshd", "firewalld", "fail2ban", "auditd"]


def run(argv, timeout=120):
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, env=ENV)
        return f"$ {' '.join(argv)}\n[exit {p.returncode}]\n{p.stdout}{p.stderr}"
    except subprocess.TimeoutExpired:
        return f"$ {' '.join(argv)}\n[timeout after {timeout}s]\n"
    except OSError as e:
        return f"$ {' '.join(argv)}\n[error {e}]\n"


# ---- 动作：每个函数不接受参数，只跑写死的命令 ----

def act_failed_units_logs():
    out = [run(["systemctl", "--failed", "--no-legend", "--plain"])]
    p = subprocess.run(["systemctl", "--failed", "--no-legend", "--plain"], capture_output=True, text=True, env=ENV)
    for line in p.stdout.splitlines():
        unit = line.split()[0] if line.split() else ""
        if UNIT_RE.match(unit):
            out.append(run(["journalctl", "-u", unit, "-n", "100", "--no-pager"]))
    return "\n".join(out)


def act_aide_report():
    return run(["journalctl", "-u", "aide-check.service", "-n", "300", "--no-pager"])


def act_service_status():
    return "\n".join(run(["systemctl", "status", "--no-pager", "-n", "15", f"{s}.service"]) for s in WATCHED_SERVICES)


def act_remount_trans():
    out = []
    for path in ["/mnt/nas/trans"] + TRANS_ENTRIES:
        try:
            os.stat(path)
            os.listdir(path)
            healthy = subprocess.run(["findmnt", "-n", path], capture_output=True, env=ENV).returncode == 0
        except OSError as e:
            out.append(f"{path}: {e}")
            healthy = False
        if healthy:
            out.append(f"{path}: ok，不动")
            continue
        out.append(run(["umount", path], timeout=60))
        if subprocess.run(["findmnt", "-n", path], capture_output=True, env=ENV).returncode == 0:
            out.append(run(["umount", "-l", path], timeout=60))
        out.append(run(["mount", path], timeout=90))
    out.append(run(["findmnt", "-l", "-t", "nfs4"]))
    return "\n".join(out)


def act_fence_report():
    """昨天 0 点以来各审计 key 的命中次数和命中的程序名（只读，只输出计数和程序路径）。"""
    out = []
    for key in FENCE_KEYS:
        try:
            p = subprocess.run(["ausearch", "--input-logs", "-ts", "yesterday", "-k", key],
                               capture_output=True, text=True, timeout=120, env=ENV)
        except subprocess.TimeoutExpired:
            out.append(f"{key}: 超时")
            continue
        events = sum(1 for line in p.stdout.splitlines() if line.startswith("type=SYSCALL"))
        exes = sorted(set(EXE_RE.findall(p.stdout)))
        out.append(f"{key}: {events} 次" + (f"，程序：{', '.join(exes)}" if exes else ""))
    return "\n".join(out)


def act_dnf_clean():
    return run(["dnf", "clean", "packages"])


# 名字 -> (函数, 类别, 每小时最多几次)
ACTIONS = {
    "failed-units-logs": (act_failed_units_logs, "read", 20),
    "aide-report": (act_aide_report, "read", 20),
    "service-status": (act_service_status, "read", 20),
    "remount-trans": (act_remount_trans, "fix", 3),
    "fence-report": (act_fence_report, "read", 20),
    "dnf-clean": (act_dnf_clean, "fix", 2),
}


def read_request(dir_fd, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size > MAX_REQ_BYTES:
            raise ValueError("不是普通小文件")
        data = os.read(fd, MAX_REQ_BYTES + 1)
    finally:
        os.close(fd)
    req = json.loads(data.decode("utf-8"))
    if not isinstance(req, dict):
        raise ValueError("内容不是对象")
    return req


def recent_count(action):
    cutoff = time.time() - 3600
    n = 0
    for entry in os.scandir(DONE_DIR):
        try:
            if entry.stat().st_mtime >= cutoff and open(entry.path, encoding="utf-8").read().strip() == action:
                n += 1
        except OSError:
            pass
    return n


def mark(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def write_result(req_id, text):
    path = f"{RESULT_DIR}/{req_id}.txt"
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text[:MAX_OUT])
        if len(text) > MAX_OUT:
            f.write(f"\n…（输出超过 {MAX_OUT} 字节，已截断）\n")
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def main():
    os.makedirs(DONE_DIR, mode=0o700, exist_ok=True)
    os.makedirs(RESULT_DIR, mode=0o755, exist_ok=True)
    # 执行期间又来了新请求，systemd 不会再触发一次：处理完一轮再扫一遍，直到没有新的
    for _ in range(10):
        if process_once() == 0:
            break


def process_once():
    """处理一轮，返回这一轮处理了几个请求。"""
    handled = 0
    try:
        dir_fd = os.open(REQ_DIR, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError as e:
        print(f"请求目录打不开：{e}")
        return 0
    try:
        names = sorted(n for n in os.listdir(dir_fd) if NAME_RE.match(n))
        for name in names:
            req_id = name[:-5]
            done = f"{DONE_DIR}/{req_id}"
            if os.path.exists(done):
                continue
            handled += 1
            header = f"请求 {req_id}\n时间 {time.strftime('%Y-%m-%d %H:%M:%S %Z')}\n"
            try:
                req = read_request(dir_fd, name)
            except (OSError, ValueError) as e:
                mark(done, "invalid")
                write_result(req_id, header + f"拒绝：请求文件无效（{e}）\n")
                continue
            action = str(req.get("action", ""))
            header += f"动作 {action}\n原因 {str(req.get('reason', ''))[:300]}\n同意 {str(req.get('approved', ''))[:300]}\n\n"
            if action not in ACTIONS:
                mark(done, "rejected")
                write_result(req_id, header + f"拒绝：{action!r} 不在白名单里。白名单：{', '.join(ACTIONS)}\n")
                print(f"{req_id}: rejected {action!r}")
                continue
            fn, kind, limit = ACTIONS[action]
            if recent_count(action) >= limit:
                mark(done, "ratelimited")
                write_result(req_id, header + f"拒绝：{action} 一小时内最多 {limit} 次，已到上限\n")
                print(f"{req_id}: rate limited {action}")
                continue
            mark(done, action)  # 先记下，崩溃也不会重复执行
            print(f"{req_id}: running {action} ({kind})")
            started = time.time()
            try:
                body = fn()
            except Exception as e:  # 动作内部出错也要把结果写回去
                body = f"[动作出错 {type(e).__name__}: {e}]"
            write_result(req_id, header + body + f"\n\n用时 {time.time() - started:.0f} 秒\n")
            print(f"{req_id}: finished {action}")
    finally:
        os.close(dir_fd)
    return handled


if __name__ == "__main__":
    sys.exit(main())
