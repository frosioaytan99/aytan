import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, '..')
const repoRoot = path.resolve(appRoot, '..')
const failures = []
const checks = []

function check(condition, message) {
  checks.push({ ok: Boolean(condition), message })
  if (!condition) failures.push(message)
}

function walk(directory) {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (['node_modules', '.next', 'coverage', '.git'].includes(entry.name)) return []
      return walk(fullPath)
    }
    return /\.(?:[cm]?js|tsx?|jsx?)$/.test(entry.name) ? [fullPath] : []
  })
}

const sourceFiles = walk(path.join(appRoot, 'src'))
const sourceText = sourceFiles.map(file => ({
  file: path.relative(repoRoot, file).replaceAll(path.sep, '/'),
  content: fs.readFileSync(file, 'utf8'),
}))

// A Supabase service-role/secret key must never be exposed through NEXT_PUBLIC_*.
for (const { file, content } of sourceText) {
  const publicSecret = /NEXT_PUBLIC_[A-Z0-9_]*(?:SERVICE_ROLE|SECRET)[A-Z0-9_]*/
  check(!publicSecret.test(content), `No public service-role/secret env var in ${file}`)

  if (/SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/.test(content)) {
    check(file.startsWith('nextjs/src/pages/api/'), `Privileged Supabase key referenced only by server API routes (${file})`)
  }
}

// Verify the security headers already configured for every Next.js route.
const nextConfigPath = path.join(appRoot, 'next.config.js')
const nextConfig = fs.existsSync(nextConfigPath) ? fs.readFileSync(nextConfigPath, 'utf8') : ''
for (const header of [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Strict-Transport-Security',
  'Content-Security-Policy-Report-Only',
]) {
  check(nextConfig.includes(header), `Security header configured: ${header}`)
}

// Verify that the repository keeps the privileged-table and SECURITY DEFINER
// hardening migrations under version control. This is a source check, not a
// claim that the same migrations have been applied to the live Supabase project.
const privilegedMigrationPath = path.join(repoRoot, 'supabase/migrations/20261129164000_lock_down_privileged_table_access.sql')
const definerMigrationPath = path.join(repoRoot, 'supabase/migrations/20261129170000_harden_security_definer_function_access.sql')
const rateLimitMigrationPath = path.join(repoRoot, 'supabase/migrations/20261128170000_add_atomic_api_rate_limits.sql')

check(fs.existsSync(privilegedMigrationPath), 'Privileged-table hardening migration exists')
check(fs.existsSync(definerMigrationPath), 'SECURITY DEFINER hardening migration exists')
check(fs.existsSync(rateLimitMigrationPath), 'Atomic API rate-limit migration exists')

if (fs.existsSync(privilegedMigrationPath)) {
  const sql = fs.readFileSync(privilegedMigrationPath, 'utf8')
  check(/enable row level security/i.test(sql) || /create policy/i.test(sql), 'Privileged-table migration contains RLS policy controls')
  check(/revoke all on table public\.user_roles from anon, authenticated/i.test(sql), 'user_roles has explicit least-privilege grants')
  check(/revoke all on table public\.reports from anon, authenticated/i.test(sql), 'reports has explicit least-privilege grants')
}

if (fs.existsSync(definerMigrationPath)) {
  const sql = fs.readFileSync(definerMigrationPath, 'utf8')
  check(/revoke execute on function public\.%I\(%s\) from public, anon, authenticated/i.test(sql), 'SECURITY DEFINER functions have default execute grants revoked')
}

if (fs.existsSync(rateLimitMigrationPath)) {
  const sql = fs.readFileSync(rateLimitMigrationPath, 'utf8')
  check(/alter table public\.api_rate_limit_events enable row level security/i.test(sql), 'API rate-limit table has RLS enabled')
  check(/grant execute on function public\.consume_api_rate_limit\(text, integer, integer\) to service_role/i.test(sql), 'Atomic rate-limit RPC is restricted to service_role')
}


const ageAndDefaultsMigrationPath = path.join(repoRoot, 'supabase/migrations/20261205120000_harden_profile_age_and_default_acl.sql')
check(fs.existsSync(ageAndDefaultsMigrationPath), 'Profile-age/default-privileges hardening migration exists')

if (fs.existsSync(ageAndDefaultsMigrationPath)) {
  const sql = fs.readFileSync(ageAndDefaultsMigrationPath, 'utf8')
  check(/create trigger profiles_prevent_self_age_change/i.test(sql), 'Existing profile ages are protected from self-editing')
  check(/alter default privileges for role postgres in schema public/i.test(sql), 'Postgres future-object defaults are hardened')
  check(!/alter default privileges for role supabase_admin in schema public/i.test(sql), 'Migration avoids altering supabase_admin defaults without role membership')
  check(/not exists\s*\(\s*select 1\s*from public\.blocks/i.test(sql), 'Public friend count excludes blocked relationships')
}

for (const result of checks) {
  process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  ${result.message}\n`)
}

process.stdout.write(`\nSecurity source checks: ${checks.filter(item => item.ok).length}/${checks.length} passed.\n`)
if (failures.length) process.exitCode = 1
