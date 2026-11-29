import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const RULES = '~/work/memory/proactive-rules.md'

test('rules template stays short and keeps the must-deliver section', () => {
  const t = read('deploy/memory-template/proactive-rules.md')
  assert.ok(t.trimEnd().split('\n').length <= 40)
  for (const h of ['## 必达', '## 显式偏好', '## 静默', '## 提前', '## 观察']) assert.ok(t.includes(h), h)
  const must = t.split('## 必达')[1].split('\n## ')[0]
  for (const k of ['诱饵被读', '运行时被改', '有具体时间的待办']) assert.ok(must.includes(k), k)
})

test('memory index template lists the rules file and stays within its limits', () => {
  const t = read('deploy/memory-template/INDEX.md')
  assert.ok(t.includes('`proactive-rules.md`'))
  assert.ok(t.trimEnd().split('\n').length <= 80)
  assert.ok(Buffer.byteLength(t) <= 4096)
})

test('only the pilot modules read the rules before pushing', () => {
  for (const m of ['ops', 'todo']) {
    const t = read(`modules/${m}/AGENTS.md`)
    assert.ok(t.includes(RULES), m)
    assert.ok(t.includes('推送反馈:'), m)
    assert.ok(t.includes('必达不受规则影响'), m)
  }
  for (const m of ['inbox', 'radar', 'surf', 'nas']) assert.ok(!read(`modules/${m}/AGENTS.md`).includes('proactive-rules'), m)
})

test('nightly review maintains the rules with a bounded search', () => {
  const review = read('deploy/dsh/AGENTS.md').split('- **每晚复盘**')[1].split('\n## ')[0]
  assert.ok(review.includes(RULES))
  assert.match(review, /最多 2 次会话搜索/)
  assert.match(review, /不改「必达」段/)
})
