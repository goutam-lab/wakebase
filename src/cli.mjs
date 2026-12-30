#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { probe } from './probe.mjs'

const exists = p => fs.existsSync(p)
const read = p => fs.readFileSync(p, 'utf8')
const hash = s => createHash('sha256').update(s).digest('hex')
const fail = s => { throw new Error('WakeBase ' + s) }

const manifest = '.wakebase-install.json'
const config = 'vercel.json'
const nextConfigs = ['next.config.js', 'next.config.mjs', 'next.config.cjs', 'next.config.ts']
const task = { path: '/api/wakebase', schedule: '0 9 * * *' }

function getArg(argv, flag) {
  const idx = argv.indexOf(flag)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null
}

function formatUtc(epochS) {
  if (!epochS) return 'none'
  return new Date(epochS * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
}

export function safe(p) {
  let cur = ''
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    cur = cur ? cur + '/' + part : part
    if (fs.lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) fail('refuses symbolic links')
  }
}

export function redact(text) {
  return String(text)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/(sb_(?:publishable|secret)_)[A-Za-z0-9._-]+/g, '$1[REDACTED]')
    .replace(/(CRON_SECRET|WAKEBASE_PUBLISHABLE_KEY)\s*[:=]\s*(['"]?)[^\s,'"]+\2/g, '$1=[REDACTED]')
}

export function checkNextConfig() {
  for (const file of nextConfigs) {
    safe(file)
    if (!exists(file)) continue
    const raw = read(file)
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    const errors = []
    const warnings = []
    if (/output\s*:\s*['"]export['"]/.test(stripped)) errors.push('output: "export" disables Route Handlers')
    if (/\bbasePath\s*:/.test(stripped)) errors.push('basePath moves /api/wakebase away from the default cron path')
    if (/trailingSlash\s*:\s*true\b/.test(stripped)) errors.push('trailingSlash: true redirects /api/wakebase and breaks cron delivery')
    if (/\bpageExtensions\s*:/.test(stripped)) errors.push('custom pageExtensions are unsupported in preview')
    if (/\brewrites\s*[:(]/.test(stripped)) warnings.push('rewrites detected; verify /api/wakebase is not rewritten')
    const isDynamic = /process\.env|import\(|require\(/.test(stripped) && errors.length === 0
    return { status: isDynamic ? 'unknown' : 'known', file, errors, warnings }
  }
  return { status: 'known', file: null, errors: [], warnings: [] }
}

function previewPlan(plan) {
  const lines = []
  for (const [p, v] of plan) {
    const old = exists(p) ? read(p) : null
    if (v === null) {
      lines.push(`--- Remove ${p}`)
      if (old !== null) {
        const oldLines = redact(old).trimEnd().split('\n')
        for (const l of oldLines.slice(0, 12)) lines.push(`- ${l}`)
        if (oldLines.length > 12) lines.push(`- ... (${oldLines.length - 12} more lines)`)
      }
    } else if (old !== null) {
      lines.push(`~~~ Update ${p}`)
      for (const l of redact(old).trimEnd().split('\n')) lines.push(`- ${l}`)
      for (const l of redact(v).trimEnd().split('\n')) lines.push(`+ ${l}`)
    } else {
      lines.push(`+++ Create ${p}`)
      const newLines = redact(v).trimEnd().split('\n')
      for (const l of newLines.slice(0, 15)) lines.push(`+ ${l}`)
      if (newLines.length > 15) lines.push(`+ ... (${newLines.length - 15} more lines)`)
    }
  }
  return lines.join('\n')
}

export function change(plan, { apply = process.argv.includes('--apply'), writeFile = fs.writeFileSync, renameFile = fs.renameSync, unlinkFile = fs.unlinkSync } = {}) {
  console.log(previewPlan(plan))
  if (!apply) return console.log('Preview only. Add --apply to accept.')
  const undo = []
  const createdDirs = []
  let tempPath = null
  try {
    for (const [p, v] of plan) {
      const old = exists(p) ? read(p) : null
      undo.push([p, old])
      if (v === null) {
        unlinkFile(p)
      } else {
        const dir = path.dirname(p)
        if (dir !== '.' && !exists(dir)) {
          const parts = dir.split(/[\\/]/).filter(Boolean)
          let cur = ''
          for (const part of parts) {
            cur = cur ? path.join(cur, part) : part
            if (!exists(cur)) {
              fs.mkdirSync(cur)
              createdDirs.push(cur)
            }
          }
        }
        tempPath = `${p}.wakebase-tmp-${process.pid}`
        writeFile(tempPath, v, 'utf8')
        renameFile(tempPath, p)
        tempPath = null
      }
    }
  } catch (e) {
    if (tempPath) fs.rmSync(tempPath, { force: true })
    for (const [p, v] of undo.reverse()) {
      if (v === null) fs.rmSync(p, { force: true })
      else fs.writeFileSync(p, v, 'utf8')
    }
    for (const d of createdDirs.reverse()) {
      try { if (exists(d) && fs.readdirSync(d).length === 0) fs.rmdirSync(d) } catch {}
    }
    throw e
  }
  console.log('Review git diff and redeploy. Empty directories may remain.')
}

function readJson(file, label) {
  try {
    return JSON.parse(read(file))
  } catch {
    fail(`invalid ${label}`)
  }
}

function diagnoseEnv(env) {
  const secret = env.CRON_SECRET
  const url = env.WAKEBASE_URL
  const key = env.WAKEBASE_PUBLISHABLE_KEY
  return [
    ['CRON_SECRET', !secret ? 'unknown locally (not set; configure 32+ char secret in hosting)' : secret.length >= 32 ? 'known valid locally' : 'known invalid locally (must be at least 32 characters)'],
    ['WAKEBASE_URL', !url ? 'unknown locally (not set; configure https://<ref>.supabase.co)' : /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ? 'known valid locally' : 'known invalid locally (must match https://<ref>.supabase.co without trailing slash)'],
    ['WAKEBASE_PUBLISHABLE_KEY', !key ? 'unknown locally (not set; configure sb_publishable_ key)' : key.startsWith('sb_publishable_') ? 'known valid locally' : 'known invalid locally (must start with sb_publishable_)']
  ]
}

export async function main(argv = process.argv) {
  const cmd = argv[2]
  if (cmd === 'test') {
    const result = await probe(process.env)
    console.log(result)
    if (result !== 'ok') process.exitCode = 1
    return
  }
  if (cmd === 'demo') {
    const sub = argv[3] || 'run'
    if (sub === 'run' || sub === 'enable') {
      const result = await probe({ ...process.env, WAKEBASE_DEMO_MODE: 'true' })
      console.log(`Demo mode probe: ${result}`)
      console.log('To enable Demo Mode in deployment, set WAKEBASE_DEMO_MODE=true in server-only settings.')
    } else {
      console.log('To disable Demo Mode, remove WAKEBASE_DEMO_MODE from server-only settings and redeploy.')
    }
    return
  }
  if (cmd === 'audit') {
    const { auditProject } = await import('./ast.mjs')
    const report = auditProject(process.cwd())
    console.log(JSON.stringify(report, null, 2))
    if (report.findings.some(f => f.level === 'error')) process.exitCode = 1
    return
  }
  const allowLocalHttp = process.env.WAKEBASE_ALLOW_LOCALHOST_TEST === '1'
  const validCloudUrl = u => Boolean(u && (/^https:\/\//.test(u) || (allowLocalHttp && /^http:\/\/127\.0\.0\.1:\d+$/.test(u))))
  if (cmd === 'connect') {
    const cloudUrl = process.env.WAKEBASE_CLOUD_URL?.replace(/\/$/, '')
    const invite = getArg(argv, '--invite')
    if (!validCloudUrl(cloudUrl)) fail('WAKEBASE_CLOUD_URL (https://...) is required')
    if (!invite || !invite.startsWith('wb_pair_')) fail('--invite wb_pair_... is required')
    const initial = await probe(process.env)
    if (initial !== 'ok') fail(`initial database probe must succeed before pairing (got ${initial})`)
    const res = await fetch(cloudUrl + '/v1/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        invite_code: invite,
        initial_probe_ok: true,
        supabase_url: process.env.WAKEBASE_URL || ''
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000)
    })
    if (res.status !== 201) fail(`pairing failed with HTTP ${res.status}`)
    const data = await res.json()
    console.log(`Paired project: ${data.project_id} (${data.name})`)
    console.log('Store the issued project token in server-only WAKEBASE_PROJECT_TOKEN (shown once):')
    console.log(data.project_token)
    return
  }
  if (cmd === 'disconnect' || cmd === 'pause' || cmd === 'resume' || cmd === 'configure') {
    const cloudUrl = process.env.WAKEBASE_CLOUD_URL?.replace(/\/$/, '')
    const ownerToken = process.env.WAKEBASE_OWNER_TOKEN
    const projectId = getArg(argv, '--project')
    if (cmd === 'configure' && !cloudUrl) {
      const sched = getArg(argv, '--schedule')
      if (!sched) fail('provide --schedule "<cron>" or configure WAKEBASE_CLOUD_URL for cloud settings')
      const cfg = exists(config) ? readJson(config, config) : {}
      const jobs = Array.isArray(cfg.crons) ? cfg.crons : []
      const idx = jobs.findIndex(j => j?.path?.replace(/\/$/, '') === task.path)
      if (idx < 0) fail('no local /api/wakebase cron entry found; run init --apply first')
      jobs[idx] = { path: task.path, schedule: sched }
      cfg.crons = jobs
      return change([[config, JSON.stringify(cfg, null, 2) + '\n']], { apply: argv.includes('--apply') })
    }
    if (!cloudUrl || !ownerToken || !projectId) {
      fail(`${cmd} requires WAKEBASE_CLOUD_URL, WAKEBASE_OWNER_TOKEN, and --project <id>`)
    }
    if (cmd === 'disconnect') {
      if (!argv.includes('--confirm')) fail('disconnect requires --confirm to prevent accidental deletion')
      const res = await fetch(`${cloudUrl}/v1/projects/${projectId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000)
      })
      if (res.status !== 204) fail(`disconnect failed with HTTP ${res.status}`)
      console.log(`Disconnected and deleted cloud project ${projectId}. Run remove --apply locally if retiring.`)
      return
    }
    const patch =
      cmd === 'pause'
        ? { enabled: false }
        : cmd === 'resume'
          ? { enabled: true }
          : { interval_s: Number(getArg(argv, '--interval') || 432000) }
    const res = await fetch(`${cloudUrl}/v1/projects/${projectId}/settings`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(patch),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000)
    })
    if (res.status !== 200) fail(`${cmd} failed with HTTP ${res.status}`)
    console.log(`${cmd} succeeded for ${projectId}`)
    return
  }

  const supported = ['init', 'remove', 'doctor', 'status', 'logs']
  if (!supported.includes(cmd)) {
    return console.log('init | doctor | test | status | configure | connect | disconnect | logs | audit | demo | pause | resume | remove')
  }
  for (const p of ['package.json', config, manifest, 'app', 'src/app']) safe(p)
  if (!exists('package.json')) fail('missing package.json')
  const pkg = readJson('package.json', 'package.json')
  if (!pkg || Array.isArray(pkg) || typeof pkg !== 'object') fail('invalid package.json')
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const roots = ['app', 'src/app'].filter(p => exists(p))
  if (roots.length !== 1) fail('needs exactly one app or src/app directory')
  const dir = roots[0] + '/api/wakebase'
  const route = dir + '/route.js'
  safe(route)
  const cfg = exists(config) ? readJson(config, config) : {}
  if (!cfg || Array.isArray(cfg) || typeof cfg !== 'object' || ('crons' in cfg && !Array.isArray(cfg.crons))) fail('invalid vercel.json')
  const jobs = cfg.crons || []
  const matches = jobs.filter(j => j && typeof j === 'object' && typeof j.path === 'string' && j.path.replace(/\/$/, '') === task.path)
  const installed = exists(manifest) ? readJson(manifest, manifest) : null
  const intact = !!installed && exists(route) && hash(read(route)) === installed.hash &&
    matches.length === 1 && matches[0].path === task.path && matches[0].schedule === task.schedule && Object.keys(matches[0]).length === 2
  const nextInfo = checkNextConfig()

  if (cmd === 'status' || cmd === 'doctor' || cmd === 'logs') {
    console.log(intact ? 'Known: local integration intact' : 'Known: missing or changed installation (run init --apply or review manual edits)')
    const cloudUrl = process.env.WAKEBASE_CLOUD_URL?.replace(/\/$/, '')
    const projectToken = process.env.WAKEBASE_PROJECT_TOKEN
    if ((cmd === 'status' || cmd === 'logs') && validCloudUrl(cloudUrl) && projectToken) {
      try {
        const res = await fetch(cloudUrl + '/v1/status', {
          headers: { authorization: 'Bearer ' + projectToken },
          redirect: 'manual',
          signal: AbortSignal.timeout(4000)
        })
        if (res.status === 200) {
          const snap = await res.json()
          console.log(`Health status: ${snap.health_status}`)
          console.log(`Scheduled contact: ${snap.last_contact ? formatUtc(snap.last_contact) : 'Awaiting first scheduled run'}`)
          if (snap.schedule_overdue) console.log('Schedule overdue (>36h since last contact)')
          console.log(`Last app activity: ${formatUtc(snap.last_app)}`)
          console.log(`Last confirmed probe: ${formatUtc(snap.last_probe)}`)
          console.log(`Earliest next eligibility: ${formatUtc(snap.next_eligible_at)}`)
          if (cmd === 'logs' && Array.isArray(snap.recent_runs)) {
            for (const r of snap.recent_runs) {
              console.log(`  day=${r.day} started=${formatUtc(r.started)} result=${r.result} duration_ms=${r.duration_ms ?? '-'}`)
            }
          }
          return
        }
        console.log(`Unknown: cloud status returned HTTP ${res.status}`)
      } catch {
        console.log('Unknown: cloud status service unreachable')
      }
    } else {
      console.log('Unknown: scheduled execution (check Vercel production logs for daily 09:00 UTC run)')
    }
    if (cmd === 'doctor') {
      if (nextInfo.errors.length) console.log(`Known: unsupported ${nextInfo.file} (${nextInfo.errors.join('; ')})`)
      else if (nextInfo.status === 'unknown') console.log(`Unknown: ${nextInfo.file} uses dynamic expressions; verify no export/basePath/trailingSlash/rewrites`)
      else console.log(`Known: Next.js config compatible${nextInfo.file ? ' (' + nextInfo.file + ')' : ''}`)
      for (const w of nextInfo.warnings) console.log(`Warning: ${w}`)
      for (const [k, msg] of diagnoseEnv(process.env)) console.log(`${k}: ${msg}`)
      console.log('Unknown: middleware, redirects, caching and deployment protection (verify in production)')
    }
    if (!intact || nextInfo.errors.length) process.exitCode = 1
    return
  }

  if (cmd === 'remove') {
    if (!intact) fail('cannot confirm ownership. Review manually.')
    cfg.crons = jobs.filter(j => j !== matches[0])
    if (!cfg.crons.length && !installed.hadCrons) delete cfg.crons
    return change([[route, null], [config, !installed.hadConfig && !Object.keys(cfg).length ? null : JSON.stringify(cfg, null, 2) + '\n'], [manifest, null]], { apply: argv.includes('--apply') })
  }

  if (intact) return console.log('Already configured')
  if (!deps.next || !deps['@supabase/supabase-js']) fail('requires Next.js and supabase-js')
  if (nextInfo.errors.length) fail(`unsupported ${nextInfo.file}: ${nextInfo.errors.join('; ')}`)
  for (const w of nextInfo.warnings) console.log(`Warning: ${w}`)
  if (installed || matches.length || (exists(dir) && fs.readdirSync(dir).length)) fail('existing installation or conflict')

  const source = read(new URL('./probe.mjs', import.meta.url))
    .replaceAll('export function', 'function').replaceAll('export async function', 'async function') +
    "\nexport const runtime='nodejs'\nexport const dynamic='force-dynamic'\nexport async function GET(request){return handle(request,process.env)}\n"
  const meta = { hash: hash(source), hadConfig: exists(config), hadCrons: 'crons' in cfg }
  cfg.crons = [...jobs, task]
  change([[route, source], [config, JSON.stringify(cfg, null, 2) + '\n'], [manifest, JSON.stringify(meta, null, 2) + '\n']], { apply: argv.includes('--apply') })
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href
if (isEntry) {
  main().catch(e => {
    console.error(e.message?.startsWith('WakeBase ') ? e.message : 'Check project files, permissions and JSON syntax')
    process.exitCode = 1
  })
}
