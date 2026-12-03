# CI Troubleshooting

一般的なtest/lint/type/build failureの診断はここに書かない。logから原因を取り違えやすいpatternだけを置く。

## Secret-Scanning Failures

**Diagnosis:**
1. Confirm the failed run's exact head SHA and matched file/line. Secret scanners often mask the matched value in logs; redaction proves a rule matched, not that a live credential was exposed.
2. Inspect the exact checked-out tree and trace how the value is used. Distinguish an actual credential from a deliberately synthetic test fixture.
3. If the pull-request workflow tests a synthetic merge commit, verify the command and configuration from that merged tree. A head-only checkout may not contain base-branch scanner configuration or scripts.

**Common fixes:**
- When a test needs a token-shaped fake, construct it at runtime from fragments or repeated characters, and keep tests that prove its shape and redaction behavior.
- Keep the scanner enabled. Do not add broad fixture-path ignores or weaken scanner rules to suppress a false positive; use a narrow exception only when repository policy explicitly permits it.

**Local verification:**
- Run the exact CI scanner command from an isolated PR worktree/checkout that matches the CI tree.
- Before running a repository-wide glob such as `**/*` from a primary checkout, check whether `.worktree/` contains sibling worktrees. Some scanners include those local files and produce unrelated findings; isolate the run rather than converting local contamination into a committed ignore rule.

## AWS OIDC token validation vs. IAM authorization

When `aws-actions/configure-aws-credentials` reports `The web identity token provided could not be validated`, AWS rejected the web identity token before the action obtained role credentials. Do not treat this as interchangeable with `Not authorized to perform sts:AssumeRoleWithWebIdentity`, which points to a role authorization/trust mismatch.

1. Verify the job requests `id-token: write`, the configured audience matches the IAM OIDC provider client ID, and the role trust expects the workflow's issuer and event/subject claims. Use sanitized claim metadata; never print or copy the raw JWT into logs or chat.
2. Read the complete failed step and compare runs for the same head and other revisions. A repeated token-validation error is not evidence that application source or broader role trust is the fix; inspect the authorized AWS OIDC provider/role configuration and runner environment before changing workflow permissions or trust conditions.
3. If those AWS settings are outside the available read-only scope, do not add long-lived credentials, broaden trust, or claim a repository fix. Report the exact failed step and sanitized error, and stop for an authorized infrastructure investigation.
4. Rerun only when evidence supports a transient token/issuer failure; do not blindly retry a repeated validation error.

## Oversized Dependency Cache Restore

**Signatures in logs:**
- A setup/cache step spends most of the job restoring a very large dependency archive, or times out before installation/build begins.

**Diagnosis:**
1. Read the exact cache step logs; distinguish restore duration and archive size from the later install/build time.
2. Inventory every job and workflow using the same cache configuration/key; one workflow may restore the cache independently in multiple jobs.

**Common fixes:**
- Disable caching only in affected jobs when restore cost exceeds a deterministic fresh install.
- Keep the lockfile-based install and required safety flags (for example, `npm ci --ignore-scripts` where required); do not skip installation or weaken script policy.
- Preserve unrelated caches that are not implicated in the failure.

**Verification:**
- Rerun the exact head and verify every affected job, not just the first job edited.
- After removing the bottleneck, inspect all newly reached steps; treat a separate failure as a new root cause and do not blindly retry it.

## Expired Artifacts After Delayed Jobs or Reruns

**Signatures in logs:**
- An artifact download fails although the producing job previously uploaded it successfully.
- The consumer starts after the artifact's retention window, often after a long self-hosted-runner queue or a rerun of only failed jobs.

**Diagnosis:**
1. Compare workflow run attempts and producer/consumer job timestamps; do not assume a successful dependency was rerun.
2. Inspect artifact creation/expiration metadata when available and confirm the download step's run ID.
3. Distinguish the stale-artifact failure from errors in later steps reached after the download succeeds.

**Common fixes:**
- Set artifact retention long enough to cover realistic queue and rerun delays, balancing storage and data sensitivity.
- If an expired run-level artifact cannot be restored by rerunning failed jobs, start a fresh workflow run so the producer creates a fresh artifact; do not blindly repeat the same failed-job rerun.

**Verification:**
- Confirm both upload and download succeed in a fresh run, then inspect any later failure as a separate cause.
