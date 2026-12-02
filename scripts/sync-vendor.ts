#!/usr/bin/env node

import { fileURLToPath, pathToFileURL } from 'node:url'
import { bumpVendor, checkVendor, ensureVendorCache } from '../lib/vendor.ts'

const usage = `Usage:
  node scripts/sync-vendor.ts fetch <vendor>        # lock の pinned ref を cache へ取得(~/.cache/dotfiles-skills/vendor)
  node scripts/sync-vendor.ts check <vendor>        # cache を lock と無書き込みで検証
  node scripts/sync-vendor.ts bump <vendor> [ref]   # upstream 既定 branch head(または指定 ref)へ pin を進め差分要約を表示
  node scripts/sync-vendor.ts --help

vendor tree は git に commit しない。deploy が lock を読み cache に fetch してインストールする。
`

async function main() {
  const [command, vendor, ref] = process.argv.slice(2)
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))

  if (command === undefined) {
    process.stderr.write(usage)
    process.exitCode = 1
    return
  }
  if (command === '--help' || command === '-h') {
    process.stdout.write(usage)
    return
  }
  if (vendor === undefined) {
    process.stderr.write(usage)
    process.exitCode = 1
    return
  }

  if (command === 'fetch') {
    const cacheDir = await ensureVendorCache(repoRoot, vendor)
    process.stdout.write(`vendor ${vendor}: cached at ${cacheDir}\n`)
    return
  }
  if (command === 'check') {
    const result = await checkVendor(repoRoot, vendor)
    if (result.ok) {
      process.stdout.write(`vendor ${vendor}: ok (${result.cacheDir})\n`)
      return
    }
    process.stderr.write(
      `vendor ${vendor}: mismatch ref=${result.ref} missing=[${result.missing.join(', ')}] extra=[${result.extra.join(', ')}]\n`,
    )
    process.exitCode = 1
    return
  }
  if (command === 'bump') {
    const summary = await bumpVendor(repoRoot, vendor, ref !== undefined ? { ref } : {})
    process.stdout.write(
      `vendor ${vendor}: ${summary.oldRef.slice(0, 12)} -> ${summary.newRef.slice(0, 12)}\n` +
        `  added: ${summary.added.length > 0 ? summary.added.join(', ') : '-'}\n` +
        `  removed: ${summary.removed.length > 0 ? summary.removed.join(', ') : '-'}\n` +
        `  changed: ${summary.changed.length > 0 ? summary.changed.join(', ') : '-'}\n`,
    )
    return
  }

  process.stderr.write(usage)
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
