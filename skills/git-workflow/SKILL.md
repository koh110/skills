---
name: git-workflow
description: 'Git repositoryとGitHub deliveryでcontext確認、branch/worktree、commit/rebase/push、conflict、PR/CI read-back、cleanupを安全に行うときに使う。'
---

## Package overlays

このskillをloadしたら、同じskill directory内の追加layerを次の規則で適用する。

- `policies/default.md` が存在する場合は読む。
- current runtimeを特定でき、`adapters/<runtime>.md` が存在する場合だけ読む。
- exact active model identityを特定でき、対応する `profiles/<provider>/<exact-model>.md` が存在する場合だけ読む。
- runtime/modelを推測して近似adapter/profileを適用しない。


# Git Workflow

このskillはGit操作そのもののportableな安全contractを定義します。GitHub操作では、まずscenarioを選びます。**既存PR 1件のdirect merge/deployだけ**で、このtaskがcode/PR metadataを追加編集しない場合は`references/merge-and-deploy-fast-path.md`だけを追加で読み、`github-pr-workflow.md`全体を読みません。対象PR自体にコード変更が含まれていても、taskが新しいcode/metadata編集を求めていなければこの条件を満たします。**明示的なauto-merge有効化**はdirect mergeとは別操作なので、`github-pr-workflow.md`の`Enable Auto-Merge` sectionだけを追加で読みます。PR/Issueの作成・本文更新、CI failure、Issue/Project intake、複数PR fan-inなどは同referenceの該当sectionだけを読みます。GitHub lifecycleは同じworkflow package内に保ちますが、別scenarioのprocedureを重ねて適用しません。

次の設定は、このskillが全repositoryに一律で固定するものではなく、repository/user policyまたはruntime adapterで決めます。

- root checkoutを作業場所として許可するか
- worktreeを必須にするか、どのdirectoryへ置くか
- branch naming convention
- commit署名失敗時にunsigned commitを許可するか
- 既存PRを別branchへ分割してよいか

適用されるpolicyを読むことはすべてのGitHub操作で必須です。一方、作業場所やlocal branch/worktreeを選ぶのはlocal file/branch writeがある場合だけです。既存PRへのremote-only read/mergeにはlocal checkoutを作らず、mergeのためだけにworktreeを用意しません。local code変更が必要な場合は、現在のcwdがroot checkoutであることだけを理由にそこを作業場所として選ばず、policyに沿ったworktreeを用意します。

## Choose the working checkout

最初の**local file/branch write**より前に、repository/user policyを適用し、必要な作業用checkoutとbranchを選びます。既存PRへのremote-only read/mergeでlocal code editがない場合、mergeのためだけにworktreeを作らず、explicit `--repo`とremote PR metadataを使います。deploy wrapperがclean checkoutを要求する場合だけ、deploy手順の条件に従ってcheckoutを用意します。

- policyが専用linked worktreeを求める場合は必ず従い、branch作成や編集を始める前に用意する。
- policyが指定していない場合も、独立したcode changeや並行作業では専用linked worktreeを既定にする。primary checkoutを使うのは、user/repository policyが許可し、隔離が不要と判断できる場合に限る。
- `git switch -c` は現在のcheckout上でbranchを作るだけで、作業場所を分離しない。primary checkoutから隔離する場合は `git worktree add` を使う。
- primary checkoutに既存変更がある場合、それをstash/reset/branch-switchで片付けない。同じ作業の継続としてそのcheckoutを使うことが明示的に許可されている場合を除き、独立作業用の専用worktreeを検証したbaseから作る。誤ったcheckoutですでに編集した場合は、`Recover edits from the wrong checkout` の手順で移し、両方のstatus/diffを確認する。
- 最初のlocal file/branch mutation前に、repository root、選択したworktree path、branch、HEAD、statusを確認する。remote-only PR read/mergeではlocal checkout preflightを行わない。

## Inspect context

local Git mutationの前に、少なくとも次を確認します。remote-only PR mergeはlocal worktreeの状態に依存しないため、`references/merge-and-deploy-fast-path.md`のtarget/head/check確認を使い、local checkout preflightを重複させません。

```bash
repo_root=$(git rev-parse --show-toplevel)
git_dir=$(git rev-parse --path-format=absolute --git-dir)
common_dir=$(git rev-parse --path-format=absolute --git-common-dir)
git branch --show-current
git status --short
git worktree list
```

- `git_dir != common_dir`: linked worktree内にいる。
- `git_dir == common_dir`: primary/root checkoutにいる。
- worktreeのpathや作成元（human、IDE、agent harness）から状態を推測せず、Git metadataをauthoritativeにする。
- 判定と `git worktree list` が矛盾する場合はwrite operationを止め、path/Git stateを再確認する。
- 削除・置換のcall site確認で `git grep` だけを使うとtracked fileのみ対象になり、worktree内の未commit・未追跡fileを検証から取りこぼす。意味検証に必要な検索は `git grep --untracked` を使い、ignore対象を黙って除外しない。
- 新しく作る worktree は、用途を問わず local branch を付ける。編集、test、release preflight、post-merge 検証、read-only review のいずれでも `--detach`、raw SHA 単独、remote-tracking ref 単独の指定で detached HEAD を作らない。

## Resolve the target base

branch/worktreeを新規作成する場合、PR target/baseが明示されていればそれを使います。未指定の場合だけremote defaultをauthoritative metadataから解決します。

```bash
set -euo pipefail
target_branch="${PR_TARGET_BRANCH:-}"
if test -z "$target_branch"; then
  remote_meta=$(git ls-remote --symref origin HEAD)
  target_full_ref=$(printf '%s\n' "$remote_meta" | awk '$1 == "ref:" && $3 == "HEAD" { print $2 }')
else
  target_full_ref="refs/heads/$target_branch"
fi
case "$target_full_ref" in refs/heads/*) ;; *) exit 1 ;; esac
target_branch=${target_full_ref#refs/heads/}
target_oid=$(git ls-remote origin "$target_full_ref" | awk 'NR == 1 { print $1 }')
test -n "$target_oid"
git fetch --no-tags origin "$target_full_ref"
test "$(git rev-parse FETCH_HEAD)" = "$target_oid"
```

`main` / `master` をguessしてbaseにしません。

## Linked worktree semantics

linked worktreeはpathやruntimeに関係なく同じGit semanticsとして扱います。

- current worktreeを使う場合はpath、branch、statusを確認する。
- 編集・検証・commit前にbranchが必要なら、detached HEADを解消して明示的なlocal branchを作る。
- linked worktree内から別worktreeを作る必要がある場合、shared common Git dirへ変更が入ることを理解した上で行う。policyが現在のworktree再利用を要求する場合はそちらに従う。
- `git worktree add` の作成先pathはpolicy/runtimeが決める。skillでは固定directory名を要求しない。

新規worktreeを作るportableな形:

```bash
set -euo pipefail
test -n "$target_oid"
test -n "$worktree_path"
test -n "$new_branch"
git worktree add "$worktree_path" -b "$new_branch" "$target_oid"
git -C "$worktree_path" status --short
git -C "$worktree_path" branch --show-current
git -C "$worktree_path" symbolic-ref --short HEAD
```

## Detached HEAD

編集・検証・commit前にbranchが必要なら:

```bash
git switch -c <branch-name>
git branch --show-current
git symbolic-ref --short HEAD
git status --short
```

既存変更がある場合、branch作成後にstatus/diffが保持されていることを確認します。

この手順は現在のcheckoutでdetached HEADを解消するだけで、作業場所を分離しません。primary checkoutから隔離する必要がある場合、そこでbranchを作らず `git worktree add` を使います。

## Recover edits from the wrong checkout

shared stash stackは複数worktree/processで共有されるため、移植元を特定せず `git stash pop` しません。

tracked変更は一時patchへ保存し、targetでcheckしてからapplyします。

```bash
set -euo pipefail
umask 077
patch_file=$(mktemp)
untracked_file=$(mktemp)
git diff --binary HEAD > "$patch_file"
git ls-files -z --others --exclude-standard > "$untracked_file"

git -C "$worktree_path" apply --check "$patch_file"
git -C "$worktree_path" apply "$patch_file"
git -C "$worktree_path" status --short
git status --short
```

- untracked filesはNUL-safeに列挙し、targetに同名pathがないことを確認して個別に移す。
- target側のdiffを確認するまでsource側の変更を削除しない。
- cleanupは移植成功の確認後に別stepとして行う。

## Commit

commit前に:

```bash
git status --short
git diff
git diff --cached
git branch --show-current
```

- staged diffを見ずにcommitしない。
- detached HEADのままcommitしない。
- commit messageが決まっているautomationではeditorを起動しない。

commit signingのfallback可否はpolicyで決めます。このskillは署名failureを自動的にunsigned commitへ変換しません。

automation（patch tool、生成script）で既存fileへ適用したcommitは、tree hashで変更対象を照合し、レビューした差分とcommit内容が一致しているか確認する。`git diff --cached` の表示ではなく、`git rev-parse HEAD^{tree}` と対象path集合で検証する。

## Rebase / merge conflict

conflict時はzero-guessingを優先します。

1. `git status --short` とconflicted pathsを取得する。
2. conflict marker、rename/delete、generated artifact等で意味判断が必要なら自動解決を続けない。
3. 機械的に解決できる場合でも `git diff --check`、conflict marker検索、statusを確認する。
4. rebase完了後はconflictが発生した場合だけでなくauto-mergeだけで完了した場合も、新baseとの差分を確認してtypecheck/build/focused testなどrepositoryの意味検証を行ってからpushする。Git上でconflictがないことは、設定の上書きや重複propertyなど意味的な統合が正しい証拠ではない。
5. `rebase --skip` をfailure recoveryのdefaultにしない。
6. `rebase --continue` / merge continuationで別errorが出た場合、分類せずskipせず状態を保存して停止する。

## History rewrite and push

既存remote branchのhistoryを書き換える前にremote OIDとrollback refを記録します。

```bash
set -euo pipefail
branch=$(git branch --show-current)
test -n "$branch"
recorded_oid=$(git ls-remote origin "refs/heads/$branch" | awk 'NR == 1 { print $1 }')
test -n "$recorded_oid"
backup_ref="refs/backup/${branch//\//-}-$(date +%s)"
git update-ref "$backup_ref" HEAD
printf 'branch=%s\nremote_oid=%s\nbackup_ref=%s\n' "$branch" "$recorded_oid" "$backup_ref"
```

- protected/default branchへforce pushしない。
- history rewriteが明示的に許可された場合も `--force` ではなくexact OIDを使った `--force-with-lease` を使う。
- lease rejectionをblind retryしない。

push後はremote refを再取得してexpected HEADと一致することを確認します。

```bash
expected_oid=$(git rev-parse HEAD)
git push origin "$branch" --force-with-lease="refs/heads/$branch:$recorded_oid"
git fetch --no-tags origin "refs/heads/$branch"
actual_oid=$(git rev-parse FETCH_HEAD)
test "$actual_oid" = "$expected_oid"
```

通常のfast-forward pushではforce optionを付けません。

## Cleanup

destructive cleanupでは、read-only snapshotだけを根拠に即削除しません。

最低限確認するもの:

- tracked changes
- untracked files
- ignored files
- worktree registration
- current branch / HEAD
- remote target/ref
- merge evidence
- 別worktreeが同branchを使用していないこと

`git clean` や `git branch -D` をdefault cleanupにしません。

worktreeを削除する場合は、可能なら一度 `git worktree move` でquarantineし、移動後にもstatusとidentityを再確認してからremoveします。local branch削除はsafe delete (`git branch -d`) を使い、失敗したらforceへ自動昇格しません。

PR merge evidenceとcompletion evidenceを保存した後、作成したworktreeは放置せずremoveする。未merge PRのworktree削除は明示されたworkflow（branch rollback計画を含む）でのみ行う。

remote branch削除は明示されたworkflowでのみ行います。

## Completion evidence

操作の種類に応じて、完了前に次を再確認します。

- repository/worktree identity
- current branch
- working tree / staged diff
- commit SHA
- 新規 worktree の local branch と `git symbolic-ref --short HEAD`
- push後のremote OID
- cleanup後のworktree registration

commandが成功したというexit codeだけで、別ref・別worktreeへ意図した変更が反映されたと推測しません。
