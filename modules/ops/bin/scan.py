#!/usr/bin/python3 -I
"""Ops 更新与漏洞扫描：只读。

- 系统软件包：读 root 的 dnf-makecache 定时任务维护的 /var/cache/dnf（不联网、不下载、不装任何东西），
  查待装的安全公告（ELSA）、关键服务的新版本、新内核/核心库装了但还没重启生效。
- Node.js：对照 nodejs.org 的发布表，看同一大版本有没有更新的安全版本。
- npm 依赖：把 dsh 和插件实际装着的 npm 包（名字 + 版本）批量交给 OSV.dev 查已知漏洞。
- dsh、xray、tailscale：对照官方发布源看有没有新版本（只读版本号，不碰服务）。

输出与 check.sh 相同：一项一行「级别 | 项目 | 结果」，级别 FAIL > WARN > OK > INFO。
详情（每条公告、每个漏洞）写进 reports/scan-detail-latest.txt。

dnf 对非 root 用户把锁和缓存目录写死在 /var/tmp，会话沙箱里那里是只读的；
所以本脚本在自己的进程里把这两个位置指到 /tmp，用软链接读取系统缓存。这只改本进程写临时文件的位置。
"""
import concurrent.futures as cf
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DETAIL = os.path.join(HERE, "reports", "scan-detail-latest.txt")
WORK = "/tmp/ops-scan-%d" % os.getuid()
SYSTEM_CACHE = "/var/cache/dnf"
NET_TIMEOUT = 5
UA = "pod-ops-scan/0.1"

# 关键服务的软件包（内核单独看）
KEY_PACKAGES = {
    "openssh-server": "sshd", "openssl": "openssl", "openssl-libs": "openssl", "glibc": "glibc",
    "systemd": "systemd", "sudo": "sudo", "bubblewrap": "沙箱", "docker-ce": "docker",
    "containerd.io": "docker", "tailscale": "tailscale", "firewalld": "firewalld",
    "fail2ban": "fail2ban", "chrony": "chronyd", "krb5-libs": "krb5", "curl": "curl",
}
# 这些包在开机之后被更新过，就要重启才完全生效（与 needs-restarting -r 的核心清单一致）
REBOOT_PACKAGES = {"kernel-uek-core", "kernel-core", "glibc", "linux-firmware", "systemd", "dbus", "dbus-broker", "openssl-libs", "gnutls", "zlib"}
NPM_ROOTS = ["/opt/node/lib/node_modules", "/home/dsh/plugins", "/home/dsh/.dsh/profiles/personal/node_modules"]
DSH_PACKAGE = "/opt/node/lib/node_modules/@deepseek-ai/dsh/package.json"

lines = []
detail = []


def add(level, item, result):
    lines.append("%s | %s | %s" % (level, item, result))


def fetch(url, data=None):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=NET_TIMEOUT) as resp:
        return json.load(resp)


# ---------- 系统软件包 ----------

def open_dnf():
    os.makedirs(os.path.join(WORK, "cache"), exist_ok=True)
    cache = os.path.join(WORK, "cache")
    for entry in os.listdir(SYSTEM_CACHE):
        if entry.endswith((".json", ".lock")) or entry == "packages":
            continue
        link = os.path.join(cache, entry)
        if not os.path.lexists(link):
            os.symlink(os.path.join(SYSTEM_CACHE, entry), link)
    import dnf.yum.misc
    import dnf.lock
    dnf.yum.misc.getCacheDir = lambda: WORK
    dnf.lock._fit_lock_dir = lambda dir_: os.path.join(WORK, "locks", hashlib.sha1(dir_.encode()).hexdigest())
    import dnf
    import dnf.logging
    base = dnf.Base()
    conf = base.conf
    conf.cachedir = cache
    conf.logdir = WORK
    conf.persistdir = os.path.join(WORK, "persist")
    conf.cacheonly = True
    conf.substitutions.update_from_etc("/")
    base.read_all_repos()
    for repo in base.repos.iter_enabled():
        repo.skip_if_unavailable = True
    # dnf 会把「某个仓库没缓存」打到 stderr；仓库缺失在结果里体现，不让它混进输出
    devnull = os.open(os.devnull, os.O_WRONLY)
    saved = os.dup(2)
    os.dup2(devnull, 2)
    try:
        base.fill_sack(load_system_repo=True, load_available_repos=True)
    finally:
        os.dup2(saved, 2)
        os.close(devnull)
    loaded = {p.reponame for p in base.sack.query().available()}
    skipped = sorted(r.id for r in base.repos.iter_enabled() if r.id not in loaded)
    return base, skipped


def cache_age_hours():
    newest = 0
    for entry in os.listdir(SYSTEM_CACHE):
        path = os.path.join(SYSTEM_CACHE, entry)
        if entry.endswith(".solv"):
            newest = max(newest, os.path.getmtime(path))
    return (time.time() - newest) / 3600 if newest else None


def boot_time():
    with open("/proc/stat") as f:
        for line in f:
            if line.startswith("btime"):
                return int(line.split()[1])
    return 0


def check_packages():
    import hawkey
    try:
        base, skipped = open_dnf()
    except Exception as e:  # dnf 起不来就整块报不了，如实说
        add("WARN", "系统更新", "查不了：%s" % str(e).splitlines()[0][:120])
        return
    q = base.sack.query()
    age = cache_age_hours()
    # 同一个包可能在几个仓库/架构里各出现一次，按包名只留最新的
    upgrades_by_name = {}
    for p in q.upgrades().latest():
        if p.name not in upgrades_by_name or p.evr_gt(upgrades_by_name[p.name]):
            upgrades_by_name[p.name] = p
    upgrades = list(upgrades_by_name.values())
    installed = {p.name: p for p in q.installed().latest()}

    # 待装的安全公告
    pending = {}
    for p in upgrades:
        for adv in p.get_advisories(hawkey.EQ):
            if adv.type == hawkey.ADVISORY_SECURITY:
                info = pending.setdefault(adv.id, {"severity": adv.severity or "未知", "pkgs": set(), "cves": set()})
                info["pkgs"].add(p.name)
                info["cves"].update(r.id for r in adv.references if r.type == hawkey.REFERENCE_CVE)
    sev_rank = {"Critical": 3, "Important": 2, "Moderate": 1, "Low": 0}
    by_sev = {}
    for aid, info in pending.items():
        by_sev.setdefault(info["severity"], []).append(aid)
    if pending:
        worst = max((sev_rank.get(s, 1) for s in by_sev), default=1)
        level = "FAIL" if worst >= 3 else "WARN" if worst == 2 else "INFO"
        summary = "、".join("%s %d 条" % (s, len(v)) for s, v in sorted(by_sev.items(), key=lambda kv: -sev_rank.get(kv[0], 1)))
        top = sorted(pending.items(), key=lambda kv: -sev_rank.get(kv[1]["severity"], 1))[:3]
        add(level, "安全更新", "%d 条公告待装（%s）：%s" % (len(pending), summary, "；".join("%s %s" % (a, "/".join(sorted(i["pkgs"])[:2])) for a, i in top)))
        detail.append("## 待装的安全公告")
        for aid, info in sorted(pending.items(), key=lambda kv: -sev_rank.get(kv[1]["severity"], 1)):
            detail.append("- %s [%s] 包：%s；CVE：%s" % (aid, info["severity"], " ".join(sorted(info["pkgs"])), " ".join(sorted(info["cves"])) or "—"))
    else:
        add("OK", "安全更新", "没有待装的安全公告")

    # 内核 / 核心库：装了新版但还没重启生效
    running = os.uname().release
    reasons = []
    kernels = list(q.installed().filter(name=["kernel-uek-core", "kernel-core"]))
    if kernels:
        newest = kernels[0]
        for k in kernels[1:]:
            if k.evr_gt(newest):
                newest = k
        newest_rel = "%s-%s.%s" % (newest.version, newest.release, newest.arch)
        if newest_rel != running:
            sec = [a.id for a in newest.get_advisories(hawkey.EQ) if a.type == hawkey.ADVISORY_SECURITY]
            reasons.append("新内核 %s 已装、在跑的还是 %s%s" % (newest_rel, running, "（含安全修复 %s）" % "、".join(sec) if sec else ""))
    btime = boot_time()
    libs = sorted(p.name for p in q.installed() if p.name in REBOOT_PACKAGES - {"kernel-uek-core", "kernel-core"} and p.installtime > btime)
    if libs:
        reasons.append("开机后更新过 %s" % "、".join(libs))
    if reasons:
        add("WARN", "需要重启", "；".join(reasons))
    else:
        add("OK", "需要重启", "不需要（在跑的内核就是最新装的）")

    # 关键服务的新版本（安全公告上面已经报了，这里只列版本）
    key_ups = []
    for p in upgrades:
        if p.name in KEY_PACKAGES and p.name in installed:
            old = installed[p.name]
            # 版本号相同只是发行号变了（常见于安全补丁），就把发行号也写出来
            show = (lambda x: x.version) if old.version != p.version else (lambda x: "%s-%s" % (x.version, x.release))
            key_ups.append("%s %s→%s" % (p.name, show(old), show(p)))
    if key_ups:
        add("INFO", "关键服务更新", "；".join(key_ups))
    else:
        add("OK", "关键服务更新", "都是最新的")
    others = len(upgrades) - len(key_ups)
    note = ""
    if age is not None and age > 48:
        note = "；软件包缓存已经 %d 小时没刷新，结果可能过时" % age
    if skipped:
        note += "；没读到仓库：%s" % "、".join(skipped)
    add("INFO", "其它更新", "%d 个软件包有新版%s" % (others, note))
    detail.append("## 可更新的软件包")
    for p in sorted(upgrades, key=lambda p: p.name):
        old = installed.get(p.name)
        detail.append("- %s %s → %s（%s）" % (p.name, old.evr if old else "?", p.evr, p.reponame))


# ---------- npm 依赖 ----------

def npm_packages():
    found = set()
    for root in NPM_ROOTS:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in (".bin", ".cache", "test", "tests", "docs")]
            if "package.json" in filenames and "/node_modules/" in dirpath + "/":
                try:
                    with open(os.path.join(dirpath, "package.json"), encoding="utf-8") as f:
                        meta = json.load(f)
                except (OSError, ValueError):
                    continue
                name, version = meta.get("name"), meta.get("version")
                if isinstance(name, str) and isinstance(version, str) and os.path.basename(dirpath) == name.split("/")[-1]:
                    found.add((name, version))
    return sorted(found)


def osv_severity(vuln):
    sev = (vuln.get("database_specific") or {}).get("severity")
    if isinstance(sev, str):
        return sev.upper()
    return "UNKNOWN"


def check_npm():
    pkgs = npm_packages()
    hits = {}
    for start in range(0, len(pkgs), 1000):
        chunk = pkgs[start:start + 1000]
        body = json.dumps({"queries": [{"package": {"name": n, "ecosystem": "npm"}, "version": v} for n, v in chunk]}).encode()
        result = fetch("https://api.osv.dev/v1/querybatch", body)
        for (name, version), res in zip(chunk, result.get("results", [])):
            for v in res.get("vulns") or []:
                hits.setdefault(v["id"], set()).add("%s@%s" % (name, version))
    if not hits:
        add("OK", "npm 依赖漏洞", "%d 个包，没有已知漏洞" % len(pkgs))
        return
    ids = sorted(hits)[:60]
    with cf.ThreadPoolExecutor(max_workers=8) as pool:
        details = dict(zip(ids, pool.map(lambda i: _safe(lambda: fetch("https://api.osv.dev/v1/vulns/" + i)), ids)))
    counts = {}
    rows = []
    for vid in sorted(hits):
        vuln = details.get(vid) or {}
        if vuln.get("withdrawn"):
            continue
        sev = osv_severity(vuln) if vuln else "UNKNOWN"
        counts[sev] = counts.get(sev, 0) + 1
        rows.append((sev, vid, sorted(hits[vid]), (vuln.get("summary") or "")[:80]))
    order = {"CRITICAL": 4, "HIGH": 3, "MODERATE": 2, "MEDIUM": 2, "LOW": 1, "UNKNOWN": 0}
    rows.sort(key=lambda r: -order.get(r[0], 0))
    worst = rows[0][0] if rows else "UNKNOWN"
    level = "WARN" if order.get(worst, 0) >= 3 else "INFO"
    summary = "、".join("%s %d" % (s, n) for s, n in sorted(counts.items(), key=lambda kv: -order.get(kv[0], 0)))
    top = "；".join("%s %s" % (r[2][0], r[1]) for r in rows[:3])
    add(level, "npm 依赖漏洞", "%d 个包里有 %d 个已知漏洞（%s）：%s" % (len(pkgs), len(rows), summary, top))
    detail.append("## npm 依赖漏洞（OSV.dev）")
    for sev, vid, where, summ in rows:
        detail.append("- %s [%s] %s — %s" % (vid, sev, " ".join(where[:4]) + (" 等" if len(where) > 4 else ""), summ))


# ---------- 单个组件的版本 ----------

def ver_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", v)[:4])


def check_node():
    current = subprocess.run(["node", "-v"], capture_output=True, text=True, timeout=5).stdout.strip()
    releases = fetch("https://nodejs.org/dist/index.json")
    major = current.split(".")[0] + "."
    newer = [r for r in releases if r["version"].startswith(major) and ver_tuple(r["version"]) > ver_tuple(current)]
    sec = [r["version"] for r in newer if r.get("security")]
    if sec:
        add("WARN", "Node.js", "%s 落后，有安全版本 %s（最新 %s）" % (current, sec[0], newer[0]["version"]))
    elif newer:
        add("INFO", "Node.js", "%s，有新版 %s（非安全更新）" % (current, newer[0]["version"]))
    else:
        add("OK", "Node.js", "%s 是 %sx 的最新版" % (current, major))


def check_dsh():
    with open(DSH_PACKAGE, encoding="utf-8") as f:
        current = json.load(f)["version"]
    tags = fetch("https://registry.npmjs.org/@deepseek-ai%2fdsh").get("dist-tags", {})
    latest = tags.get("latest")
    if latest and latest != current:
        add("INFO", "dsh", "%s，有新版 %s（升级要 root，且会重启服务）" % (current, latest))
    else:
        add("OK", "dsh", "%s 是最新版" % current)


def check_xray():
    out = subprocess.run(["/usr/local/bin/xray", "version"], capture_output=True, text=True, timeout=5).stdout
    current = (re.search(r"Xray (\S+)", out) or [None, ""])[1]
    latest = fetch("https://api.github.com/repos/XTLS/Xray-core/releases/latest").get("tag_name", "").lstrip("v")
    if latest and current and ver_tuple(latest) > ver_tuple(current):
        add("INFO", "xray", "%s，有新版 %s" % (current, latest))
    else:
        add("OK", "xray", "%s 是最新版" % (current or "?"))


def check_tailscale():
    current = subprocess.run(["tailscale", "version"], capture_output=True, text=True, timeout=5).stdout.split("\n")[0].strip()
    latest = fetch("https://pkgs.tailscale.com/stable/?mode=json").get("TarballsVersion", "")
    if latest and current and ver_tuple(latest) > ver_tuple(current):
        add("INFO", "tailscale", "%s，有新版 %s" % (current, latest))
    else:
        add("OK", "tailscale", "%s 是最新版" % (current or "?"))


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None


def run_check(name, fn):
    try:
        fn()
    except Exception as e:
        add("INFO", name, "没查成：%s" % (str(e).splitlines() or [type(e).__name__])[0][:100])


def main():
    started = time.time()
    # 联网的几项并行跑，单项最多 NET_TIMEOUT 秒；dnf 只读本地缓存
    checks = [("npm 依赖漏洞", check_npm), ("Node.js", check_node), ("dsh", check_dsh), ("xray", check_xray), ("tailscale", check_tailscale)]
    with cf.ThreadPoolExecutor(max_workers=len(checks)) as pool:
        futures = [pool.submit(run_check, n, f) for n, f in checks]
        run_check("系统更新", check_packages)
        for fut in futures:
            fut.result()
    add("INFO", "扫描范围外", "lucky、komari、模型网关容器（读不到版本，不碰邻居）")
    order = {"FAIL": 0, "WARN": 1, "OK": 2, "INFO": 3}
    lines.sort(key=lambda l: order.get(l.split(" | ")[0], 4))
    print("\n".join(lines))
    try:
        os.makedirs(os.path.dirname(DETAIL), exist_ok=True)
        with open(DETAIL, "w", encoding="utf-8") as f:
            f.write("# 更新与漏洞扫描详情 %s CST（用时 %.0f 秒）\n\n" % (time.strftime("%F %H:%M", time.gmtime(time.time() + 8 * 3600)), time.time() - started))
            f.write("\n".join(detail) + "\n")
    except OSError:
        pass


if __name__ == "__main__":
    sys.exit(main())
