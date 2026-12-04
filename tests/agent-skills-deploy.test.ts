import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  isSkillDeployConflictError,
  deployAgentSkills,
  deploySkillsSnapshot,
  reconcileRuntimeSkills,
} from '../lib/agent-skills.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'skills-agent-deploy-'))
  const sourceDir = join(root, 'source')
  const targetDir = join(root, '.agents', 'skills')
  const manifestPath = join(root, '.agents', '.dotfiles-skills-manifest.json')
  await mkdir(join(sourceDir, 'example'), { recursive: true })
  await writeFile(join(sourceDir, 'README.md'), '# skills\n')
  await writeFile(join(sourceDir, 'example', 'SKILL.md'), '# v1\n')
  const sources = [{ dir: sourceDir }]
  return { root, sourceDir, sources, targetDir, manifestPath }
}

test('snapshot deploy preserves unrelated skills and accepts source updates', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await mkdir(join(f.targetDir, 'third-party'), { recursive: true })
  await writeFile(join(f.targetDir, 'third-party', 'SKILL.md'), '# keep\n')

  await deploySkillsSnapshot(f)
  assert.equal(await readFile(join(f.targetDir, 'example', 'SKILL.md'), 'utf8'), '# v1\n')
  assert.equal(await readFile(join(f.targetDir, 'third-party', 'SKILL.md'), 'utf8'), '# keep\n')
  await assert.rejects(() => {
    return lstat(join(f.targetDir, 'README.md'))
  }, /ENOENT/)

  await writeFile(join(f.sourceDir, 'example', 'SKILL.md'), '# v2\n')
  await deploySkillsSnapshot(f)
  assert.equal(await readFile(join(f.targetDir, 'example', 'SKILL.md'), 'utf8'), '# v2\n')
  assert.equal(await readFile(join(f.targetDir, 'third-party', 'SKILL.md'), 'utf8'), '# keep\n')
})

test('snapshot deploy fails closed on installed edits unless forced', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await deploySkillsSnapshot(f)
  await writeFile(join(f.targetDir, 'example', 'SKILL.md'), '# local edit\n')
  await writeFile(join(f.sourceDir, 'example', 'SKILL.md'), '# v2\n')

  await assert.rejects(
    () => {
      return deploySkillsSnapshot(f)
    },
    (error) => {
      return isSkillDeployConflictError(error)
    },
  )
  assert.equal(await readFile(join(f.targetDir, 'example', 'SKILL.md'), 'utf8'), '# local edit\n')

  await deploySkillsSnapshot({ ...f, force: true })
  assert.equal(await readFile(join(f.targetDir, 'example', 'SKILL.md'), 'utf8'), '# v2\n')
})

test('runtime cleanup removes managed legacy copy and preserves unrelated skill', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })
  await deploySkillsSnapshot(f)

  const runtimeSkillsDir = join(f.root, '.codex', 'skills')
  await mkdir(join(runtimeSkillsDir, 'example'), { recursive: true })
  await mkdir(join(runtimeSkillsDir, 'other'), { recursive: true })
  await writeFile(join(runtimeSkillsDir, 'example', 'SKILL.md'), '# stale legacy\n')
  await writeFile(join(runtimeSkillsDir, 'other', 'SKILL.md'), '# keep\n')

  await reconcileRuntimeSkills({
    canonicalDir: f.targetDir,
    runtimeSkillsDir,
    mode: 'remove',
    replaceRealEntries: true,
  })

  await assert.rejects(() => {
    return lstat(join(runtimeSkillsDir, 'example'))
  }, /ENOENT/)
  assert.equal(await readFile(join(runtimeSkillsDir, 'other', 'SKILL.md'), 'utf8'), '# keep\n')
})

test('Claude migration replaces managed copy with symlink to canonical snapshot', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })
  await deploySkillsSnapshot(f)

  const runtimeSkillsDir = join(f.root, '.claude', 'skills')
  await mkdir(join(runtimeSkillsDir, 'example'), { recursive: true })
  await writeFile(join(runtimeSkillsDir, 'example', 'SKILL.md'), '# v1\n')

  await reconcileRuntimeSkills({
    canonicalDir: f.targetDir,
    runtimeSkillsDir,
    mode: 'symlink',
  })

  const stat = await lstat(join(runtimeSkillsDir, 'example'))
  assert.equal(stat.isSymbolicLink(), true)
  assert.equal(
    await realpath(join(runtimeSkillsDir, 'example')),
    await realpath(join(f.targetDir, 'example')),
  )
})

test('remove mode does not create an empty legacy runtime directory', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })
  await deploySkillsSnapshot(f)

  const runtimeSkillsDir = join(f.root, '.copilot', 'skills')
  await reconcileRuntimeSkills({
    canonicalDir: f.targetDir,
    runtimeSkillsDir,
    mode: 'remove',
    replaceRealEntries: true,
  })

  await assert.rejects(() => {
    return lstat(runtimeSkillsDir)
  }, /ENOENT/)
})

test('high-level deploy is idempotent for Claude compatibility symlinks', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const first = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude', 'codex', 'copilot'],
  })
  assert.equal(first, true)

  const claudeSkill = join(f.root, '.claude', 'skills', 'example')
  assert.equal((await lstat(claudeSkill)).isSymbolicLink(), true)
  assert.equal(
    await realpath(claudeSkill),
    await realpath(join(f.root, '.agents', 'skills', 'example')),
  )

  const second = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude', 'codex', 'copilot'],
    check: true,
  })
  assert.equal(second, true)
})

test('Claude drift check ignores top-level entries owned by other tools', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const syncedDir = join(f.root, '.claude', 'skills', 'synced', 'bucket', 'docx')
  await mkdir(syncedDir, { recursive: true })
  await writeFile(join(syncedDir, 'SKILL.md'), '# synced by Claude\n')

  const deployed = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
  })
  assert.equal(deployed, true)

  const result = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
    check: true,
  })
  assert.equal(result, true)
  assert.equal(await readFile(join(syncedDir, 'SKILL.md'), 'utf8'), '# synced by Claude\n')
})

test('Claude drift check still detects unmanaged files inside managed skill dirs', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const legacySkill = join(f.root, '.claude', 'skills', 'example')
  await mkdir(legacySkill, { recursive: true })
  await writeFile(join(legacySkill, 'SKILL.md'), '# v1\n')
  await writeFile(join(legacySkill, 'local-note.md'), '# local\n')

  const result = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
    check: true,
  })
  assert.equal(result, false)
})

test('Claude drift check still inspects skills recorded only in the legacy manifest', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const removedSkill = join(f.root, '.claude', 'skills', 'removed')
  await mkdir(removedSkill, { recursive: true })
  await writeFile(join(removedSkill, 'SKILL.md'), '# edited after deploy\n')
  await writeFile(
    join(f.root, '.claude', '.deploy-manifest.json'),
    JSON.stringify({ 'skills/removed/SKILL.md': 'stale-hash' }),
  )

  const result = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
    check: true,
  })
  assert.equal(result, false)
})

test('Claude drift check inspects legacy dirs that shadow canonical-only skills', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  // A skill installed in ~/.agents/skills by another tool is also linked into
  // ~/.claude/skills, so a real legacy directory with that name would be replaced.
  await mkdir(join(f.targetDir, 'third-party'), { recursive: true })
  await writeFile(join(f.targetDir, 'third-party', 'SKILL.md'), '# canonical\n')
  const legacySkill = join(f.root, '.claude', 'skills', 'third-party')
  await mkdir(legacySkill, { recursive: true })
  await writeFile(join(legacySkill, 'SKILL.md'), '# local only\n')

  const result = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
  })
  assert.equal(result, false)
  assert.equal(await readFile(join(legacySkill, 'SKILL.md'), 'utf8'), '# local only\n')
})

test('Claude deploy leaves other-tool managed skill dirs untouched', async (t) => {
  const f = await fixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const marker = JSON.stringify({ version: 1, files: { 'SKILL.md': 'managed-hash' } })

  // 他toolがcanonical・legacyの両方に管理copyを置いている状態。
  const canonicalManaged = join(f.targetDir, 'paseo')
  await mkdir(canonicalManaged, { recursive: true })
  await writeFile(join(canonicalManaged, 'SKILL.md'), '# managed canonical\n')
  await writeFile(join(canonicalManaged, '.paseo-managed-files.json'), marker)

  const legacyManaged = join(f.root, '.claude', 'skills', 'paseo')
  await mkdir(legacyManaged, { recursive: true })
  await writeFile(join(legacyManaged, 'SKILL.md'), '# managed legacy copy\n')
  await writeFile(join(legacyManaged, '.paseo-managed-files.json'), marker)

  const deployed = await deployAgentSkills({
    sourceDir: f.sourceDir,
    homeDir: f.root,
    runtimes: ['claude'],
  })
  assert.equal(deployed, true)

  const stat = await lstat(legacyManaged)
  assert.equal(stat.isDirectory() && !stat.isSymbolicLink(), true)
  assert.equal(await readFile(join(legacyManaged, 'SKILL.md'), 'utf8'), '# managed legacy copy\n')
  assert.equal(await readFile(join(legacyManaged, '.paseo-managed-files.json'), 'utf8'), marker)
  assert.equal(await readFile(join(canonicalManaged, 'SKILL.md'), 'utf8'), '# managed canonical\n')

  // repository管理skillのlink化は従来どおり。
  assert.equal((await lstat(join(f.root, '.claude', 'skills', 'example'))).isSymbolicLink(), true)
})

async function vendorFixture() {
  const root = await mkdtemp(join(tmpdir(), 'skills-vendor-deploy-'))
  const sourceDir = join(root, 'skills')
  const vendorDir = join(root, 'vendor', 'pstack', 'skills')
  const targetDir = join(root, '.agents', 'skills')
  const manifestPath = join(root, '.agents', '.dotfiles-skills-manifest.json')
  await mkdir(join(sourceDir, 'own'), { recursive: true })
  await writeFile(join(sourceDir, 'own', 'SKILL.md'), '# own\n')
  for (const name of ['alpha', 'beta', 'own']) {
    await mkdir(join(vendorDir, name, 'references'), { recursive: true })
    await writeFile(join(vendorDir, name, 'SKILL.md'), `# ${name}\n`)
    await writeFile(join(vendorDir, name, 'references', 'note.md'), `note ${name}\n`)
  }
  return { root, sourceDir, vendorDir, targetDir, manifestPath }
}

test('vendor source deploys selected skills with prefix and drops deselected entries', async (t) => {
  const f = await vendorFixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  const base = {
    sources: [
      { dir: f.sourceDir },
      { dir: f.vendorDir, prefix: 'pstack-', select: ['alpha', 'beta'] },
    ],
    targetDir: f.targetDir,
    manifestPath: f.manifestPath,
  }
  await deploySkillsSnapshot(base)
  assert.equal(await readFile(join(f.targetDir, 'own', 'SKILL.md'), 'utf8'), '# own\n')
  assert.equal(await readFile(join(f.targetDir, 'pstack-alpha', 'SKILL.md'), 'utf8'), '# alpha\n')
  assert.equal(await readFile(join(f.targetDir, 'pstack-alpha', 'references', 'note.md'), 'utf8'), 'note alpha\n')

  const manifest = JSON.parse(await readFile(f.manifestPath, 'utf8'))
  assert.deepEqual(manifest.entries, ['own', 'pstack-alpha', 'pstack-beta'])

  const trimmed = {
    sources: [
      { dir: f.sourceDir },
      { dir: f.vendorDir, prefix: 'pstack-', select: ['alpha'] },
    ],
    targetDir: f.targetDir,
    manifestPath: f.manifestPath,
  }
  await deploySkillsSnapshot(trimmed)
  await assert.rejects(() => {
    return lstat(join(f.targetDir, 'pstack-beta'))
  }, /ENOENT/)
})

test('missing vendor selection and duplicate deployed names fail closed', async (t) => {
  const f = await vendorFixture()
  t.after(() => {
    return rm(f.root, { recursive: true, force: true })
  })

  await assert.rejects(
    () => {
      return deploySkillsSnapshot({
        sources: [
          { dir: f.sourceDir },
          { dir: f.vendorDir, prefix: 'pstack-', select: ['alpha', 'not-there'] },
        ],
        targetDir: f.targetDir,
        manifestPath: f.manifestPath,
      })
    },
    /not-there/,
  )

  await assert.rejects(
    () => {
      return deploySkillsSnapshot({
        sources: [
          { dir: f.sourceDir },
          { dir: f.vendorDir, select: ['own'] },
        ],
        targetDir: f.targetDir,
        manifestPath: f.manifestPath,
      })
    },
    /duplicate deployed skill name/,
  )
})
