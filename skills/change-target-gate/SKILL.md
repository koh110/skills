---
name: change-target-gate
description: 'TRIGGER when: 複数repositoryへの変更展開、skill・設定・artifactの配布、PR targetの決定、既存artifactのpatch/create判定、source of truth確認、manifest外差分の検証を行うとき。GitHub PRを作成する前に、repository ownershipと変更scopeをfail-closedで確認する。'
---

# Change Target Gate

## 目的

このskillは、agent固有の記憶やprovider固有のPR機能で変更先を決めず、repository内のportable CLIを使って変更targetを明示・検証するためのadapterです。

共通のsemantic coreは`skills/change-target-gate/scripts/change-target-gate.ts`で、shell wrapperからNode.js native type strippingで実行します（Node.js 22.18.0以降）。agent側はこのpackageのwrapperをtarget repositoryと区別して呼び出します。`CHANGE_TARGET_GATE_BIN`にはskill package内のwrapper pathを、`TARGET_REPO`には検証対象repositoryのpathを指定します。

```bash
CHANGE_TARGET_GATE_BIN=/path/to/skills/skills/change-target-gate/scripts/change-target-gate.sh
TARGET_REPO=/path/to/target-repository

"$CHANGE_TARGET_GATE_BIN" discover --repo "$TARGET_REPO" --query '<artifact or responsibility>'
"$CHANGE_TARGET_GATE_BIN" verify \
  --repo "$TARGET_REPO" \
  --policy /path/to/change-target-policy.json \
  --manifest path/to/change-target-manifest.json
```

## PR target/base branchと作業branch

PRのtarget/base branchを先に確定し、作業branchは必ずそのtarget branchの最新確認済みOIDから作成します。作業branchの起点を`main`へ固定しません。

- PR targetが明示されている場合は、`main`・`master`・`release/1.x`など既存remote branchの指定をそのまま使う
- PR targetが未指定の場合だけ、`git ls-remote --symref origin HEAD`でremote default branchを解決する
- `main`や`master`を名前だけで推測しない。target branchの存在、fetch後のexact OID、PR metadataのbaseを検証する
- `verify`の`--base`には、作業開始時に確定したtarget（例: `origin/main`、`origin/master`、`origin/release/1.x`）を渡す
- target branchが存在しない、fetchしたOIDが一致しない、PRのbaseと作業時のtargetが異なる場合は停止する

```bash
"$CHANGE_TARGET_GATE_BIN" verify \
  --repo "$TARGET_REPO" \
  --policy /path/to/change-target-policy.json \
  --manifest path/to/change-target-manifest.json \
  --base origin/release/1.x
```

## 必須手順

1. 変更を始める前に、target repository、owner、base branch、target path、operation（`patch`または`create`）をmanifestへ書く。
2. `discover`を実行して、target repositoryのsource of truthと既存artifactを確認する。
3. 既存artifactがある場合は`patch`、存在しない新規責務だけ`create`とする。mirrorやinstalled copyだけをsource of truthとして扱わない。
4. `verify`でrepository remote、policy、base、manifest、actual diffを検証する。
   - `verify`は指定baseからcandidate全体までの変更pathを検証する。既存PRの更新では直近commitやstaged差分だけでなく、baseからPR headまでの全pathをmanifestへ含める。
   - rename・移動・旧ファイル削除を伴う移行では、旧pathの削除を見落とさないよう`verify`はrename検出を無効にして旧pathと新pathを別々のchanged pathとして返す。両方をmanifestへ書き、baseに存在する旧pathはcandidateで削除されていても`patch`、baseに存在しない新pathは`create`とし、実際のchanged path一覧と照合する。
   - 公開済みPRでbaseだけが進み、headを履歴書き換えなしで更新する場合、`verify`の`git diff --name-only <base>`は新baseだけの変更も逆向きのcandidate差分として列挙する。PR作成時に確認したbase OIDを`manifest.base`と`--base`へ固定し、そのOIDが現在のbaseとcandidate headの両方の祖先であることを確かめてscopeを検証する。さらに現在のremote base OIDとPRのbase branchを読み直し、base側とcandidate側のchanged pathを比較する。重なるpathがあればbaseを取り込んでgateをやり直す。重ならなくても現在のbaseとのmerge treeを作ってtestを実行し、古いbaseでのCI passを現在のmerge treeのCI passとして扱わない。
5. `verify`が成功するまで、push・PR作成・外部repositoryへのfeedbackを行わない。
6. PR作成後は、PRのowner/repository、base、head、commit SHA、changed files、stateを再確認する。

## Fail-closed条件

次の場合は変更・push・PR作成を停止します。

- manifestにtarget repositoryがない
- origin remoteとmanifestのrepositoryが一致しない
- policyで許可されていないrepositoryをtargetにしている
- base branchが一致しない、またはsource of truthが確認できない
- 既存artifactがあるのに`create`を指定している
- manifestにないpathが差分へ含まれている
- target外のtracked / staged / unstaged / untracked fileが存在する
- 複数の候補があり、ownerまたはsource of truthを一意に決められない

失敗を無視して直接`gh pr create`へfallbackしてはいけません。

## Portable利用上の注意

- Hermes、Codex、Claude、OpenCodeなどのagent名をCLIの判断材料にしない。
- installed skill mirrorを直接編集せず、owner repositoryのsource of truthを更新してから各agentへ同期する。
- `skills/change-target-gate/config/change-target-manifest.example.json`はschema例であり、実作業ではtargetごとのmanifestを作成する。
- 複数repositoryへ展開する場合はtargetごとに独立したmanifest・branch・PRとし、未計画repositoryを暗黙に追加しない。

## 完了条件

- `discover`の結果でsource of truthと既存artifactを説明できる
- `verify`が成功している
- `git diff --check`と対象skill/CLIのテストが成功している
- PR metadataとchanged filesがmanifestと一致している
- 作業用worktree・local branch・serverなどのcleanup状態を確認している
