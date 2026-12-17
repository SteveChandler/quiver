import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseFirstValueOrWinback } from './first-value.mts';

const base = { authenticated: true, optedIn: true, suppressed: false, priorPerk: 'none',
  paused: false, intent: 'forecast_check', verifiedIntent: true, matchedPublicBreak: true };

test('first action offers immediately without activity history, timezone or a best slot', () => {
  assert.deepEqual(chooseFirstValueOrWinback(base), { mode: 'offer_in_app_now', perk: 'one_break_alert' });
});
test('picks a useful perk by intent without needing a linked private break', () => {
  assert.deepEqual(chooseFirstValueOrWinback({ ...base, matchedPublicBreak: false }),
    { mode: 'offer_in_app_now', perk: 'local_surf_plan' });
  assert.deepEqual(chooseFirstValueOrWinback({ ...base, intent: 'session_log_submit' }),
    { mode: 'offer_in_app_now', perk: 'surf_log_template' });
});
test('state, consent, and provenance fail closed', () => {
  for (const change of [{ optedIn:false },{ authenticated:false },{ suppressed:true },{ paused:true },
    { priorPerk:'unknown' }, { verifiedIntent:false }, { intent:'app_open' }]) {
    assert.deepEqual(chooseFirstValueOrWinback({ ...base, ...change }), { mode:'hold' });
  }
});
test('existing perk routes only to a review candidate after weakening and observed local timing', () => {
  const later = { ...base, priorPerk:'exists', priorDays:4, recentDays:2, daysSince:4, bestSlot:'Mon 06:00' };
  assert.deepEqual(chooseFirstValueOrWinback(later), { mode:'review_winback', perk:'one_break_alert', slot:'Mon 06:00' });
  for (const change of [{ priorDays:3 }, { recentDays:3 }, { daysSince:3 }, { bestSlot:undefined }]) {
    assert.deepEqual(chooseFirstValueOrWinback({ ...later, ...change }), { mode:'hold' });
  }
});

test('a tide book requires an available, verified public-break source', () => {
  const x = { ...base, intent:'tide_check' };
  assert.equal(chooseFirstValueOrWinback(x).perk, 'local_surf_plan');
  assert.equal(chooseFirstValueOrWinback({ ...x, verifiedTideBookAvailable:true }).perk, 'tide_book');
  assert.equal(chooseFirstValueOrWinback({ ...x, verifiedTideBookAvailable:true, matchedPublicBreak:false }).perk,
    'local_surf_plan');
});
test('shows a badge only when the badge system confirms it was earned; never mints one', () => {
  const x = { ...base, intent:'session_log_submit' };
  assert.equal(chooseFirstValueOrWinback(x).perk, 'surf_log_template');
  assert.equal(chooseFirstValueOrWinback({ ...x, earnedSessionBadge:true }).perk, 'earned_session_badge');
});
