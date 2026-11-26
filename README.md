# UXLens Audit Gate

A GitHub Action that audits a deployed URL with UXLens and fails the check when the UX
score drops below your threshold.

Scores are out of 10. The number comes from the stored `audit_history.overall_score`, not
a recomputed blend, so the gate and the dashboard always agree.

## Usage

```yaml
name: UX

on:
  deployment_status:
  pull_request:

jobs:
  ux:
    if: github.event_name == 'deployment_status' && github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: MisotheCod/uxlens-audit-action@v1
        with:
          url: ${{ github.event.deployment_status.environment_url }}
          api_key: ${{ secrets.UXLENS_API_KEY }}
          min_score: 7
```

Add `UXLENS_API_KEY` in Settings → Secrets and variables → Actions. Create the key at
https://www.uxlens.io/api-keys.

## Inputs

| Input | Required | Default | Meaning |
|---|---|---|---|
| `url` | yes | | Full URL to audit. One URL, one audit. |
| `api_key` | yes | | `sk_uxl_...` from UXLens. Store as a secret. |
| `min_score` | no | `7` | Fail when the score out of 10 is below this. |
| `fail_on_major` | no | `false` | Also fail when any measured major or critical finding exists. |
| `base_url` | no | `https://www.uxlens.io` | API base. |
| `timeout_minutes` | no | `6` | How long to wait for the audit. |

## Outputs

| Output | Meaning |
|---|---|
| `score` | The UX score out of 10 |
| `job_id` | The audit job id, useful for opening the report |
| `majors` | Count of major and critical defects |

## What lands in the run summary

The action writes a table to the job summary: score, severity counts, the measured vs
judgement split, and the top defects with their selectors.

Two rules it follows, and you should too when you read it:

1. A finding with a selector and a measured value is a defect. Fix it.
2. A finding with no selector is a judgement. It never fails your build.

The same defect reported by desktop, tablet and mobile is merged into one row and shown
with a `seen 3x` count. Five rows for one contrast failure is not five bugs.

## Run it locally

```bash
UXLENS_URL=https://www.example.com \
UXLENS_API_KEY=sk_uxl_... \
UXLENS_MIN_SCORE=7 \
node index.js
```

Exit code 0 means the gate passed, 1 means it failed.

## Cost

One audit per run. Free plan has 5 audits a month, Pro has 75. Gate on deploys, not on
every push, or you will burn the quota in a day.

## License

MIT
