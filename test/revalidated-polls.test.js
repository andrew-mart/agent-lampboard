import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revalidatedPoll } from '../public/view/revalidated-polls.js';

/**
 * A viewer that gives these replies in turn — an error for a request that fails — and the tags it was asked with.
 * @param {(Response | Error)[]} replies
 */
function viewerGiving(replies) {
  /** @type {(string | null)[]} */
  const askedWith = [];
  globalThis.fetch = async (_address, init) => {
    askedWith.push(new Headers(init?.headers).get('if-none-match'));
    const reply = replies.shift();
    if (reply === undefined || reply instanceof Error) throw reply ?? new Error('no more replies');
    return reply;
  };
  return askedWith;
}
// the tag in the viewer's own header: Cloudflare does not pass ETag on to Safari
/** @param {unknown} json @param {string} tag */
const tagged = (json, tag) => Response.json(json, { headers: { 'X-Viewer-Tag': tag } });
/** As Chrome has it: it comes with no body, and yet has one to read. */
const unchanged = () => Object.defineProperty(new Response(null, { status: 304 }), 'body', { value: new ReadableStream() });
/** What the poll makes of a reply here: another object each time it reads one. @param {unknown} json */
const read = (json) => ({ read: json });

// A poll is asked with the tag of the last reply — Safari does not ask so itself for a page's fetch, and loaded the whole
// reply every few seconds — and what an unchanged one told, 304 with no body, stays as it was read
test('A reply is asked for with the tag of the last one, and an unchanged one, which comes with no body, gives the very same value', async () => {
  const askedWith = viewerGiving([tagged('one', 'W/"a"'), unchanged(), tagged('two', 'W/"b"'), unchanged()]);
  const poll = revalidatedPoll('/api/herdr', read);

  const got = [await poll(), await poll(), await poll(), await poll()];

  assert.deepEqual(got, [{ read: 'one' }, { read: 'one' }, { read: 'two' }, { read: 'two' }]);
  assert.deepEqual([got[1] === got[0], got[3] === got[2]], [true, true]);
  assert.deepEqual(askedWith, [null, 'W/"a"', 'W/"a"', 'W/"b"']);
});

test('A reply whose tag was dropped on the way, sent whole each time, gives the very same value while it is the same', async () => {
  const askedWith = viewerGiving([Response.json('one'), Response.json('one'), Response.json('two')]);
  const poll = revalidatedPoll('/api/herdr', read);

  const [first, again, other] = [await poll(), await poll(), await poll()];

  assert.deepEqual([first === again, other, askedWith], [true, { read: 'two' }, [null, null, null]]);
});

test('A poll with no answer gives nothing, and goes on from the reply it had', async () => {
  const page = '<!doctype html><title>Log in</title>';
  const askedWith = viewerGiving([tagged('one', 'W/"a"'), new Error('out of reach'), new Response(page), Response.json({ error: 'bad gateway' }, { status: 502 }), unchanged()]);
  const poll = revalidatedPoll('/api/herdr', read);

  const got = [await poll(), await poll(), await poll(), await poll(), await poll()];

  assert.deepEqual(got, [{ read: 'one' }, undefined, undefined, undefined, { read: 'one' }]);
  assert.deepEqual(askedWith, [null, 'W/"a"', 'W/"a"', 'W/"a"', 'W/"a"']);
});
