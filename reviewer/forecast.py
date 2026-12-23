"""Advisory Ergo forecasts. This module cannot authorize spending or choose a review plan."""
import json
import math
import zipfile

DOLLAR = 1_000_000_000  # nanodollars
TRAINING = 8
CALIBRATION = 19
MAX_ROWS = 512
MAX_HISTORY = 512 * 1024  # 512 KiB
HISTORY = 'forecast.json'


def history(directory):
    checkpoint = directory / 'previous-ledger.zip'
    if not checkpoint.is_file():
        return []
    with zipfile.ZipFile(checkpoint) as z:
        if HISTORY not in z.namelist():
            return []
        if z.namelist().count(HISTORY) != 1 or z.getinfo(HISTORY).file_size > MAX_HISTORY:
            raise ValueError('invalid forecast archive')
        rows = json.loads(z.read(HISTORY))
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        raise ValueError('invalid forecast history')
    seen = set()
    for row in rows:
        if (not isinstance(row, dict) or not isinstance(row.get('regime'), str) or len(row['regime']) != 64
                or type(row.get('pr')) is not int or row['pr'] < 1
                or any(type(row.get(k)) is not int or row[k] < 0 for k in ('scenario', 'prediction'))
                or row.get('outcome') not in ('complete', 'incomplete', 'unsettled')
                or (row['outcome'] == 'unsettled' and row.get('actual') is not None)
                or (row['outcome'] != 'unsettled' and (type(row.get('actual')) is not int or row['actual'] < 0))):
            raise ValueError('invalid forecast receipt')
        identity = row['regime'], row['pr']
        if identity in seen:
            raise ValueError('duplicate forecast group')
        seen.add(identity)
    return rows


def estimate(quote, strategy, rows):
    from quote import digest
    binding = quote['binding']
    route = binding['routing']
    if set(route['routing']['roles'].values()) != {'amazon_ergo'}:
        return None
    model = route['models']['amazon_ergo']
    if model['model_id'] != 'us.amazon.ergo-1.0':
        return None
    plan = quote['review_sizing'][strategy]
    cold = quote['phase'] == 'qualification_required'
    calls = plan['first_pass_calls']
    qualification = quote.get('qualification_estimate', {})
    if cold and 'first_pass_calls' not in qualification:
        return None
    if not calls and not cold:
        return None
    # Historical Ergo prompt replay suggested roughly 3.1 bytes per input token.
    # Keep framing in the estimate. The full byte and output limits still gate calls.
    units = plan['fresh_input_units'] * len(plan['review_roles'])
    if cold:
        units += qualification['first_pass_input_units']
        calls += qualification['first_pass_calls']
    tokens = math.ceil(units * 10 / 31)
    prices = model['pricing']
    scenario = (tokens * prices['input_nanodollars']
                + calls * min(1024, model['review_output_tokens']) * prices['output_nanodollars'])
    regime = digest(['ergo-v1', binding['repository'], quote['routing_evidence']['key'],
                     binding['pricing'], quote['phase'], strategy])
    # Freeze the oldest training cohort. Never fit or calibrate on this PR.
    peers = [r for r in rows if r['regime'] == regime and r['pr'] != binding['pr']]
    settled = [r for r in peers if r['outcome'] != 'unsettled']
    result = dict(regime=regime, strategy=strategy, estimated_input_tokens=tokens,
                  first_pass_calls=calls, scenario=scenario, prediction=scenario,
                  training=min(len(settled), TRAINING), calibration=0, radius=None,
                  holdout=0, within_dollar=0, pending=len(peers)-len(settled))
    if len(settled) < TRAINING:
        return result
    # The whole-attempt ratio includes verification, retries and stopped runs.
    train = settled[:TRAINING]
    total = sum(r['scenario'] for r in train)
    if not total:
        return result
    result['prediction'] = round(scenario * sum(r['actual'] for r in train) / total)
    residuals = [abs(r['prediction']-r['actual']) for r in settled[TRAINING:]]
    calibration = sorted(residuals[:CALIBRATION])
    result['calibration'] = len(calibration)
    rank = (95*(len(calibration)+1)+99)//100
    if rank <= len(calibration) and not result['pending']:
        test = residuals[CALIBRATION:]
        result.update(radius=calibration[rank-1], holdout=len(test),
                      within_dollar=sum(error <= DOLLAR for error in test))
    return result


def record(directory, closing):
    """Carry aggregate PR receipts in the existing sealed checkpoint, including interruptions."""
    rows = history(directory)
    source = directory/'preflight.json'
    if not source.is_file():
        return rows
    preflight = json.loads(source.read_text())
    quote = preflight.get('quote') or {}
    forecast = quote.get('forecast')
    if not forecast or preflight.get('blocked_reason') or quote.get('blocked_reason'):
        return rows
    previous = {c['id'] for c in preflight['budget']['calls']}
    calls = [c for c in closing['calls'] if c['id'] not in previous]
    pr = quote['binding']['pr']
    if not calls or any(r['regime'] == forecast['regime'] and r['pr'] == pr for r in rows):
        return rows
    report_file = directory/'report.json'
    report = json.loads(report_file.read_text()) if report_file.is_file() else {}
    outcome = 'complete' if report.get('complete') is True and not report.get('blocked_reason') else 'incomplete'
    if any(c['actual_usd'] is None or not (c.get('metrics') or {}).get('usage') for c in calls):
        outcome, actual = 'unsettled', None
    else:
        actual = sum(round(c['actual_usd'] * DOLLAR) for c in calls)
    # Never slide a cohort after fitting. Stop sampling a full checkpoint.
    if len(rows) < MAX_ROWS:
        rows.append(dict(regime=forecast['regime'], pr=pr, scenario=forecast['scenario'],
                         prediction=forecast['prediction'], outcome=outcome, actual=actual))
    return rows


def save(directory, closing):
    try:
        rows = record(directory, closing)
        (directory/'recovery'/HISTORY).write_text(json.dumps(rows)+'\n')
    except (OSError, TypeError, KeyError, ValueError, OverflowError, zipfile.BadZipFile) as error:
        print('forecast history unavailable:', type(error).__name__)
