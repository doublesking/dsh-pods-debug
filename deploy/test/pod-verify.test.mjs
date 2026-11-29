import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEPLOY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(DEPLOY, 'verify-e2e.sh')
const CHECK = path.join(DEPLOY, '..', 'modules/ops/bin/check.sh')

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pod-verify-'))
}

function verify(root, args, extraEnv = {}) {
  return spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      DSH_USER_HOME: path.join(root, 'home'),
      VERIFY_UNIT: '',
      VERIFY_PORT: '1',
      CDP_URL: 'http://127.0.0.1:1/json/version',
      ENV_FILE: path.join(root, 'missing.env'),
      REPO_DIR: path.join(DEPLOY, '..'),
      NODE_BIN: process.execPath,
      ...extraEnv,
    },
  })
}

test('--save writes latest.txt and a timestamped copy matching stdout, readable by others', () => {
  const root = tmp()
  const dir = path.join(root, 'state')
  const r = verify(root, ['--save', dir], { UNIT_TESTS: '0' })
  assert.equal(r.status, 1)
  const latest = fs.readFileSync(path.join(dir, 'latest.txt'), 'utf8')
  assert.equal(latest, r.stdout)
  assert.equal(fs.statSync(path.join(dir, 'latest.txt')).mode & 0o777, 0o644)
  const copies = fs.readdirSync(dir).filter((n) => /^\d{8}-\d{6}\.txt$/.test(n))
  assert.equal(copies.length, 1)
  assert.equal(fs.readFileSync(path.join(dir, copies[0]), 'utf8'), latest)
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('.')), [])
  assert.match(latest, /^SKIP \| 3 单元测试 \| 这次不跑（UNIT_TESTS=0）$/m)
})

test('--save keeps only the 30 newest timestamped results', () => {
  const root = tmp()
  const dir = path.join(root, 'state')
  fs.mkdirSync(dir)
  for (let i = 0; i < 35; i++) fs.writeFileSync(path.join(dir, `200001${String(i + 1).padStart(2, '0')}-000000.txt`), 'old\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep\n')
  verify(root, ['--save', dir], { UNIT_TESTS: '0' })
  const copies = fs.readdirSync(dir).filter((n) => /^\d{8}-\d{6}\.txt$/.test(n)).sort()
  assert.equal(copies.length, 30)
  assert.equal(copies[0], '20000107-000000.txt')
  assert.ok(fs.existsSync(path.join(dir, 'notes.txt')))
})

test('--save without a directory, or an unwritable one, is an error', () => {
  const root = tmp()
  assert.equal(verify(root, ['--save']).status, 2)
  const file = path.join(root, 'not-a-dir')
  fs.writeFileSync(file, 'x')
  const r = verify(root, ['--save', path.join(file, 'sub')], { UNIT_TESTS: '0' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /结果没能写进/)
})

function checkVerify(resultFile, ageHours = 0) {
  const src = fs.readFileSync(CHECK, 'utf8')
  const fn = src.match(/^VERIFY_RESULT=[\s\S]*?^check_verify\(\) \{[\s\S]*?^\}$/m)[0]
  if (fs.existsSync(resultFile) && ageHours) {
    const t = Date.now() / 1000 - ageHours * 3600
    fs.utimesSync(resultFile, t, t)
  }
  const script = `export LC_ALL=C\nLINES=()\nadd() { LINES+=("$1 | $2 | $3"); }\n${fn}\ncheck_verify\nprintf '%s\\n' "\${LINES[@]}"`
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, VERIFY_RESULT: resultFile } })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim().split('\n')
}

test('Ops check.sh turns a saved FAIL result into one FAIL line naming the items', () => {
  const f = path.join(tmp(), 'latest.txt')
  fs.writeFileSync(f, [
    '总体 FAIL（FAIL 3 · PASS 20 · SKIP 4）· 127.0.0.1:3083 · 2026-11-23 07:40 CST',
    'FAIL | 1 基座服务 | dsh-personal inactive',
    'FAIL | 1 基座 HTTP | GET / 返回 000',
    'FAIL | 6 浏览器 CDP | 没有返回版本信息',
    'PASS | 2 插件语法 | dsh-pod-ui 通过',
    'SKIP | 3 单元测试 | 这次不跑（UNIT_TESTS=0）',
  ].join('\n') + '\n')
  assert.deepEqual(checkVerify(f), ['FAIL | 部署自检 | 3 项 FAIL：基座服务、基座 HTTP、浏览器 CDP（2026-11-23 07:40 那次）'])
})

test('Ops check.sh reports a passing result as OK, and a missing or stale one as WARN', () => {
  const dir = tmp()
  const f = path.join(dir, 'latest.txt')
  fs.writeFileSync(f, '总体 PASS（FAIL 0 · PASS 22 · SKIP 5）· 127.0.0.1:3083 · 2026-11-23 07:40 CST\nPASS | 1 基座服务 | dsh-personal active\n')
  assert.deepEqual(checkVerify(f), ['OK | 部署自检 | 全部通过（2026-11-23 07:40，PASS 22 · SKIP 5）'])
  assert.deepEqual(checkVerify(f, 30), ['FAIL | 部署自检 | 定时自检没按时跑：上次结果是 30 小时前（那次 0 项 FAIL）'])
  assert.match(checkVerify(path.join(dir, 'missing.txt'))[0], /^WARN \| 部署自检 \| 没有结果/)
  fs.writeFileSync(f, 'garbage\n')
  assert.match(checkVerify(f)[0], /^WARN \| 部署自检 \| 结果文件看不懂/)
})

test('Ops check.sh reports a result from before the last 07:40 run as a missed run, not as the old FAIL', () => {
  const f = path.join(tmp(), 'latest.txt')
  fs.writeFileSync(f, '总体 FAIL（FAIL 1 · PASS 20 · SKIP 4）· 127.0.0.1:3083 · 2026-11-22 07:40 CST\nFAIL | 1 基座服务 | dsh-personal inactive\n')
  assert.deepEqual(checkVerify(f, 24.5), ['FAIL | 部署自检 | 定时自检没按时跑：上次结果是 24 小时前（那次 1 项 FAIL）'])
})

test('an index the dsh user cannot read is a FAIL, not 0 lines', { skip: process.getuid?.() === 0 }, () => {
  const root = tmp()
  const index = path.join(root, 'home/work/memory/INDEX.md')
  fs.mkdirSync(path.dirname(index), { recursive: true })
  fs.writeFileSync(index, '# index\n')
  fs.chmodSync(index, 0o000)
  const r = verify(root, [], { UNIT_TESTS: '0' })
  assert.match(r.stdout, /^FAIL \| 9 记忆索引 \| INDEX\.md 存在但 dsh 读不到$/m)
})

test('--save replaces a planted symlink instead of writing through it', () => {
  const root = tmp()
  const dir = path.join(root, 'state')
  fs.mkdirSync(dir)
  const victim = path.join(root, 'victim')
  fs.writeFileSync(victim, 'untouched\n')
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const stamp = (t) => fmt.format(t).replace(/[-:]/g, '').replace(' ', '-')
  for (let i = 0; i < 20; i++) fs.symlinkSync(victim, path.join(dir, `${stamp(new Date(Date.now() + i * 1000))}.txt`))
  fs.symlinkSync(victim, path.join(dir, 'latest.txt'))
  const r = verify(root, ['--save', dir], { UNIT_TESTS: '0' })
  assert.equal(r.status, 1)
  assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched\n')
  assert.ok(!fs.lstatSync(path.join(dir, 'latest.txt')).isSymbolicLink())
  const written = fs.readdirSync(dir).filter((n) => /^\d{8}-\d{6}\.txt$/.test(n) && !fs.lstatSync(path.join(dir, n)).isSymbolicLink())
  assert.equal(written.length, 1)
})

test('Ops check.sh reads the file the real script saves', () => {
  const root = tmp()
  const dir = path.join(root, 'state')
  verify(root, ['--save', dir], { UNIT_TESTS: '0' })
  const [first] = checkVerify(path.join(dir, 'latest.txt'))
  assert.match(first, /^FAIL \| 部署自检 \| \d+ 项 FAIL：.*基座 HTTP.*（\d{4}-\d{2}-\d{2} \d{2}:\d{2} 那次）$/)
})

test('systemd units: timer starts the service, which runs the root-owned copy with --save into its StateDirectory', () => {
  const svc = fs.readFileSync(path.join(DEPLOY, 'systemd/pod-verify.service'), 'utf8')
  const timer = fs.readFileSync(path.join(DEPLOY, 'systemd/pod-verify.timer'), 'utf8')
  assert.match(timer, /^Unit=pod-verify\.service$/m)
  assert.match(timer, /^OnBootSec=\S+$/m)
  assert.match(timer, /^OnCalendar=.+ Asia\/Shanghai$/m)
  assert.match(svc, /^ExecStart=\/bin\/bash \/usr\/local\/libexec\/pod-verify\/verify-e2e\.sh --save \/var\/lib\/pod-verify$/m)
  assert.match(svc, /^StateDirectory=pod-verify$/m)
  assert.match(svc, /^Environment=UNIT_TESTS=0$/m)
  assert.match(svc, /^SuccessExitStatus=1$/m)
  assert.doesNotMatch(svc, /^User=/m)
  const src = fs.readFileSync(CHECK, 'utf8')
  assert.match(src, /VERIFY_RESULT:-\/var\/lib\/pod-verify\/latest\.txt/)
})
