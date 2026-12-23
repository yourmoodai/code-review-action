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

## Read the Ergo forecast

A review packet retains the complete planned evidence and carries short
questions about caller behavior, authorization and compatibility. Selected
source IDs point to possible failure paths, accounting or permission checks.
All locations remain in scope. A changed question requires qualification.

The job summary and pilot inspector distinguish the conservative spending
estimate from a lower first-pass scenario. The scenario approximates tokens
using 3.1 framed bytes per token and assumes 1,024 output tokens per call.
These are initial modeling choices. Provider usage can differ. The estimate
includes qualification on a cold route and excludes cached PR chunks.

Forecasts never authorize work. The existing sealed checkpoint carries up to
512 receipts in `forecast.json` alongside the ledger. Each receipt stores
a regime digest, PR number, forecast, outcome and usage-priced cost. It
contains no prompt text. Missing history starts a new sample. The first
attempt with calls per PR and regime counts, including interrupted work.
Unsettled usage suppresses the interval. A pause before inference adds no
observation. The regime separates repository, routing behavior, pricing,
qualification state and planned strategy.

The first eight settled PRs set a fixed ratio of actual cost to scenario
cost, including retries and verification. The next 19 provide a split
conformal 95% error radius using the largest absolute residual. Subsequent
PRs track observed accuracy within $1. A PR never trains its own forecast.
Coverage depends on comparable runs. Neither a small sample nor an interval
demonstrates a guarantee. Reassess after workload drift.

## License

Apache-2.0 / MIT
