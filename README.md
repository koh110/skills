# koh110/skills

複数の agent runtime で共有する、公開可能な Skill package の source of truth です。Skill 本体・補助資料・補助スクリプトは `skills/<name>/` にまとめ、各 runtime へはこの repository から配布します。

## 配置ルール

- 公開可能な汎用 Skill はこの repository の `skills/` に置く。
- 非公開の cross-agent Skill は非公開の skill repository に置く。
- Hermes runtime 固有の運用は `~/.hermes/skills/` に置く。
- installed copy や mirror を直接編集せず、owner repository を変更する。

## 配布

`deploy.ts` は Node.js の native type stripping で実行し、package の snapshot を `~/.agents/skills` に実ファイルとして配置します。Node.js 22.18.0 以降が必要です。第三者 Skill は保持し、managed snapshot に手編集との競合がある場合は fail closed になります。Claude Code には互換 symlink を設定し、Codex / Copilot の旧runtime別 copy は整理します。

```bash
node deploy.ts --all
node deploy.ts --codex
node deploy.ts --copilot
node deploy.ts --claude
node deploy.ts --claude --check
```

`--force` は確認済みの競合を上書きするときだけ指定してください。`--check` は Claude Code の既存展開との drift check 用です。従来の展開状態を引き継ぐため、manifest のファイル名 `~/.agents/.dotfiles-skills-manifest.json` は互換性維持の目的で残しています。

## Vendor Skill（deploy 時に upstream から fetch）

外部 repository の Skill を無改変のまま導入する場合、**生成物 tree は git に commit しない**。
commit されるのは pin と selection を書いた lock だけで、deploy(または `scripts/sync-vendor.ts fetch`)が
pinned commit を sparse clone で cache に取得し、そこから `~/.agents/skills` へ展開する。

```text
vendor/
  pstack.lock.json    # upstream pin（repo・ref・path）と selection list（これだけ git 管理）
~/.cache/dotfiles-skills/vendor/pstack/<sha>/
  skills/<name>/      # deploy 時に fetch される pinned tree（git 外・sha256 cache）
  LICENSE             # upstream license の写し
  VERSION.json        # 取得された ref
```

- `deploy.ts` は `vendor/*.lock.json` を読み、cache が無ければ fetch してから selection だけを
  `<vendor>-` prefix 付きで `~/.agents/skills` へ flat に展開する（例: `pstack-poteto-mode`）。
  selection が 1 つでも upstream に欠けたら fail closed で deploy を中止する。
- ref はフル SHA pin が既定（再現性優先）。追従は `bump` で行い、新旧 skill の digest 差分要約
  （added/removed/changed）を表示してから lock の pin を更新する。branch 名を ref に書くこともでき、
  その場合は deploy 時に head SHA へ解決される。

```bash
node scripts/sync-vendor.ts fetch pstack        # pinned ref を cache へ取得
node scripts/sync-vendor.ts check pstack        # cache を lock と検証（書き込みなし）
node scripts/sync-vendor.ts bump pstack [ref]   # upstream 最新(既定 branch head)または指定 ref へ pin 更新
```

## 検証

```bash
npm test
```

## Repository layout

```text
skills/
  <skill-name>/
    SKILL.md
    policies/       # 任意
    profiles/       # 任意
    adapters/       # 任意
    references/     # 任意
    scripts/        # 任意（portable CLI・補助script・wrapper）
lib/                # 配布実装
```

Skill の形式には [Agent Skills](https://agentskills.io/) の `SKILL.md` を使います。各 package は他の Skill やこの README に依存せず、単独で利用できる形に保ちます。
