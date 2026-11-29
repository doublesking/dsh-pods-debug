import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const minutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const gap = (a, b) => {
  const d = Math.abs(a - b)
  return Math.min(d, 1440 - d)
}

function section(text, heading) {
  return text.split(`## ${heading}`)[1].split('\n## ')[0]
}

function rows(text, heading) {
  return section(text, heading)
    .split('\n')
    .filter((l) => /^\| \d\d:\d\d/.test(l))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
}

const SCHEDULE = read('deploy/schedule.md')
const fixed = rows(SCHEDULE, '定点任务').map(([time, freq, name, owner, kind]) => ({ at: minutes(time), time, freq, name, owner, kind }))
const staggered = fixed.filter((r) => ['dsh', 'timer', '窗口'].includes(r.kind))
const avoid = rows(SCHEDULE, '系统任务（参考）')
  .filter((r) => r[4] === '避开')
  .map(([range, , name]) => {
    const [from, to] = range.split('–').map(minutes)
    return { from, to, name }
  })

test('schedule table parses and covers the known jobs', () => {
  for (const name of ['春川机器巡检', '每日回顾', 'AI 要闻精选推送', '每日复盘', '每日简报', '垃圾清理']) {
    assert.ok(fixed.some((r) => r.name === name && r.kind === 'dsh'), name)
  }
  assert.ok(fixed.some((r) => r.kind === 'timer' && r.name.includes('pod-history')))
  assert.ok(avoid.length >= 2)
})

test('every pair of fixed jobs is at least 15 minutes apart', () => {
  for (let i = 0; i < staggered.length; i++) {
    for (let j = i + 1; j < staggered.length; j++) {
      const [a, b] = [staggered[i], staggered[j]]
      assert.ok(gap(a.at, b.at) >= 15, `${a.time} ${a.name} vs ${b.time} ${b.name}`)
    }
  }
})

test('22:45–23:15 is reserved for the nightly review', () => {
  const inWindow = fixed.filter((r) => r.at >= minutes('22:45') && r.at <= minutes('23:15'))
  assert.deepEqual(inWindow.map((r) => r.name), ['每日复盘'])
  assert.equal(inWindow[0].time, '23:00')
})

test('no dsh job falls inside a system window marked avoid', () => {
  for (const r of fixed.filter((x) => x.kind === 'dsh')) {
    for (const w of avoid) assert.ok(r.at < w.from || r.at > w.to, `${r.time} ${r.name} in ${w.name}`)
  }
})

test('module guidelines and docs agree with the schedule table', () => {
  const at = (name) => fixed.find((r) => r.name === name).time
  assert.match(read('modules/ops/AGENTS.md'), new RegExp(`每日巡检\\*\\*：每天 ${at('春川机器巡检')}`))
  assert.match(read('modules/todo/AGENTS.md'), new RegExp(`每日回顾\\*\\*：每天 ${at('每日回顾')}`))
  const inbox = read('modules/inbox/AGENTS.md')
  assert.ok(inbox.includes(`| 每日简报 | 每天 ${at('每日简报')} |`))
  assert.ok(inbox.includes(`| 垃圾清理 | 每周日 ${at('垃圾清理')} |`))
  const work = read('docs/DSH-Pods-工作文档.md').split('### 4.1')[1].split('\n## ')[0]
  for (const r of fixed.filter((x) => x.kind === 'dsh' && x.freq === '每天' && !x.owner.includes('Inbox'))) {
    assert.ok(work.includes(`| 每天 ${r.time} | ${r.name} |`), r.name)
  }
  const timer = (unit) => fixed.find((r) => r.kind === 'timer' && r.name.includes(unit))
  assert.ok(read('deploy/dsh/AGENTS.md').includes('每晚复盘**（23:00 定时任务）'))
  assert.ok(timer('pod-history.timer').time === '23:45')
  assert.equal(at('AI 要闻精选推送'), '08:45')
  assert.ok(read('deploy/systemd/pod-verify.timer').includes(`OnCalendar=*-*-* ${timer('pod-verify.timer').time}:00 Asia/Shanghai`))
})

test('global guidelines point at the schedule table before creating schedules', () => {
  const rule = section(read('deploy/dsh/AGENTS.md'), '并发')
  assert.ok(rule.includes('`~/work/docs/schedule.md`'))
  assert.match(rule, /至少隔 15 分钟/)
  assert.match(rule, /22:45–23:15 只留给每晚复盘/)
  assert.ok(read('deploy/README.md').includes('`/home/dsh/work/docs/schedule.md`'))
})
