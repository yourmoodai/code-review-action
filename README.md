# code-review-action

Reusable GitHub Actions workflow and adversarial code-review engine backed by AWS Bedrock via keyless GitHub OIDC (`token.actions.githubusercontent.com`).

## Usage

```yaml
jobs:
  review:
    permissions:
      contents: read
      actions: read
      pull-requests: write
      id-token: write
    uses: yourmoodai/code-review-action/.github/workflows/review.yml@<pinned-sha> # v1.0.0
    with:
      allowed_account_ids: ${{ vars.BEDROCK_ALLOWED_ACCOUNT_IDS }}
      command_prefix: /review
      marker_prefix: code-review
      reviewer_ref: <pinned-sha>
```

## Security Model

- **Trusted base checkout**: Only trusted base code and the pinned `code-review-action` revision execute with AWS OIDC credentials. Pull request commits are fetched strictly as diff data and never checked out.
- **OIDC environment scoping**: Assumes `vars.BEDROCK_REVIEW_ROLE_ARN` inside the configured GitHub Actions environment (`bedrock-review`). See [reviewer/iam/trust.json.example](reviewer/iam/trust.json.example) and [reviewer/iam/invoke.json](reviewer/iam/invoke.json).
- **Budget & spending controls**: Preflight estimates and authorizes spending before assuming AWS credentials, with deterministic settlement and reservation reconciliation.

## Inspect a paused Savior review

In this checkout, use Node.js, Python 3 and an authenticated GitHub CLI with
read access to the PR and Actions artifacts. Replace `138` with the PR number.

```sh
npm run pilot -- yourmoodai/savior 138
```

The command only reads GitHub. It checks the latest matching hosted validation
among the last 100 on the base, verifies the archived quote and checks the PR
again. It stops on ambiguous, missing, expired or stale evidence. A quote is a
snapshot valid for 24 hours. Another PR can spend the balance sooner.

- **No matching pass** means ordinary PR automation stops before inference.
  Retrying the same event cannot initiate the paid synthetic tests. Check
  whether CI downloaded any qualification archives and compare the reported key.
- **First call blocked** means at least one allowance cannot cover the initial
  reservation. A **short estimate** can still admit that call and then stop
  partway through. Preserve the ledger. Raising a PR cap cannot increase the
  shared pilot or daily balance.
- **Estimated fit** can produce a manual dispatch command. Confirm spending
  authority, current revisions and the caller's configured routing first.
  The command opts into live qualification and subsequent PR assessment.
  Verification, retries or a fallback per-file plan can cost more.
  CI enforces all three limits on each reservation.

After a live pilot, check the synthetic results and retained
`review-qualification` artifact. On the next authorized PR with the same
reviewer behavior, check for a matching key, zero qualification calls and
a separate current-revision verdict. Count settled usage, outstanding
reservations, retries, missed defects and false positives separately.

The inspector has one runtime mode. Use `node --inspect scripts/pilot.cjs
yourmoodai/savior 138` to debug or `node --heap-prof scripts/pilot.cjs
yourmoodai/savior 138` for a local heap profile. Keep profiles private.
After installing the CI dependencies, run the offline tests with
`node --test tests/*.spec.mjs` and
`python3 -m unittest discover -s reviewer -p 'test_*.py'`.
Simulated replies test the handoff and cache. They cannot qualify a model.

## License

Apache-2.0 / MIT
