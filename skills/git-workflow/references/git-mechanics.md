# Git mechanics

`SKILL.md` の安全contractを実行するためのportableなcommand例です。contract本体は `SKILL.md` にあり、このfileは手順を思い出す必要がある場合だけ読みます。

## Inspect context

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

## Resolve the target base

PR target/baseが明示されていればそれを使い、未指定の場合だけremote defaultを解決します。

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

## Create a linked worktree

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

## Leave detached HEAD

現在のcheckoutでdetached HEADを解消するだけで、作業場所は分離しません。

```bash
git switch -c <branch-name>
git branch --show-current
git symbolic-ref --short HEAD
git status --short
```

## Recover edits from the wrong checkout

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

## Before commit

```bash
git status --short
git diff
git diff --cached
git branch --show-current
```

automationで適用したcommitは `git rev-parse HEAD^{tree}` と対象path集合で照合します。

## History rewrite and push

既存remote branchのhistoryを書き換える前に、remote OIDとrollback refを記録します。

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

push後はremote refを再取得し、expected HEADと一致することを確認します。

```bash
expected_oid=$(git rev-parse HEAD)
git push origin "$branch" --force-with-lease="refs/heads/$branch:$recorded_oid"
git fetch --no-tags origin "refs/heads/$branch"
actual_oid=$(git rev-parse FETCH_HEAD)
test "$actual_oid" = "$expected_oid"
```

通常のfast-forward pushではforce optionを付けません。
