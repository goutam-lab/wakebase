import fs from 'node:fs'
import path from 'node:path'

const CODE_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs'])

function walkCodeFiles(dir, out, depth = 0) {
  if (depth > 5 || !fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.git') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkCodeFiles(full, out, depth + 1)
    else if (CODE_EXTS.has(path.extname(entry.name))) out.push(full)
  }
}

export function auditProject(cwd) {
  const findings = []
  let packageName = null
  let hasNext = false
  let hasSupabase = false

  const pkgPath = path.join(cwd, 'package.json')
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
      packageName = pkg.name ?? null
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      hasNext = Boolean(deps.next)
      hasSupabase = Boolean(deps['@supabase/supabase-js'] || deps['@supabase/ssr'])
    } catch {
      findings.push({ level: 'error', message: 'Malformed package.json' })
    }
  } else {
    findings.push({ level: 'error', message: 'Missing package.json' })
  }

  const appRoots = ['app', 'src/app'].filter(r => fs.existsSync(path.join(cwd, r)))
  if (appRoots.length === 1) findings.push({ level: 'ok', message: `App Router root: ${appRoots[0]}` })
  else findings.push({ level: 'error', message: `Expected 1 App Router root, found ${appRoots.length}` })

  const codeFiles = []
  for (const sub of ['app', 'src', 'lib', 'utils']) {
    walkCodeFiles(path.join(cwd, sub), codeFiles)
  }

  const supabaseFiles = []
  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8')
    if (!/@supabase\/(supabase-js|ssr)/.test(content)) continue
    const trimmed = content.trimStart()
    const isClient = /^['"]use client['"]/.test(trimmed)
    const usesCreate = /\bcreate(?:Browser|Server)?Client\b/.test(content)
    supabaseFiles.push({
      file: path.relative(cwd, file).replace(/\\/g, '/'),
      kind: isClient ? 'client_component' : 'server',
      uses_create_client: usesCreate
    })
  }

  if (supabaseFiles.length > 0 && supabaseFiles.every(f => f.kind === 'client_component')) {
    findings.push({
      level: 'warn',
      message: 'All detected Supabase clients are in "use client" files; scheduled mode is recommended over activity-aware mode'
    })
  }

  const envExampleKeys = []
  for (const name of ['.env.example', '.env.local.example']) {
    const ep = path.join(cwd, name)
    if (!fs.existsSync(ep)) continue
    for (const line of fs.readFileSync(ep, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=/)
      if (m?.[1]) envExampleKeys.push(m[1])
    }
  }

  const existingCrons = []
  const vercelPath = path.join(cwd, 'vercel.json')
  if (fs.existsSync(vercelPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'))
      if (Array.isArray(cfg.crons)) {
        for (const j of cfg.crons) {
          if (typeof j?.path === 'string' && typeof j?.schedule === 'string') {
            existingCrons.push({ path: j.path, schedule: j.schedule })
          }
        }
      }
    } catch {
      findings.push({ level: 'error', message: 'Malformed vercel.json' })
    }
  }

  return {
    package_name: packageName,
    app_roots: appRoots,
    has_next: hasNext,
    has_supabase: hasSupabase,
    supabase_files: supabaseFiles,
    env_example_keys: envExampleKeys,
    existing_crons: existingCrons,
    findings
  }
}
