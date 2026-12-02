import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkVendor, syncVendor } from '../scripts/sync-vendor.ts'

const REF = 'eb55343ae3a4756eb49fee9367d1e870992414b4'

async function fixture(selection: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'vendor-sync-'))
  // upstream cloneの形: <clone>/<path>/skills/<name>/SKILL.md + LICENSE
  const skillsDir = join(root, 'upstream', 'pstack', 'skills')
  for (const name of ['alpha', 'beta']) {
    await mkdir(join(skillsDir, name, 'references'), { recursive: true })
    await writeFile(join(skillsDir, name, 'SKILL.md'), `# ${name} v1\n`)
    await writeFile(join(skillsDir, name, 'references', 'note.md'), `note for ${name}\n`)
  }
  await mkdir(join(skillsDir, 'gamma'), { recursive: true })
  await writeFile(join(skillsDir, 'gamma', 'SKILL.md'), '# gamma (not selected)\n')
  await writeFile(join(root, 'upstream', 'pstack', 'LICENSE'), 'MIT license text\n')

  const repoRoot = join(root, 'repo')
  await mkdir(join(repoRoot, 'vendor'), { recursive: true })
  await writeFile(
    join(repoRoot, 'vendor', 'pstack.lock.json'),
    JSON.stringify(
      { source: { repo: 'https://example.invalid/plugins', ref: REF, path: 'pstack' }, selection },
      null,
      2,
    ),
  )
  return { root, repoRoot, upstream: join(root, 'upstream') }
}

test('sync copies only the selection byte-identically and records provenance', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const result = await syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream })
  assert.deepEqual(result.selection, ['alpha', 'beta'])
  assert.equal(result.ref, REF)

  const skillsDir = join(f.repoRoot, 'vendor', 'pstack', 'skills')
  assert.equal(await readFile(join(skillsDir, 'alpha', 'SKILL.md'), 'utf8'), '# alpha v1\n')
  assert.equal(await readFile(join(skillsDir, 'alpha', 'references', 'note.md'), 'utf8'), 'note for alpha\n')
  assert.equal(await readFile(join(skillsDir, 'beta', 'SKILL.md'), 'utf8'), '# beta v1\n')
  await assert.rejects(() => readFile(join(skillsDir, 'gamma', 'SKILL.md')), /ENOENT/)
  assert.equal(await readFile(join(f.repoRoot, 'vendor', 'pstack', 'LICENSE'), 'utf8'), 'MIT license text\n')
  const version = JSON.parse(await readFile(join(f.repoRoot, 'vendor', 'pstack', 'VERSION.json'), 'utf8'))
  assert.equal(version.ref, REF)

  const check = await checkVendor({ repoRoot: f.repoRoot, name: 'pstack' })
  assert.equal(check.ok, true)
})

test('sync fails closed when a selected skill is missing upstream', async (t) => {
  const f = await fixture(['alpha', 'missing-skill'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await assert.rejects(
    () => {
      return syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream })
    },
    /missing-skill/,
  )
  await assert.rejects(() => readFile(join(f.repoRoot, 'vendor', 'pstack', 'VERSION.json')), /ENOENT/)
})

test('sync replaces a deselected skill and bump rewrites the pinned ref', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream })
  await writeFile(
    join(f.repoRoot, 'vendor', 'pstack.lock.json'),
    JSON.stringify(
      { source: { repo: 'https://example.invalid/plugins', ref: REF, path: 'pstack' }, selection: ['alpha'] },
      null,
      2,
    ),
  )
  await syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream })
  await assert.rejects(() => readFile(join(f.repoRoot, 'vendor', 'pstack', 'skills', 'beta', 'SKILL.md')), /ENOENT/)

  const bumped = 'cafe1234cafe1234cafe1234cafe1234cafe1234'
  await syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream, bump: bumped })
  const lock = JSON.parse(await readFile(join(f.repoRoot, 'vendor', 'pstack.lock.json'), 'utf8'))
  assert.equal(lock.source.ref, bumped)
  const version = JSON.parse(await readFile(join(f.repoRoot, 'vendor', 'pstack', 'VERSION.json'), 'utf8'))
  assert.equal(version.ref, bumped)
})

test('check reports locally edited or removed vendor skills', async (t) => {
  const f = await fixture(['alpha', 'beta'])
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await syncVendor({ repoRoot: f.repoRoot, name: 'pstack', from: f.upstream })
  await rm(join(f.repoRoot, 'vendor', 'pstack', 'skills', 'alpha', 'SKILL.md'))

  const check = await checkVendor({ repoRoot: f.repoRoot, name: 'pstack' })
  assert.equal(check.ok, false)
  assert.deepEqual(check.missing, ['alpha'])
})
