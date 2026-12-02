# vendor/pstack — 上流 pin 付き vendor skill

`cursor/plugins` repository の [pstack](https://github.com/cursor/plugins/tree/main/pstack)
(Lauren Tan 作、MIT License) の skill を **無改変のまま** pinned commit から写した領域です。
本ファイルと lock を除く `skills/`・`LICENSE`・`VERSION.json` は `scripts/sync-vendor.ts`
が生成するため、**手編集しません**。

## provenance

- upstream repo: `https://github.com/cursor/plugins`(`vendor/pstack.lock.json` の `ref` に commit pin)
- license: `LICENSE`(upstream の写し。MIT)
- 同期: `node scripts/sync-vendor.ts pstack [--from <clone-dir> | --bump <ref>]`
- 検証: `node scripts/sync-vendor.ts pstack --check`(vendor tree が lock の selection と upstream ref に揃っているか)

## selection 方針

- 採用するのは engineering 用途の self-contained skill だけ。著者個人用途(`ketchup*`、
  `make-bot-ui`、`arena` など)、Cursor 専用(`setup-pstack`、`poteto-help`)、
  `principle-*` 群(当 repo 側の review/verification 系 skill と重複するため初期は不採用)は選外。
- `poteto-mode` は playbooks(`skills/poteto-mode/playbooks/` の 22 本)を skill 内蔵ディレクトリとして
  含むため、playbooks もこの写しに含まれる。ただし poteto-mode が参照する `principle-*` skill と
  Cursor/Claude 専用 subagent definition(`agents/poteto-agent.md`)は意図的に未導入で、
  その参照は runtime 側で自然に劣化して動作する。
- deploy 時は `pstack-` prefix を付けて `~/.agents/skills` へ flat に展開される。
  例: `skills/poteto-mode` → `~/.agents/skills/pstack-poteto-mode`。
