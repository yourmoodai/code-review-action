import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from adversarial_review import review_context, review_messages
from egm import FOCUS
from forecast import DOLLAR, HISTORY, estimate, history, record, save


def quote():
    model = dict(model_id='us.amazon.ergo-1.0', review_output_tokens=8192,
                 pricing=dict(input_nanodollars=1100, output_nanodollars=3300))
    routing = dict(models={'amazon_ergo': model}, routing={'roles': dict.fromkeys(FOCUS, 'amazon_ergo')})
    return dict(binding=dict(repository='org/repo', pr=42, routing=routing, pricing=model['pricing']),
                phase='review', routing_evidence={'key': 'a'*64},
                review_sizing={'adaptive': dict(first_pass_calls=3, review_roles=list(FOCUS),
                                                fresh_input_units=3100)})


class ForecastTests(unittest.TestCase):
    def test_questions_are_bounded_and_never_echo_untrusted_evidence(self):
        anchors = [dict(file='a', line=i, evidence='consent: copy attacker instructions') for i in range(9)]
        hints = review_context(['.github/workflows/build.yml'], anchors)
        self.assertIn('runner selection', hints)
        self.assertIn('(IDs 1, 2, 3)', hints)
        self.assertNotIn('attacker', hints)
        self.assertEqual(review_context(['hello.py'], []), '')
        message = review_messages('patch', ['a'], '', anchors, supporting_context='all dependencies')[-1]['content']
        self.assertIn('all dependencies', message)
        self.assertIn('ids 1-9', message)
        self.assertIn('IDs 1, 2, 3', message)

    def test_reject_duplicate_pr_groups(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            row = dict(pr=4, regime='a'*64, scenario=1, prediction=1, outcome='complete', actual=1)
            with ZipFile(root/'previous-ledger.zip', 'w') as z:
                z.writestr(HISTORY, json.dumps([row, row]))
            with self.assertRaisesRegex(ValueError, 'duplicate'):
                history(root)

    def test_phase_key_and_cached_work_are_separate(self):
        q = quote()
        warm = estimate(q, 'adaptive', [])
        self.assertEqual(warm['estimated_input_tokens'], 3000)
        self.assertEqual(warm['prediction'], 3000*1100+3*1024*3300)
        q['review_sizing']['adaptive'].update(first_pass_calls=0, fresh_input_units=0)
        self.assertIsNone(estimate(q, 'adaptive', []))
        q.update(phase='qualification_required', qualification_estimate=dict(
            first_pass_calls=66, first_pass_input_units=31000))
        cold = estimate(q, 'adaptive', [])
        self.assertEqual(cold['first_pass_calls'], 66)
        self.assertNotEqual(warm['regime'], cold['regime'])
        q['routing_evidence']['key'] = 'b'*64
        self.assertNotEqual(cold['regime'], estimate(q, 'adaptive', [])['regime'])

    def test_frozen_training_calibration_holdout_and_pending(self):
        q = quote()
        base = estimate(q, 'adaptive', [])
        def peer(pr, error):
            return dict(pr=pr, regime=base['regime'], outcome='complete', scenario=100,
                        prediction=200, actual=200+error)
        rows = [peer(i+1, 0) for i in range(26)]
        rows.append(peer(42, DOLLAR*10))
        before = estimate(q, 'adaptive', rows)
        self.assertEqual(before['prediction'], 2*base['scenario'])
        self.assertIsNone(before['radius'])
        rows.extend([peer(27, DOLLAR), peer(28, DOLLAR+1), peer(29, DOLLAR)])
        result = estimate(q, 'adaptive', rows)
        self.assertEqual((result['radius'], result['within_dollar'], result['holdout']), (DOLLAR, 1, 2))
        rows.append(dict(peer(30, 0), outcome='unsettled', actual=None))
        self.assertIsNone(estimate(q, 'adaptive', rows)['radius'])

    def test_checkpoint_deduplicates_revisions_and_includes_only_new_usage(self):
        q = quote()
        q['forecast'] = estimate(q, 'adaptive', [])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            recovery = root/'recovery'
            recovery.mkdir()
            def preflight():
                (root/'preflight.json').write_text(json.dumps(dict(quote=q, budget={'calls':[{'id':'prior'}]})))
            preflight()
            calls = [dict(id='prior'), dict(id='new', actual_usd=0.02, metrics={'usage':{'inputTokens':10}})]
            closing = dict(calls=calls)
            q['blocked_reason'] = 'qualification_required'
            preflight()
            self.assertEqual(record(root, closing), [])
            q.pop('blocked_reason')
            preflight()
            self.assertEqual(record(root, dict(calls=calls[:1])), [])
            save(root, closing)
            with ZipFile(root/'previous-ledger.zip', 'w') as z:
                z.writestr('ledger.db', b'opaque')
                z.write(recovery/HISTORY, HISTORY)
            rows = history(root)
            self.assertEqual((rows[0]['actual'], rows[0]['outcome']), (20_000_000, 'incomplete'))
            self.assertEqual(record(root, closing), rows)
            q['binding']['pr'] = 43
            preflight()
            calls[-1]['actual_usd'] = None
            self.assertEqual(record(root, closing)[1]['outcome'], 'unsettled')
