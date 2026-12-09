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

## License

Apache-2.0 / MIT
