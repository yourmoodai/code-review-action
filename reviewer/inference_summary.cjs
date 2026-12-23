const {usd, forecast_text} = require('./status.cjs');

function inference_summary(quote, usage) {
  const plans = ['baseline', 'adaptive'].map(name => [name, quote?.review_sizing?.[name]])
    .filter(([, plan]) => Number.isSafeInteger(plan?.first_pass_calls));
  if (!plans.length && !usage?.by_phase) return null;
  const lines = ['### Inference workload'];
  const advisory = forecast_text(quote);
  if (advisory) lines.push('',advisory);
  const models = Object.values(quote?.binding?.routing?.routing?.roles || {});
  if (models.length) lines.push('', 'Models: ' + [...new Set(models)].filter(m => /^[a-z0-9_-]+$/.test(m)).join(', '));
  if (plans.length) {
    const roles = plans[0][1].review_roles;
    if (Array.isArray(roles)) lines.push('', 'First-pass roles: ' + roles.filter(role => ['correctness', 'security', 'compatibility'].includes(role)).join(', '));
    lines.push('', '| PR work | ' + plans.map(([name]) => name).join(' | ') + ' |',
      '| --- | ' + plans.map(() => '---:').join(' | ') + ' |');
    for (const [label, key] of [['Evidence chunks','chunks'], ['Cached chunks','cached_chunks'],
      ['First-pass reviewer turns','first_pass_calls'], ['Assessment calls with retries (scenario)','assessment_scenario_calls'],
      ['Verification calls with retries (scenario)','verification_scenario_calls'], ['Estimated input units','input_units'],
      ['Estimated first-pass cost','first_pass_nanodollars']]) {
      const values = plans.map(([, plan]) => {
        if (!Number.isSafeInteger(plan[key])) return '—';
        return key === 'first_pass_nanodollars' ? usd(plan[key], Math.ceil) : plan[key];
      });
      lines.push('| ' + label + ' | ' + values.join(' | ') + ' |');
    }
    lines.push('', 'Each uncached chunk gets one turn per review role. Retries and finding verification run conditionally. The scenario budgets for both. Input units count the packed evidence once using a UTF-8 byte estimate.');
  }
  const qualification = quote?.qualification_estimate;
  if (Number.isSafeInteger(qualification?.calls) && Number.isSafeInteger(qualification.estimated_nanodollars))
    lines.push('', `The routing qualification scenario budgets for ${qualification.calls} calls including verification and retries. Its estimated first pass costs ${usd(qualification.estimated_nanodollars, Math.ceil)}.`);
  if (usage?.by_phase) {
    lines.push('', '| This run | Calls reserved | Calls with token usage | Reported input tokens | Reported output tokens |',
      '| --- | ---: | ---: | ---: | ---: |');
    for (const name of ['qualification', 'review']) {
      const p = usage.by_phase[name];
      if (!p) continue;
      const unknown = p.reserved_calls > 0 && p.metered_calls === 0;
      lines.push(`| ${name} | ${p.reserved_calls} | ${p.metered_calls} | ${unknown ? '—' : p.input_tokens} | ${unknown ? '—' : p.output_tokens} |`);
    }
  }
  const selected = quote?.review_sizing?.[quote.strategy];
  const brief = [];
  if (Number.isSafeInteger(selected?.first_pass_calls)) brief.push(`PR first pass planned ${selected.first_pass_calls} reviewer turns (${quote.strategy}).`);
  else if (plans.length) brief.push('PR first-pass turns by plan: ' + plans.map(([name,p]) => `${name} ${p.first_pass_calls}`).join(', ') + '.');
  for (const name of ['qualification', 'review']) {
    const p = usage?.by_phase?.[name];
    if (p) brief.push(`${name}: ${p.reserved_calls} calls reserved, ${p.metered_calls} metered.`);
  }
  return {details: lines.join('\n'), brief: brief.join(' ')};
}

module.exports = inference_summary;
