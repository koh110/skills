import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { SkillSource } from './agent-skills.ts'

const execFileP = promisify(execFile)

export type VendorLock = {
  source: { repo: string; ref: string; path: string }
  selection: string[]
}

export type VendorBumpSummary = {
  oldRef: string
  newRef: string
  added: string[]
  removed: string[]
  changed: string[]
}

const FULL_SHA = /^[0-9a-f]{40}$/i

function isVendorLock(value: unknown): value is VendorLock {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.source !== 'object' || record.source === null || Array.isArray(record.source)) return false
  if (!Array.isArray(record.selection) || record.selection.length === 0) return false
  if (!record.selection.every((entry: unknown) => typeof entry === 'string')) return false
  const { repo, ref, path } = record.source as Record<string, unknown>
  return typeof repo === 'string' && typeof ref === 'string' && typeof path === 'string'
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export async function readVendorLock(repoRoot: string, name: string): Promise<VendorLock> {
  const lockPath = join(repoRoot, 'vendor', `${name}.lock.json`)
  const parsed: unknown = JSON.parse(await readFile(lockPath, 'utf8'))
  if (!isVendorLock(parsed)) throw new Error(`invalid vendor lock: ${lockPath}`)
  for (const entry of parsed.selection) {
    if (entry.includes('/') || entry.includes('\\') || entry === '.' || entry === '..') {
      throw new Error(`invalid vendor selection entry: ${entry}`)
    }
  }
  return parsed
}

export async function writeVendorLock(repoRoot: string, name: string, lock: VendorLock): Promise<void> {
  await writeFile(join(repoRoot, 'vendor', `${name}.lock.json`), JSON.stringify(lock, null, 2) + '\n')
}

export function vendorCacheRoot(): string {
  return join(homedir(), '.cache', 'dotfiles-skills', 'vendor')
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileP('git', args, { cwd })
    return stdout
  } catch (error: unknown) {
    const detail =
      typeof error === 'object' && error !== null && 'stderr' in error && typeof error.stderr === 'string'
        ? error.stderr.trim()
        : String(error)
    throw new Error(`git ${args.join(' ')} failed: ${detail}`)
  }
}

// lock.source.ref がフル SHA ならそのまま、branch 名なら remote の head SHA へ解決する。
export async function resolveVendorRef(repoRoot: string, lock: VendorLock): Promise<string> {
  if (FULL_SHA.test(lock.source.ref)) return lock.source.ref.toLowerCase()
  const out = await runGit(repoRoot, ['ls-remote', '--symref', lock.source.repo, lock.source.ref])
  const shaLine = out.split('\n').map((line) => line.trim()).find((line) => /^[0-9a-f]{40}\t/.test(line))
  const sha = shaLine?.slice(0, 40)
  if (!sha) throw new Error(`cannot resolve vendor ref ${lock.source.ref} from ${lock.source.repo}`)
  return sha
}

async function resolveDefaultBranchSha(repoRoot: string, repo: string): Promise<string> {
  const out = await runGit(repoRoot, ['ls-remote', '--symref', repo, 'HEAD'])
  const shaLine = out.split('\n').map((line) => line.trim()).find((line) => /^[0-9a-f]{40}\t/.test(line))
  const sha = shaLine?.slice(0, 40)
  if (!sha) throw new Error(`cannot resolve default branch of ${repo}`)
  return sha
}

async function copyTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) {
      await copyTree(source, target)
    } else if (entry.isFile()) {
      await writeFile(target, await readFile(source))
    }
  }
}

async function digestVendorTree(skillsDir: string, selection: string[]): Promise<Record<string, string>> {
  const digests: Record<string, string> = {}
  for (const name of [...selection].sort()) {
    const dir = join(skillsDir, name)
    const hashes: string[] = []
    const walk = async (current: string, rel: string): Promise<void> => {
      const entries = await readdir(current, { withFileTypes: true })
      for (const entry of entries) {
        const absolute = join(current, entry.name)
        const relative = `${rel}/${entry.name}`
        if (entry.isDirectory()) {
          await walk(absolute, relative)
        } else if (entry.isFile()) {
          const hash = createHash('sha256').update(await readFile(absolute)).digest('hex')
          hashes.push(`${relative}\0${hash}\0`)
        }
      }
    }
    try {
      await walk(dir, '')
    } catch (error: unknown) {
      if (isEnoent(error)) continue
      throw error
    }
    hashes.sort()
    digests[name] = createHash('sha256').update(hashes.join('')).digest('hex')
  }
  return digests
}

async function cacheIsCurrent(cacheDir: string, ref: string, selection: string[]): Promise<boolean> {
  try {
    const version = JSON.parse(await readFile(join(cacheDir, 'VERSION.json'), 'utf8')) as Record<string, unknown>
    if (version.ref !== ref) return false
    for (const entry of selection) {
      await stat(join(cacheDir, 'skills', entry, 'SKILL.md'))
    }
    return true
  } catch (error: unknown) {
    if (isEnoent(error)) return false
    throw error
  }
}

// pinned SHA を sparse clone で cache へ materialize する。selection が 1 つでも欠けたら一切書き込まない。
async function materializeVendor(
  name: string,
  lock: VendorLock,
  ref: string,
  cacheRoot: string,
): Promise<string> {
  const cacheDir = join(cacheRoot, name, ref)
  const staging = join(
    cacheRoot,
    '.staging',
    `${name}-${ref.slice(0, 12)}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  )
  try {
    await mkdir(staging, { recursive: true })
    await runGit(staging, ['init', '-q'])
    await runGit(staging, ['remote', 'add', 'origin', lock.source.repo])
    await runGit(staging, ['sparse-checkout', 'init', '--cone'])
    await runGit(staging, ['sparse-checkout', 'set', lock.source.path])
    await runGit(staging, ['fetch', '-q', '--depth', '1', 'origin', ref])
    await runGit(staging, ['checkout', '-q', 'FETCH_HEAD'])

    const upstreamRoot = join(staging, lock.source.path)
    const upstreamSkills = join(upstreamRoot, 'skills')
    const missing: string[] = []
    for (const entry of lock.selection) {
      try {
        await stat(join(upstreamSkills, entry, 'SKILL.md'))
      } catch {
        missing.push(entry)
      }
    }
    if (missing.length > 0) {
      throw new Error(`vendor ${name}: selection missing upstream at ${ref}: ${missing.join(', ')}`)
    }

    const out = join(staging, '.out')
    for (const entry of lock.selection) {
      await copyTree(join(upstreamSkills, entry), join(out, 'skills', entry))
    }
    try {
      await writeFile(join(out, 'LICENSE'), await readFile(join(upstreamRoot, 'LICENSE')))
    } catch (error: unknown) {
      if (!isEnoent(error)) throw error
    }
    await writeFile(
      join(out, 'VERSION.json'),
      JSON.stringify({ vendor: name, ref, fetchedAt: new Date().toISOString() }, null, 2) + '\n',
    )

    await rm(cacheDir, { recursive: true, force: true })
    await mkdir(dirname(cacheDir), { recursive: true })
    await rename(out, cacheDir)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return cacheDir
}

export async function ensureVendorCache(
  repoRoot: string,
  name: string,
  opts: { cacheRoot?: string } = {},
): Promise<string> {
  const lock = await readVendorLock(repoRoot, name)
  const cacheRoot = opts.cacheRoot ?? vendorCacheRoot()
  const ref = await resolveVendorRef(repoRoot, lock)
  const cacheDir = join(cacheRoot, name, ref)
  if (await cacheIsCurrent(cacheDir, ref, lock.selection)) return cacheDir
  return materializeVendor(name, lock, ref, cacheRoot)
}

export async function checkVendor(
  repoRoot: string,
  name: string,
  opts: { cacheRoot?: string } = {},
): Promise<{ ok: boolean; ref: string; cacheDir: string; missing: string[]; extra: string[] }> {
  const lock = await readVendorLock(repoRoot, name)
  const cacheRoot = opts.cacheRoot ?? vendorCacheRoot()
  const ref = await resolveVendorRef(repoRoot, lock)
  const cacheDir = join(cacheRoot, name, ref)

  const missing: string[] = []
  const extra: string[] = []
  let refOk = false
  try {
    const version = JSON.parse(await readFile(join(cacheDir, 'VERSION.json'), 'utf8')) as Record<string, unknown>
    refOk = version.ref === ref
    for (const entry of lock.selection) {
      try {
        await stat(join(cacheDir, 'skills', entry, 'SKILL.md'))
      } catch {
        missing.push(entry)
      }
    }
    const present = new Set(await readdir(join(cacheDir, 'skills')))
    for (const entry of present) {
      if (!lock.selection.includes(entry)) extra.push(entry)
    }
  } catch (error: unknown) {
    if (!isEnoent(error)) throw error
    missing.push(...lock.selection)
  }
  return { ok: refOk && missing.length === 0 && extra.length === 0, ref, cacheDir, missing, extra }
}

// upstream 最新(既定 branch head)または指定 ref へ pin を進める。lock 書き換え前に新旧 digest 差分を返す。
export async function bumpVendor(
  repoRoot: string,
  name: string,
  opts: { ref?: string; cacheRoot?: string } = {},
): Promise<VendorBumpSummary> {
  const lock = await readVendorLock(repoRoot, name)
  const cacheRoot = opts.cacheRoot ?? vendorCacheRoot()
  const oldRef = await resolveVendorRef(repoRoot, lock)
  const targetRef =
    opts.ref !== undefined
      ? FULL_SHA.test(opts.ref)
        ? opts.ref.toLowerCase()
        : await resolveVendorRef(repoRoot, { ...lock, source: { ...lock.source, ref: opts.ref } })
      : await resolveDefaultBranchSha(repoRoot, lock.source.repo)

  const oldDigests = await digestVendorTree(join(cacheRoot, name, oldRef, 'skills'), lock.selection)
  await materializeVendor(name, lock, targetRef, cacheRoot)
  const newDigests = await digestVendorTree(join(cacheRoot, name, targetRef, 'skills'), lock.selection)

  await writeVendorLock(repoRoot, name, { ...lock, source: { ...lock.source, ref: targetRef } })
  return {
    oldRef,
    newRef: targetRef,
    added: Object.keys(newDigests).filter((key) => !(key in oldDigests)),
    removed: Object.keys(oldDigests).filter((key) => !(key in newDigests)),
    changed: Object.keys(newDigests).filter((key) => key in oldDigests && newDigests[key] !== oldDigests[key]),
  }
}

export async function vendorSkillSources(
  repoRoot: string,
  opts: { cacheRoot?: string } = {},
): Promise<SkillSource[]> {
  const vendorDir = join(repoRoot, 'vendor')
  let entries: Dirent[]
  try {
    entries = await readdir(vendorDir, { withFileTypes: true })
  } catch (error: unknown) {
    if (isEnoent(error)) return []
    throw error
  }

  const sources: SkillSource[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.lock.json')) continue
    const name = entry.name.slice(0, -'.lock.json'.length)
    const cacheDir = await ensureVendorCache(repoRoot, name, opts)
    const lock = await readVendorLock(repoRoot, name)
    sources.push({
      dir: join(cacheDir, 'skills'),
      prefix: `${name}-`,
      select: lock.selection,
    })
  }
  return sources.sort((a, b) => {
    return (a.prefix ?? '').localeCompare(b.prefix ?? '')
  })
}
