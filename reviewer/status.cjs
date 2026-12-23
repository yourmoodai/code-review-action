const reasons = {
  planning_failed:'Review blocked: no complete evidence plan fits. Inspect planning-failure.json and context gaps in the manifest. Qualification and spending cannot repair missing context.',
  draft:'Review not performed: this PR is a draft. Mark it ready for review to start the eligibility checks.',
  author_unauthorized:'Review not performed: a human maintainer must approve this revision before costly validation and automated review.',
  disabled:'Review not performed: the Bedrock reviewer is disabled.',
  spending_unresolved:'Review blocked: earlier spending is missing or unattributed. Reconcile the ledger before new inference. A waiver cannot repair spending evidence.',
  cost_limit:'Hosted review reached its spending limit. Awaiting local review.',
  qualification_required:'No matching test pass was restored. Ordinary PR runs cannot start paid qualification.',
  budget_exhausted:'Review stopped at its spending limit. Coverage is incomplete.',
  invalid_model_request:'Bedrock rejected the model request (ValidationException). Check the model-specific inference parameters before retrying.',
  qualification_failed:'Review not performed: live model qualification failed.',
  infrastructure_failed:'Review unavailable: an infrastructure prerequisite failed. Inspect the linked workflow; this is not a code finding.',
  quote_stale:'Waiver rejected: the revision or cost evidence changed. Request a fresh review run.',
  quote_unavailable:'Waiver rejected: no current cost-block artifact is available. Request a fresh review run.',
  untrusted_quote:'Waiver rejected: cost evidence did not come from the trusted review workflow.',
  invalid_approval_event:'Waiver rejected: only a newly created human PR comment can waive review.',
  unsupported_pricing:'Review blocked: model pricing is missing, invalid, or older than 90 days.',
  quote_expired_or_invalid:'Waiver rejected: cost evidence is expired or invalid. Request a fresh review run.',
  approval_edited:'Waiver rejected: comments must be newly created and unedited.',
  approval_deleted:'Waiver rejected: the comment was deleted before execution.',
  approval_unauthorized:'Waiver rejected: only repository admins can waive automated review.',
  invalid_approval_command:'Waiver rejected: use /savior review skip <full-head-sha>. Comments cannot increase spending limits.',
  changes_requested:'Waiver rejected: an outstanding request for changes must be resolved or dismissed by an authorized reviewer.',
  pr_not_ready:'Review not performed: the PR must be open, ready for review, and target the default branch.',
};
const usd = (n, round=Math.floor) => '$'+(round(n/1e7)/100).toFixed(2);
const exact = n => '$' + (n / 1e9).toFixed(9).replace(/0+$/, '').replace(/\.$/, '.00');
function blocking_allowances(quote) {
  const reserved = quote.next_call_reserved_nanodollars;
  const limits = [['Shared pilot', 'pilot'], ['PR', 'pr'], ['Daily', 'daily']];
  return limits.flatMap(([label, key]) => {
    const remaining = quote.policy[key + '_remaining_nanodollars'];
    return Number.isSafeInteger(remaining) && reserved > remaining
      ? [`${label} allowance has ${exact(remaining)} left. The next call requires ${exact(reserved)} (short by ${exact(reserved - remaining)}).`]
      : [];
  }).join(' ');
}
const money = n => Number.isSafeInteger(n) && n >= 0;

function qualification_plan(quote) {
  const estimate = quote.qualification_estimate;
  const policy = quote.policy;
  const first = estimate?.first_call_reserved_nanodollars;
  const qualification = estimate?.estimated_nanodollars;
  const review = quote.estimated_nanodollars;
  const limits = [['Shared pilot','pilot'], ['PR','pr'], ['Daily','daily']]
    .map(([name, key]) => ({name, key, left:policy?.[key + '_remaining_nanodollars']}));
  if (!first || !qualification || ![first, qualification, review, qualification + review, ...limits.map(l => l.left)].every(money))
    return {state:'unknown', gaps:[]};
  const total = qualification + review;
  const gaps = limits.filter(l => l.left < total || l.left < first);
  const state = gaps.some(l => l.left < first) ? 'blocked' : gaps.length ? 'short' : 'estimated_fit';
  return {state, first, total, qualification, review, limits, gaps};
}

function forecast_text(quote) {
  const f = quote?.forecast;
  if (!money(f?.scenario) || !money(f.prediction)) return '';
  const phase = quote.phase === 'qualification_required' ? 'qualification and PR' : 'PR only';
  const first = 'Ergo '+phase+' scenario '+usd(f.scenario,Math.ceil)+
    ' at about '+f.estimated_input_tokens+' input tokens and 1,024 output tokens per call before retries and verification.';
  if (f.training < 8) return first+' Uncalibrated ('+f.training+'/8 training PRs).';
  const prediction = ' All-attempt forecast '+usd(f.prediction,Math.ceil)+'.';
  if (!money(f.radius)) return first+prediction+' Uncalibrated ('+f.calibration+'/19 calibration PRs, '+f.pending+' unsettled).';
  return first+prediction+' Estimated 95% error radius '+usd(f.radius,Math.ceil)+
    (f.radius>1e9 ? ' exceeds $1.' : '.')+' Later PRs within $1: '+f.within_dollar+'/'+f.holdout+'.';
}

function qualification_cost(estimate) {
  if (!money(estimate?.first_pass_calls)) return '';
  const inputs = estimate.estimated_input_nanodollars;
  const outputs = estimate.output_allowance_nanodollars;
  const calls = 'Qualification plans '+estimate.first_pass_calls+' first-pass calls before retries and verification.';
  if (!money(inputs) || !money(outputs) || inputs + outputs !== estimate.estimated_nanodollars) return calls;
  return calls+' Estimated input '+exact(inputs)+' plus up to '+exact(outputs)+' for output. Actual usage can be lower.';
}

function qualification_pause(quote) {
  const roles = quote?.binding?.routing?.routing?.roles;
  const models = [...new Set(Object.values(roles || {}))]
    .filter(name => typeof name === 'string' && /^[a-z0-9_-]{1,64}$/.test(name));
  const route = models.length ? models.map(name => '`'+name+'`').join(', ') : 'the configured reviewer';
  const archives = quote.routing_evidence?.archives;
  const reason = archives === 0 ? 'CI found no saved test pass'
    : money(archives) ? 'None of the restored records supplied a valid test pass' : 'CI found no matching test pass';
  const plan = qualification_plan(quote);
  const lines = [reason+' for '+route+'. Only a manual dispatch can start paid qualification. This run made zero model calls.'];
  if (plan.state === 'unknown') {
    lines.push('Check the current spending quote before starting qualification.');
    return lines.join(' ');
  }
  lines.push('Estimated first pass '+usd(plan.total,Math.ceil)+' including synthetic tests and PR review.');
  for (const limit of plan.gaps) lines.push(limit.name+' has '+exact(limit.left)+' left.');
  if (plan.state === 'blocked') lines.push('The first call alone requires '+exact(plan.first)+'.');
  if (plan.state === 'short') lines.push('The first reservation fits. The run could stop partway through.');
  if (plan.gaps.some(l => l.key === 'pilot'))
    lines.push('Check the shared pilot ledger before retrying. Raising the PR cap alone cannot fund this estimate.');
  else if (plan.gaps.some(l => l.key === 'daily'))
    lines.push('Check the daily balance after midnight UTC.');
  else if (plan.gaps.length)
    lines.push('Review the PR spending cap before dispatch.');
  return lines.join(' ');
}
function render(reason, quote, budget, report) {
  const lines = [];
  if (reason === 'cost_limit' && quote?.policy) {
    const p=quote.policy, reserved=quote.next_call_reserved_nanodollars;
    lines.push('### Hosted review paused', '', blocking_allowances(quote), '',
      '| Allowance | Available | Limit | Next call |','| --- | ---: | ---: | --- |');
    for (const [label,key] of [['Pull request','pr'],['UTC day','daily'],['Shared pilot','pilot']]) {
      const left=p[key+'_remaining_nanodollars'], cap=p[key+'_limit_nanodollars'];
      if (Number.isSafeInteger(left))
        lines.push(`| ${label} | ${usd(left)} | ${Number.isSafeInteger(cap) ? usd(cap) : '—'} | ${left<reserved ? 'Short' : 'Covered'} |`);
    }
    lines.push('', `Next-call reservation: ${usd(reserved,Math.ceil)}. The daily allowance resets at midnight UTC.`);
    if (reserved>p.pr_remaining_nanodollars && reserved<=p.daily_remaining_nanodollars &&
        (p.pilot_remaining_nanodollars===undefined || reserved<=p.pilot_remaining_nanodollars)) {
      const needed=(p.pr_committed_nanodollars ?? (p.pr_limit_nanodollars-p.pr_remaining_nanodollars))+reserved;
      if (needed<=11e9) lines.push('', `A maintainer can [run PR validation](https://github.com/${quote.binding.repository}/actions/workflows/pr-validation.yml) on \`main\` with \`pr_budget_usd\` set to **${usd(needed,Math.ceil).slice(1)}** or more for this revision.`);
    }
    lines.push('', `For local review, run \`npm run review:local -- ${quote.binding.pr}\` from the trusted base.`,
      '', '<details><summary>Cost estimates</summary>', '',
      `Whole-plan worst-case projection (informational): ${usd(quote.projected_nanodollars,Math.ceil)}.`);
  } else if (reason === 'qualification_required' && quote) {
    const estimate=quote.qualification_estimate;
    const key=quote.routing_evidence?.key;
    const plan=qualification_plan(quote);
    lines.push('### Hosted review paused', '', qualification_pause(quote));
    if (money(estimate?.controls) && money(estimate?.defects))
      lines.push('', 'The reviewer must accept '+estimate.controls+' clean changes, catch '+estimate.defects+
        ' seeded defects and pass the per-file comparison. Grouped review is tested separately.');
    if (plan.state === 'estimated_fit' && !quote.policy.spending_approval) {
      lines.push('', `A maintainer can [run PR validation](https://github.com/${quote.binding.repository}/actions/workflows/pr-validation.yml) on \`main\` with \`qualify_routing\` enabled after checking all three limits.`);
    }
    lines.push('', `For local review, run \`npm run review:local -- ${quote.binding.pr}\` from the trusted base.`,
      '', '<details><summary>Evidence and cost estimates</summary>', '');
    if (/^[a-f0-9]{64}$/.test(key)) lines.push('Qualification key `'+key+'`.');
    if (plan.state !== 'unknown') {
      lines.push('Synthetic tests '+usd(plan.qualification,Math.ceil)+' · PR review '+usd(plan.review,Math.ceil)+
        ' (estimates rounded up separately). The actual limits apply per call.');
      lines.push(plan.limits.map(l => l.name+' '+exact(l.left)).join(' · ')+' remaining.');
    }
    const advisory = forecast_text(quote);
    if (advisory) lines.push(advisory);
    const breakdown = qualification_cost(estimate);
    if (breakdown) lines.push(breakdown);
    lines.push(`PR whole-plan worst-case projection (informational): ${usd(quote.projected_nanodollars,Math.ceil)}.`);
  } else lines.push(reasons[reason] || reasons.infrastructure_failed);
  if (reason === 'invalid_model_request' && ['temperature','topP','maxTokens','stopSequences'].includes(report?.invalid_request_field))
    lines.push('Unsupported parameter: ' + report.invalid_request_field + '.');
  const sizing = report?.review_sizing || quote?.review_sizing;
  if (sizing) {
    const rows=[];
    for (const strategy of ['baseline','adaptive']) {
      const plan = sizing[strategy];
      if (Number.isSafeInteger(plan?.first_pass_nanodollars) && plan.first_pass_nanodollars >= 0)
        rows.push(`| ${strategy} | ${plan.chunks} | ${Number.isSafeInteger(plan.first_pass_calls) ? plan.first_pass_calls : '—'} | ${usd(plan.first_pass_nanodollars,Math.ceil)} | ${plan.complete_evidence ? 'complete' : 'incomplete'} |`);
    }
    if (rows.length) lines.push('', '| PR evidence plan | Planned chunks | Planned model calls | Estimated first pass | Source evidence |',
      '| --- | ---: | ---: | ---: | --- |',...rows,'',
      'First-pass estimates use UTF-8 byte counts and output allowances. Verification, retries and routing qualification are priced separately.');
  }
  if ((reason === 'cost_limit' && quote?.policy) || (reason === 'qualification_required' && quote)) lines.push('','</details>');
  if (Number.isInteger(report?.total_chunks)) lines.push(`Coverage: ${report.completed_chunks || 0}/${report.total_chunks} chunks. Partial results remain in the report artifact.`);
  return lines.join('\n');
}
function failure(reason, report) {
  const code = Object.hasOwn(reasons, reason) ? reason : 'infrastructure_failed';
  const detail = code === 'planning_failed' && typeof report?.planning_failure === 'string'
    ? report.planning_failure.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900)
    : '';
  return `adversarial review blocked (${code}): ${detail || 'inspect the review status and report artifact'}`;
}
module.exports = {render,reasons,usd,failure,blocking_allowances,qualification_pause,qualification_plan,qualification_cost,forecast_text};
