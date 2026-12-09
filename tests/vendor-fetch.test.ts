import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { bumpVendor, checkVendor, ensureVendorCache, vendorSkillSources } from '../lib/vendor.ts'

const execFileP = promisify(execFile)

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execFileP('git', ['-c', 'user.email=test@example.invalid', '-c', 'user.name=test', ...args], { cwd })
  return stdout.trim()
}

// ローカル git repo を upstream fixture として lock/cache 一式を作る。
async function fixture(selection: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'vendor-fetch-'))
  const upstream = join(root, 'upstream')
  const skillsDir = join(upstream, 'pstack', 'skills')
  for (const name of ['alpha', 'beta']) {
    await mkdir(join(skillsDir, name, 'references'), { recursive: true })
    await writeFile(join(skillsDir, name, 'SKILL.md'), `# ${name} v1\n`)
    await writeFile(join(skillsDir, name, 'references', 'note.md'), `note for ${name}\n`)
  }
  await mkdir(join(skillsDir, 'gamma'), { recursive: true })
  await writeFile(join(skillsDir, 'gamma', 'SKILL.md'), '# gamma (not selected)\n')
  await writeFile(join(upstream, 'pstack', 'LICENSE'), 'MIT license text\n')
  await git(upstream, 'init', '-q', '-b', 'main')
  await git(upstream, 'add', '.')
  await git(upstream, 'commit', '-q', '-m', 'v1')
  const sha = await git(upstream, 'rev-parse', 'HEAD')

  const repoRoot = join(root, 'repo')
  await mkdir(join(repoRoot, 'vendor'), { recursive: true })
  await writeFile(
    join(repoRoot, 'vendor', 'pstack.lock.json'),
    JSON.stringify({ source: { repo: upstream, ref: sha, path: 'pstack' }, selection }, null, 2),
  )
  return { root, repoRoot, upstream, cacheRoot: join(root, 'cache') }
}

test('ensureVendorCache fetches pinned ref into cache and is idempotent', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const cacheDir = await ensureVendorCache(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
  assert.equal(await readFile(join(cacheDir, 'skills', 'alpha', 'SKILL.md'), 'utf8'), '# alpha v1\n')
  assert.equal(await readFile(join(cacheDir, 'skills', 'beta', 'references', 'note.md'), 'utf8'), 'note for beta\n')
  assert.equal(await readFile(join(cacheDir, 'LICENSE'), 'utf8'), 'MIT license text\n')
  await assert.rejects(() => readFile(join(cacheDir, 'skills', 'gamma', 'SKILL.md')), /ENOENT/)
  const version = JSON.parse(await readFile(join(cacheDir, 'VERSION.json'), 'utf8'))
  const sha = await git(f.upstream, 'rev-parse', 'HEAD')
  assert.equal(version.ref, sha)

  const again = await ensureVendorCache(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
  assert.equal(again, cacheDir)
  const versionAgain = JSON.parse(await readFile(join(again, 'VERSION.json'), 'utf8'))
  assert.equal(versionAgain.fetchedAt, version.fetchedAt) // 再 fetch されていない
})

test('ensureVendorCache fails closed when a selected skill is missing upstream', async (t) => {
  const f = await fixture(['alpha', 'missing-skill'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await assert.rejects(
    () => {
      return ensureVendorCache(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
    },
    /missing-skill/,
  )
  await assert.rejects(() => readFile(join(f.cacheRoot, 'pstack')), /ENOENT/)
})

test('check reports locally edited or removed cache entries', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const cacheDir = await ensureVendorCache(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
  const { rm: removeFile } = await import('node:fs/promises')
  await removeFile(join(cacheDir, 'skills', 'alpha', 'SKILL.md'))

  const check = await checkVendor(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
  assert.equal(check.ok, false)
  assert.deepEqual(check.missing, ['alpha'])
})

test('bump moves the pinned ref to upstream head with a digest diff summary', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await ensureVendorCache(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })

  await writeFile(join(f.upstream, 'pstack', 'skills', 'beta', 'SKILL.md'), '# beta v2\n')
  await git(f.upstream, 'commit', '-q', '-am', 'v2')
  const newSha = await git(f.upstream, 'rev-parse', 'HEAD')

  const summary = await bumpVendor(f.repoRoot, 'pstack', { cacheRoot: f.cacheRoot })
  assert.equal(summary.newRef, newSha)
  assert.deepEqual(summary.changed, ['beta'])
  assert.deepEqual(summary.added, [])
  assert.deepEqual(summary.removed, [])

  const lock = JSON.parse(await readFile(join(f.repoRoot, 'vendor', 'pstack.lock.json'), 'utf8'))
  assert.equal(lock.source.ref, newSha)
  assert.equal(await readFile(join(f.cacheRoot, 'pstack', newSha, 'skills', 'beta', 'SKILL.md'), 'utf8'), '# beta v2\n')
})

test('vendorSkillSources yields prefixed sources from the cache', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const sources = await vendorSkillSources(f.repoRoot, { cacheRoot: f.cacheRoot })
  assert.equal(sources.length, 1)
  assert.equal(sources[0]?.prefix, 'pstack-')
  assert.deepEqual(sources[0]?.select, ['alpha', 'beta'])
  assert.match(String(sources[0]?.dir), new RegExp(`^${f.cacheRoot}/pstack/[0-9a-f]{40}/skills$`))
  assert.equal(await readFile(join(String(sources[0]?.dir), 'alpha', 'SKILL.md'), 'utf8'), '# alpha v1\n')
})
