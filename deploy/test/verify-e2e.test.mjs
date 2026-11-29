import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'verify-e2e.sh')

function write(file, text, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode })
  fs.chmodSync(file, mode)
}

function makeHome({ indexLines = 10, mcp = 'exec bwrap --unshare-all -- node cli.js\n', lessons = '# x\n', cordis = 'webserver: {}\n', globalBytes = 100 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-e2e-'))
  const home = path.join(root, 'home')
  write(path.join(home, '.dsh/.credentials.yaml'), 'placeholder: x\n', 0o600)
  write(path.join(home, '.dsh/profiles/personal/cordis.patch.yml'), cordis, 0o600)
  if (globalBytes) write(path.join(home, '.dsh/AGENTS.md'), 'x'.repeat(globalBytes))
  fs.chmodSync(path.join(home, '.dsh'), 0o700)
  write(path.join(home, 'work/memory/INDEX.md'), '- line\n'.repeat(indexLines))
  for (const m of ['inbox', 'todo', 'ops', 'surf', 'radar', 'nas']) {
    write(path.join(home, `work/modules/${m}/AGENTS.md`), '# x\n')
    if (lessons !== null) write(path.join(home, `work/modules/${m}/AGENTS.local.md`), lessons)
  }
  write(path.join(home, 'mcp/run.sh'), `#!/usr/bin/env bash\n${mcp}`, 0o755)
  write(path.join(home, 'plugins/dsh-pod-ui/lib/client.js'), 'export const a = 1\n')
  write(path.join(home, 'plugins/dsh-pod-ui/lib/index.js'), 'export const b = 2\n')
  write(path.join(home, 'plugins/dsh-pod-ui/package.json'), '{\n  "name": "dsh-pod-ui",\n  "version": "9.9.9"\n}\n')
  write(path.join(home, 'agy/relay.mjs'), 'const ok = true\n')
  return { root, home }
}

function run(home, root, args = [], extraEnv = {}) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      DSH_USER_HOME: home,
      VERIFY_UNIT: '',
      VERIFY_PORT: '1',
      CDP_URL: 'http://127.0.0.1:1/json/version',
      ENV_FILE: path.join(root, 'missing.env'),
      REPO_DIR: path.join(root, 'no-repo'),
      NODE_BIN: process.execPath,
      JOURNALD_CONF: path.join(root, 'etc/systemd/journald.conf'),
      JOURNALD_DROPIN_DIRS: `${path.join(root, 'usr/lib/systemd/journald.conf.d')} ${path.join(root, 'etc/systemd/journald.conf.d')}`,
      JOURNAL_DIR: path.join(root, 'var/log/journal'),
      RUNTIME_JOURNAL_DIR: path.join(root, 'run/log/journal'),
      MACHINE_ID_FILE: path.join(root, 'etc/machine-id'),
      ...extraEnv,
    },
  })
  return { ...r, lines: r.stdout.trim().split('\n') }
}

function line(lines, item) {
  return lines.find((l) => l.split(' | ')[1] === item)
}

function snapshot(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { recursive: true })) {
    const st = fs.statSync(path.join(dir, entry))
    out.push(`${entry} ${st.mode} ${st.size} ${st.mtimeMs}`)
  }
  return out.sort()
}

test('prints a summary line and one "level | item | result" line per check', () => {
  const { root, home } = makeHome()
  const r = run(home, root)
  assert.equal(r.status, 1)
  assert.match(r.lines[0], /^总体 FAIL（FAIL \d+ · PASS \d+ · SKIP \d+）· 127\.0\.0\.1:1 · /)
  for (const l of r.lines.slice(1)) assert.match(l, /^(FAIL|PASS|SKIP) \| \d+ [^|]+ \| .+$/)
  const levels = r.lines.slice(1).map((l) => l.split(' ')[0])
  assert.deepEqual(levels, [...levels].sort((a, b) => ['FAIL', 'PASS', 'SKIP'].indexOf(a) - ['FAIL', 'PASS', 'SKIP'].indexOf(b)))
})

test('checks deployed files without changing them', () => {
  const { root, home } = makeHome()
  const before = snapshot(root)
  const r = run(home, root)
  assert.deepEqual(snapshot(root), before)
  assert.match(line(r.lines, '2 插件语法'), /^PASS .*dsh-pod-ui 通过（版本 9\.9\.9）/)
  assert.match(line(r.lines, '9 记忆索引'), /^PASS .*INDEX\.md 10 行/)
  assert.match(line(r.lines, '8 MCP 沙箱'), /^PASS /)
  assert.match(line(r.lines, '10 凭据文件'), /600 /)
  assert.match(line(r.lines, '1 基座服务'), /^SKIP /)
  assert.match(line(r.lines, '3 单元测试'), /^SKIP /)
  assert.match(line(r.lines, '10 环境变量文件'), /^SKIP /)
})

test('flags an oversized memory index and an unsandboxed MCP launcher', () => {
  const { root, home } = makeHome({ indexLines: 81, mcp: 'exec node cli.js\n' })
  const r = run(home, root)
  assert.match(line(r.lines, '9 记忆索引'), /^FAIL .*81 行/)
  assert.match(line(r.lines, '8 MCP 沙箱'), /^FAIL .*没有 bwrap/)
})

test('reports a missing deployed plugin as FAIL', () => {
  const { root, home } = makeHome()
  fs.rmSync(path.join(home, 'agy'), { recursive: true })
  const r = run(home, root)
  assert.ok(r.lines.some((l) => /^FAIL \| 2 插件语法 \| pod-gemini 中转 不存在/.test(l)))
})

test('--trial targets the staging port and DSH_HOME', () => {
  const { root, home } = makeHome()
  const r = spawnSync('bash', [SCRIPT, '--trial'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, DSH_USER_HOME: home, REPO_DIR: path.join(root, 'no-repo'), CDP_URL: 'http://127.0.0.1:1/' },
  })
  assert.match(r.stdout, /127\.0\.0\.1:3084（试验实例）/)
  assert.match(r.stdout, /SKIP \| 1 基座服务 \| 没有 systemd 单元/)
  assert.ok(r.stdout.includes(`${home}/.dsh-staging 不存在`))
  assert.ok(r.stdout.includes(`${home}/work-staging/memory/INDEX.md 不存在`))
})

test('rejects unknown arguments', () => {
  const r = spawnSync('bash', [SCRIPT, '--bogus'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
})

test('runs the plugin unit tests from a relative REPO_DIR', () => {
  const repo = path.join(path.dirname(SCRIPT), '..')
  const r = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    cwd: repo,
    env: { PATH: process.env.PATH, REPO_DIR: '.', NODE_BIN: process.execPath, VERIFY_UNIT: '', VERIFY_PORT: '1', CDP_URL: 'http://127.0.0.1:1/' },
  })
  const tests = r.stdout.split('\n').filter((l) => l.split(' | ')[1] === '3 单元测试')
  assert.equal(tests.length, 3)
  for (const l of tests) assert.match(l, /^PASS .* \d+ 项通过$/)
})

function fenceMissing(rules) {
  const fn = fs.readFileSync(SCRIPT, 'utf8').match(/^fence_missing\(\) \{[\s\S]*?^\}$/m)[0]
  const r = spawnSync('bash', ['-c', `${fn}\nfence_missing "$1"`, 'x', rules], { encoding: 'utf8' })
  return r.stdout.trim().split('\n').filter(Boolean)
}

test('recognizes both per-network reject lines and a rejected address set', () => {
  const template = fs.readFileSync(path.join(path.dirname(SCRIPT), 'browser/pod-browser-fence.nft'), 'utf8')
  assert.deepEqual(fenceMissing(template), [])
  const withSet = (elements) => [
    'table inet pod_browser_fence {',
    '\tset blocked_v4 {',
    '\t\ttype ipv4_addr',
    '\t\tflags interval',
    `\t\telements = { ${elements} }`,
    '\t}',
    '\tchain forward {',
    '\t\ttype filter hook forward priority filter - 5; policy accept;',
    '\t\tip daddr @blocked_v4 limit rate 10/minute burst 5 packets log prefix "pod-browser-fence fwd: "',
    '\t\tip daddr @blocked_v4 counter packets 0 bytes 0 reject with icmpx admin-prohibited',
    '\t}',
    '}',
  ].join('\n')
  assert.deepEqual(fenceMissing(withSet('0.0.0.0/8, 10.0.0.0/8,\n\t\t\t     100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12,\n\t\t\t     192.168.0.0/16, 240.0.0.0/4')), [])
  assert.deepEqual(fenceMissing(withSet('10.0.0.0/8, 172.16.0.0/12')), ['192.168.0.0/16', '169.254.0.0/16'])
  const all = withSet('10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16')
  assert.deepEqual(fenceMissing(all.replace('counter packets 0 bytes 0 reject', 'limit rate 10/minute reject')), ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16'])
  assert.deepEqual(fenceMissing(all.replace('reject', 'accept')), ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16'])
})

const DROPIN = path.join(path.dirname(SCRIPT), 'journald/50-dsh-persistent.conf')

test('flags a journal that only lives in memory', () => {
  const { root, home } = makeHome()
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^FAIL .*var\/log\/journal 不存在（Storage=auto），journal 只在内存里/)
  write(path.join(root, 'etc/systemd/journald.conf'), '[Journal]\nStorage=volatile\n')
  fs.mkdirSync(path.join(root, 'var/log/journal'), { recursive: true })
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^FAIL .*Storage=volatile，重启前的日志会丢/)
})

test('the repo drop-in makes the journal persistent once journald has created its directory', () => {
  const { root, home } = makeHome()
  write(path.join(root, 'etc/systemd/journald.conf'), '[Journal]\n#Storage=auto\nStorage=volatile\n')
  fs.mkdirSync(path.join(root, 'etc/systemd/journald.conf.d'), { recursive: true })
  fs.copyFileSync(DROPIN, path.join(root, 'etc/systemd/journald.conf.d/50-dsh-persistent.conf'))
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^FAIL .*已配 Storage=persistent，但 .* 还没建（还没 systemctl restart systemd-journald && journalctl --flush）/)
  fs.mkdirSync(path.join(root, 'var/log/journal'), { recursive: true })
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^PASS .*Storage=persistent，写入 .*var\/log\/journal/)
})

test('reads journald drop-ins in file-name order, the higher-priority directory winning a shared name', () => {
  const { root, home } = makeHome()
  fs.mkdirSync(path.join(root, 'var/log/journal'), { recursive: true })
  const lib = path.join(root, 'usr/lib/systemd/journald.conf.d')
  const etc = path.join(root, 'etc/systemd/journald.conf.d')
  write(path.join(lib, '50-dsh-persistent.conf'), '[Journal]\nStorage=volatile\n')
  write(path.join(etc, '50-dsh-persistent.conf'), fs.readFileSync(DROPIN, 'utf8'))
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^PASS .*Storage=persistent/)
  write(path.join(lib, '90-vendor.conf'), '[Journal]\nStorage = volatile\n')
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^FAIL .*Storage=volatile/)
})

test('a journal directory left on disk does not pass while journald still writes to memory', () => {
  const { root, home } = makeHome()
  write(path.join(root, 'etc/systemd/journald.conf.d/50-dsh-persistent.conf'), fs.readFileSync(DROPIN, 'utf8'))
  fs.mkdirSync(path.join(root, 'var/log/journal'), { recursive: true })
  write(path.join(root, 'etc/machine-id'), '0123456789abcdef0123456789abcdef\n')
  write(path.join(root, 'run/log/journal/fedcba9876543210fedcba9876543210/system.journal'), '')
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^PASS /, 'a directory the initrd left under another machine id is ignored')
  write(path.join(root, 'run/log/journal/0123456789abcdef0123456789abcdef/system.journal'), '')
  assert.match(line(run(home, root).lines, '1 日志跨重启'), /^FAIL .*journal 还在写 .*run\/log\/journal（内存），重启就丢；跑 journalctl --flush/)
})

test('falls back to the vendor main journald.conf when /etc has none', () => {
  const { root, home } = makeHome()
  fs.mkdirSync(path.join(root, 'var/log/journal'), { recursive: true })
  const etcMain = path.join(root, 'etc/systemd/journald.conf')
  const vendorMain = path.join(root, 'usr/lib/systemd/journald.conf')
  write(vendorMain, '[Journal]\nStorage=volatile\n')
  const env = { JOURNALD_CONF: `${etcMain} ${vendorMain}` }
  assert.match(line(run(home, root, [], env).lines, '1 日志跨重启'), /^FAIL .*Storage=volatile/)
  write(etcMain, '[Journal]\nStorage=persistent\n')
  assert.match(line(run(home, root, [], env).lines, '1 日志跨重启'), /^PASS .*Storage=persistent/)
})

test('checks each module has a lesson file within 4 KB', () => {
  let { root, home } = makeHome()
  assert.match(line(run(home, root).lines, '9 模块踩坑本'), /^PASS /)
  ;({ root, home } = makeHome({ lessons: null }))
  assert.match(line(run(home, root).lines, '9 模块踩坑本'), /^FAIL .*缺少 AGENTS\.local\.md：inbox todo ops surf radar nas/)
  ;({ root, home } = makeHome({ lessons: 'x'.repeat(5000) }))
  assert.match(line(run(home, root).lines, '9 模块踩坑本'), /^FAIL .*超过 4096 字节/)
})

test('fails when global + module instructions exceed the agent-instructions budget', () => {
  let { root, home } = makeHome({ globalBytes: 64000 })
  assert.match(line(run(home, root).lines, '9 准则额度'), /^FAIL .*maxBytes 65536/)
  ;({ root, home } = makeHome({ globalBytes: 64000, cordis: '- id: agent-instructions\n  disabled: false\n  config:\n    maxBytes: 131072\n- id: ui-chat\n  config:\n    maxBytes: 10\n' }))
  assert.match(line(run(home, root).lines, '9 准则额度'), /^PASS .*maxBytes 131072/)
  ;({ root, home } = makeHome({ globalBytes: 64000, cordis: 'agent-instructions:\n  maxBytes: 131072\n' }))
  assert.match(line(run(home, root).lines, '9 准则额度'), /^PASS .*maxBytes 131072/)
})

test('fails the budget check when an instruction file is missing or unreadable, instead of counting it as 0 bytes', () => {
  const { root, home } = makeHome({ globalBytes: 0 })
  assert.match(line(run(home, root).lines, '9 准则额度'), /^FAIL .*读不到.*全局 AGENTS\.md/)
})

test('reads an inline agent-instructions maxBytes', () => {
  const { root, home } = makeHome({ globalBytes: 64000, cordis: '- id: agent-instructions\n  disabled: false\n  config: { maxBytes: 131072 }\n' })
  assert.match(line(run(home, root).lines, '9 准则额度'), /^PASS .*maxBytes 131072/)
})

test('ignores a commented-out maxBytes', () => {
  const { root, home } = makeHome({ globalBytes: 64000, cordis: '- id: agent-instructions\n  config:\n    # maxBytes: 131072\n' })
  assert.match(line(run(home, root).lines, '9 准则额度'), /^FAIL .*maxBytes 65536/)
})
