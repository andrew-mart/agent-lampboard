import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRewindReply, rewindMessage } from '../public/model/rewind.js';

test('parseRewindReply_Should_TellTheMessageThatIsBack_WhereThereIsOne', () => {
  assert.deepEqual([{ ok: true, prompt: 'Now test it' }, { ok: true }].map(parseRewindReply), [{ ok: true, prompt: 'Now test it' }, { ok: true, prompt: undefined }]);
});

test('rewindMessage_Should_SayWhatHappenedAndWhatToDoNext', () => {
  /** @param {import('../public/model/rewind.js').RewindReply} reply */
  const said = (reply) => rewindMessage(reply, 'claude');

  assert.equal(said({ ok: true, prompt: 'Now test it' }), 'Rewound. The message is back in the box — edit it and send.');
  assert.equal(said({ ok: true, prompt: undefined }), 'Rewound.');
  assert.equal(said({ ok: false, error: 'busy' }), 'Claude is working — press Stop or wait, then rewind.');
  assert.equal(said({ ok: false, error: 'no-code-changes' }), 'This message has no code changes to restore.');
  assert.equal(said({ ok: false, error: 'box-not-cleared' }), 'The terminal’s box holds words that could not be cleared — clear them there, then rewind.');
  assert.equal(said({ ok: false, error: 'menu-not-shown' }), 'The rewind menu did not open — rewind in the terminal.');
  assert.equal(said({ ok: false, error: 'option-not-found' }), 'The terminal does not offer this choice for this message.');
  assert.equal(said({ ok: false, error: 'not-finished' }), 'The rewind did not finish — check the terminal.');
});
