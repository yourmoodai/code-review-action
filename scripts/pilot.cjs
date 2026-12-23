/** Inspect a trusted validation quote without a checkout, credentials for AWS or a workflow dispatch. */
const {execFileSync} = require('node:child_process');
const {isDeepStrictEqual} = require('node:util');
const routing = require('../reviewer/routing.json');
const {verify_archive} = require('../reviewer/approval.cjs');
const {qualification_plan, qualification_pause, qualification_cost, forecast_text, blocking_allowances} = require('../reviewer/status.cjs');

function read(path) {
  return execFileSync('gh', ['api', '--method', 'GET', path], {maxBuffer: 4_000_000}); // 4 MB
}

function inspect(repository, number, get = read) {
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) || repository.split('/').some(s => /^\.+$/.test(s)) ||
      !/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(Number(number))) throw Error('expected OWNER/REPO PR_NUMBER');
  const root = 'repos/'+repository;
  const api = path => JSON.parse(get(root+path));
  const pr = api('/pulls/'+number);
  if (pr.state !== 'open' || pr.draft || pr.number !== Number(number) || pr.base.ref !== 'main' ||
      pr.base.repo.full_name !== repository || ![pr.head.sha,pr.base.sha].every(s => /^[0-9a-f]{40}$/.test(s)))
    throw Error('expected a ready PR against main');
  const title = 'pr validation #'+number+' '+pr.head.sha+' '+pr.base.sha;
  const runs = api('/actions/workflows/pr-validation.yml/runs?event=workflow_dispatch&branch=main&head_sha='+pr.base.sha+'&per_page=100');
  const run = runs.workflow_runs.find(row => row.display_title === title || row.display_title.startsWith(title+' local '));
  if (!run || run.display_title !== title || run.path !== '.github/workflows/pr-validation.yml' ||
      run.event !== 'workflow_dispatch' || run.head_branch !== 'main' || run.head_sha !== pr.base.sha ||
      run.repository.full_name !== repository || !Number.isSafeInteger(run.id))
    throw Error('no current hosted validation in the last 100 runs on this base');
  const prefix = 'review-cost-block-'+number+'-'+pr.head.sha+'-';
  const archives = api('/actions/runs/'+run.id+'/artifacts?per_page=100').artifacts
    .filter(a => a.name.startsWith(prefix) && !a.expired);
  if (archives.length !== 1 || archives[0].size_in_bytes > 1_000_000 || !Number.isSafeInteger(archives[0].id))
    throw Error('expected one unexpired spending stop for this run; inspect the current review status');
  const archive = archives[0];
  const quote = verify_archive(get(root+'/actions/artifacts/'+archive.id+'/zip'), archive, pr, repository);
  const current = api('/pulls/'+number);
  if (current.head.sha !== pr.head.sha || current.base.sha !== pr.base.sha || current.state !== 'open' || current.draft)
    throw Error('PR changed while checking evidence');
  return {quote, run:run.id};
}

function describe({quote, run}) {
  const {repository,pr,head,base} = quote.binding;
  const lines = ['Read-only estimate for '+repository+' #'+pr+' from run '+run+'. No dispatch or model calls.',
    'Quote issued '+new Date(quote.issued_at*1000).toISOString()+'. CI rechecks the live balance.'];
  const advisory = forecast_text(quote);
  if (advisory) lines.push(advisory);
  if (quote.blocked_reason === 'cost_limit') return [...lines, blocking_allowances(quote)].join('\n');
  lines.push(qualification_pause(quote));
  const plan = qualification_plan(quote);
  const breakdown = qualification_cost(quote.qualification_estimate);
  if (breakdown) lines.push(breakdown);
  if (plan.state !== 'unknown') {
    lines.push('Estimated qualification $'+plan.qualification/1e9+' and PR review $'+plan.review/1e9+
      '. First call reserves $'+plan.first/1e9+'.');
  }
  if (!isDeepStrictEqual(quote.binding.routing?.routing, routing)) {
    lines.push('Review the model routing before dispatch. It differs from this checkout.');
  } else if (quote.policy.spending_approval) {
    lines.push('A previous spending approval cannot carry over to a new dispatch.');
  } else if (plan.state === 'estimated_fit') {
    lines.push('Only with explicit spending approval, run from the reviewed base:',
      'gh workflow run pr-validation.yml -R '+repository+' --ref main -f pr_number='+pr+
      ' -f base_sha='+base+' -f head_sha='+head+' -f qualify_routing=true');
  } else {
    lines.push('No dispatch suggested. Resolve missing evidence or funding before a live attempt.');
  }
  return lines.join('\n');
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw Error('expected OWNER/REPO PR_NUMBER');
    console.log(describe(inspect(process.argv[2],process.argv[3])));
  } catch (error) {
    console.error('pilot inspection stopped: '+error.message);
    process.exitCode = 1;
  }
}

module.exports = {inspect, describe};
