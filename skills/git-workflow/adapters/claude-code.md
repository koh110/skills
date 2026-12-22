# Claude Code adapter

Claude Code may create linked worktrees under runtime-owned paths such as `.claude/worktrees/<name>/`. If `git_dir != common_dir`, treat it as an existing linked worktree and follow the policy to reuse it instead of creating another worktree.

## Sandboxed shell

When the shell runs commands inside a sandbox by default, some Git operations fail halfway and leave partial state (for example, a branch created without its worktree). Run these outside the sandbox from the first attempt instead of retrying after a failure:

- `git worktree add` / `git worktree remove`
- `git add` and other index writes in a linked worktree whose Git directory is outside the sandbox-writable directory (they fail with `index.lock: Operation not permitted`)
- signed `git commit` (the signing agent socket is not reachable from the sandbox)
- `git push` and `gh` commands that read the user's `gh` configuration

Before a signed commit, tell the user that the signing agent may ask for approval. A signing attempt inside the sandbox can leave a stale approval dialog behind.

Read this package's overlay and reference files with the file read tool. The sandboxed shell cannot enter the installed skill directory.

Pass a literal path to `--body-file` and `-F`. A pre-execution command check cannot resolve a shell variable and blocks the command.

A temporary directory resolves to different paths inside and outside the sandbox. Pass absolute paths for files that cross that boundary.

When a filtered pipeline (`cmd 2>&1 | grep ...`) prints nothing, check the exit status and unfiltered stderr before concluding there was no match. A sandbox denial can be hidden by the filter.
