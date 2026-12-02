#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { readVendorLock, type VendorLock } from '../lib/agent-skills.ts'

const usage = `Usage:
  node scripts/sync-vendor.ts <vendor> [options]

Options:
  --from <dir>  既存のupstream clone directoryから抽出(fetchしない)
  --bump <ref>  vendor/<vendor>.lock.json のpinを新しいrefへ更新してから同期
  --check       fetchも書き込みもせず、vendor treeをlockと突き合わせて検証
  --help        この表示
`

async function exists(path: string) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function treeSignatures(root: string) {
  const out: Record<string, string> = {}
  async function walk(path: string, rel: string) {
    const info = await stat(path)
    if (info.isDirectory()) {
      const entries = await readdir(path, { withFileTypes: true })
      entries.sort((a, b) => {
        return a.name.localeCompare(b.name)
      })
      for (const entry of entries) await walk(join(path, entry.name), join(rel, entry.name))
    } else {
      out[rel] = createHash('sha256').update(await readFile(path)).digest('hex')
    }
  }
  await walk(root, '.')
  return out
}

function sameSignatures(left: Record<string, string>, right: Record<string, string>) {
  const leftEntries = Object.entries(left)
  const rightEntries = Object.entries(right)
  if (leftEntries.length !== rightEntries.length) return false
  return leftEntries.every(([path, value]) => {
    return right[path] === value
  })
}

async function fetchUpstream(lock: VendorLock) {
  const dir = await mkdtemp(join(tmpdir(), 'vendor-sync-'))
  const git = (args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  git(['init', '-q'])
  git(['remote', 'add', 'origin', lock.source.repo])
  git(['sparse-checkout', 'init', '--cone'])
  git(['sparse-checkout', 'set', lock.source.path])
  git(['fetch', '--depth', '1', 'origin', lock.source.ref])
  git(['checkout', '-q', 'FETCH_HEAD'])
  return dir
}

export async function syncVendor({
  repoRoot,
  name,
  from,
  bump,
}: {
  repoRoot: string
  name: string
  from?: string
  bump?: string
}) {
  const lockPath = join(repoRoot, 'vendor', `${name}.lock.json`)
  let lock = await readVendorLock(repoRoot, name)
  if (bump && bump !== lock.source.ref) {
    lock = { ...lock, source: { ...lock.source, ref: bump } }
    await writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n')
  }

  const upstreamDir = from ?? (await fetchUpstream(lock))
  const cleanup = from ? null : () => rm(upstreamDir, { recursive: true, force: true })

  try {
    const skillsSrc = join(upstreamDir, lock.source.path, 'skills')
    if (!(await exists(skillsSrc))) {
      throw new Error(`upstream skills dir missing: ${skillsSrc}`)
    }

    // selectionがupstreamに揃っているかを先に全部検査する。1つでも欠けていれば
    // vendor treeへ一切書き込まない(fail closed)。
    const missing: string[] = []
    for (const skillName of lock.selection) {
      if (!(await exists(join(skillsSrc, skillName, 'SKILL.md')))) missing.push(skillName)
    }
    if (missing.length > 0) {
      throw new Error(`vendor selection missing upstream: ${missing.join(', ')}`)
    }

    const vendorDir = join(repoRoot, 'vendor', name)
    const skillsDst = join(vendorDir, 'skills')
    const stage = join(vendorDir, `.next-skills-${process.pid}`)
    await mkdir(vendorDir, { recursive: true })
    await rm(stage, { recursive: true, force: true })
    await mkdir(stage, { recursive: true })

    for (const skillName of lock.selection) {
      const src = join(skillsSrc, skillName)
      const dst = join(stage, skillName)
      await cp(src, dst, { recursive: true })
      // 無改変保証: copy後のtreeがupstream treeと byte-identicalであることを検証する。
      if (!sameSignatures(await treeSignatures(src), await treeSignatures(dst))) {
        await rm(stage, { recursive: true, force: true })
        throw new Error(`vendor copy mismatch for ${skillName}; vendor tree left unchanged`)
      }
    }

    await rm(skillsDst, { recursive: true, force: true })
    await rename(stage, skillsDst)

    const licenseSrc = join(upstreamDir, lock.source.path, 'LICENSE')
    if (await exists(licenseSrc)) {
      const license = await readFile(licenseSrc)
      await writeFile(join(vendorDir, 'LICENSE'), license)
      const written = createHash('sha256').update(await readFile(join(vendorDir, 'LICENSE'))).digest('hex')
      const expected = createHash('sha256').update(license).digest('hex')
      if (written !== expected) throw new Error('vendor LICENSE copy mismatch')
    }

    await writeFile(
      join(vendorDir, 'VERSION.json'),
      JSON.stringify(
        { sourceRepo: lock.source.repo, sourcePath: lock.source.path, ref: lock.source.ref },
        null,
        2,
      ) + '\n',
    )

    return { selection: lock.selection, ref: lock.source.ref }
  } finally {
    if (cleanup) await cleanup()
  }
}

export async function checkVendor({ repoRoot, name }: { repoRoot: string; name: string }) {
  const lock = await readVendorLock(repoRoot, name)
  const vendorDir = join(repoRoot, 'vendor', name)
  const missing: string[] = []

  for (const skillName of lock.selection) {
    if (!(await exists(join(vendorDir, 'skills', skillName, 'SKILL.md')))) missing.push(skillName)
  }
  if (!(await exists(join(vendorDir, 'LICENSE')))) missing.push('LICENSE')

  let refMatches = false
  const versionPath = join(vendorDir, 'VERSION.json')
  if (await exists(versionPath)) {
    try {
      const version: unknown = JSON.parse(await readFile(versionPath, 'utf8'))
      refMatches =
        typeof version === 'object' &&
        version !== null &&
        'ref' in version &&
        (version as { ref: unknown }).ref === lock.source.ref
    } catch {
      refMatches = false
    }
  }

  return { ok: missing.length === 0 && refMatches, missing, refMatches }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        from: { type: 'string' },
        bump: { type: 'string' },
        check: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (error) {
    console.error(errorMessage(error))
    console.error(usage)
    process.exitCode = 2
    return
  }

  const { values } = parsed
  const [name] = parsed.positionals
  if (values.help || !name) {
    process.stdout.write(usage)
    if (!name && !values.help) process.exitCode = 2
    return
  }

  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

  try {
    if (values.check) {
      const result = await checkVendor({ repoRoot, name })
      if (!result.ok) {
        console.error(
          `vendor ${name}: check failed (missing: ${result.missing.join(', ') || 'none'}; version ${result.refMatches ? 'ok' : 'mismatch'})`,
        )
        process.exitCode = 1
        return
      }
      console.log(`vendor ${name}: ok (${result.missing.length === 0 ? 'all selection present' : ''})`)
      return
    }

    const result = await syncVendor({ repoRoot, name, from: values.from, bump: values.bump })
    console.log(`vendor ${name}: synced ${result.selection.length} skills at ${result.ref}`)
  } catch (error) {
    console.error(errorMessage(error))
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
