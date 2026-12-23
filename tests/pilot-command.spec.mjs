import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {inspect, describe} from '../scripts/pilot.cjs';
import {createRequire} from 'node:module';

const repository = 'example/repo';
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const routing = createRequire(import.meta.url)('../reviewer/routing.json');

function fixture() {
  const issued = Math.floor(Date.now()/1000);
  return {schema:3, projection_informational:true, phase:'qualification_required',
    qualify_inline:false, blocked_reason:'qualification_required', issued_at:issued, expires_at:issued+86400,
    binding:{repository, pr:8, head, base, routing:{routing}},
    next_call_reserved_nanodollars:0, projected_nanodollars:8e9, estimated_nanodollars:1e9,
    policy:{repository,pr:8,pr_limit_nanodollars:2e9,daily_limit_nanodollars:5e9,
      pilot_remaining_nanodollars:2e9,pr_remaining_nanodollars:2e9,daily_remaining_nanodollars:3e9},
    qualification_estimate:{estimated_nanodollars:1e9,first_call_reserved_nanodollars:1e8,
      first_pass_calls:12,estimated_input_nanodollars:4e8,output_allowance_nanodollars:6e8}};
}

function responses(quote) {
  const data = execFileSync('python3', ['-c', `
import io, sys, json, zipfile
sys.path.insert(0, 'reviewer')
from quote import digest
q = json.load(sys.stdin)
q['id'] = digest(q)
out = io.BytesIO()
with zipfile.ZipFile(out, 'w') as z:
    z.writestr('quote.json', json.dumps(q))
sys.stdout.buffer.write(q['id'].encode()+out.getvalue())
`],{input:JSON.stringify(quote)});
  const id = data.subarray(0,64).toString();
  const pr = {number:8,state:'open',draft:false,base:{ref:'main',repo:{full_name:repository},sha:base},head:{sha:head}};
  const run = {id:7,path:'.github/workflows/pr-validation.yml',event:'workflow_dispatch',head_branch:'main',
    head_sha:base,repository:{full_name:repository},display_title:'pr validation #8 '+head+' '+base};
  const artifact = {name:'review-cost-block-8-'+head+'-'+id,id:5,expired:false,size_in_bytes:data.length-64};
  const paths = new Map([
    ['/pulls/8',pr],
    ['/actions/workflows/pr-validation.yml/runs?event=workflow_dispatch&branch=main&head_sha='+base+'&per_page=100',
      {workflow_runs:[run]}],
    ['/actions/runs/7/artifacts?per_page=100',{artifacts:[artifact]}],
    ['/actions/artifacts/5/zip',data.subarray(64)]
  ]);
  function get(path) {
    assert.ok(path.startsWith('repos/'+repository+'/'));
    const value = paths.get(path.slice(('repos/'+repository).length));
    assert.ok(value, 'unexpected API call '+path);
    return Buffer.isBuffer(value) ? value : JSON.stringify(value);
  }
  return {pr,run,artifact,get};
}

test('a complete matching estimate only prints a pinned dispatch for a human',()=>{
  const {get} = responses(fixture());
  const message = describe(inspect(repository,'8',get));
  assert.match(message,/12 first-pass calls/);
  assert.match(message,/Estimated input \$0\.4 plus up to \$0\.6/);
  assert.ok(message.includes('base_sha='+base+' -f head_sha='+head+' -f qualify_routing=true'));
});

test('do not suggest an unfunded dispatch or reuse a previous override or alternative model',()=>{
  for (const change of [
    q=>{q.policy.pilot_remaining_nanodollars--;},
    q=>{delete q.policy.pilot_remaining_nanodollars;},
    q=>{q.policy.spending_approval={run:'7'};},
    q=>{q.binding.routing.routing={roles:{security:'alternate'}};},
    q=>{q.qualification_estimate.first_call_reserved_nanodollars=0;}
  ]) {
    const quote=fixture();
    change(quote);
    assert.doesNotMatch(describe({quote,run:7}),/gh workflow run/);
  }
});

test('reject stale or untrusted evidence before recommending a dispatch',()=>{
  const f=responses(fixture());
  f.run.head_branch='other';
  assert.throws(()=>inspect(repository,'8',f.get),/no current hosted/);
  f.run.head_branch='main';
  f.artifact.expired=true;
  assert.throws(()=>inspect(repository,'8',f.get),/unexpired/);
  f.artifact.expired=false;
  assert.throws(()=>inspect(repository,'8',path=>{
    const data=f.get(path);
    if (path.endsWith('/zip')) f.pr.head.sha='d'.repeat(40);
    return data;
  }),/PR changed/);
  const old=fixture();
  old.issued_at-=86401;
  old.expires_at-=86401;
  assert.throws(()=>inspect(repository,'8',responses(old).get),/expired_or_invalid/);
  assert.throws(()=>inspect('../repo','8',f.get),/OWNER/);
});

test('prediction uncertainty stays distinct from authorization',()=>{
  const quote=fixture();
  quote.forecast={scenario:100000000, prediction:300000000, estimated_input_tokens:1200,
    training:8, calibration:19, radius:1000000001, holdout:2, within_dollar:1};
  quote.policy.pilot_remaining_nanodollars=1;
  const message=describe({quote,run:7});
  assert.match(message,/exceeds \$1/);
  assert.match(message,/1\/2/);
  assert.doesNotMatch(message,/gh workflow run/);
});
