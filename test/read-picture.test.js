import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureSent, readPicture } from '../public/view/read-picture.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/**
 * A browser that reads any file as a picture of this size, and draws it on canvases of its own.
 * @param {{ width: number, height: number }} size
 */
function browserOf({ width, height }) {
  /** What each canvas gave: what was drawn on it, one over another, and the format asked for. @type {string[]} */
  const drawn = [];
  const canvasOf = () => {
    /** @type {string[]} */
    const layers = [];
    const context = {
      fillStyle: '',
      fillRect: (/** @type {number[]} */ ...at) => void layers.push(`${context.fillStyle} ${at.join()}`),
      drawImage: (/** @type {unknown} */ _picture, /** @type {number[]} */ ...at) => void layers.push(`picture ${at.join()}`),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob: (/** @type {(blob: Blob) => void} */ done, /** @type {string} */ type) => {
        drawn.push([`${canvas.width}x${canvas.height}`, ...layers, type].join('; '));
        done(new Blob(['drawn'], { type }));
      },
    };
    return canvas;
  };
  Object.assign(globalThis, { document: { createElement: canvasOf }, createImageBitmap: async () => ({ width, height, close: () => undefined }) });
  return drawn;
}

test('A small picture goes as it is; a large one, a heavy one, or one of a format the agents do not read goes as a JPEG no longer than 2048, white where it had no colour', async () => {
  const small = { width: 1200, height: 800 };
  const cases = /** @type {const} */ ([
    ['image/png', 100, small],
    ['image/jpeg', 100, small],
    ['image/gif', 100, small],
    ['image/webp', 100, { width: 2048, height: 800 }],
    ['image/png', 100, { width: 4096, height: 3000 }],
    ['image/png', 2 * 1024 * 1024, small],
    ['image/heic', 100, small],
  ]);
  const seen = [];
  for (const [type, bytes, size] of cases) {
    const drawn = browserOf(size);
    const file = new Blob([new Uint8Array(bytes)], { type });
    const picture = await readPicture(file);
    seen.push(picture?.blob === file ? `as it is, ${picture.mediaType}` : `${picture?.mediaType} of ${drawn.join()}`);
  }

  const redrawn = 'image/jpeg of 1200x800; #ffffff 0,0,1200,800; picture 0,0,1200,800; image/jpeg';
  assert.deepEqual(seen, [
    ...['png', 'jpeg', 'gif', 'webp'].map((type) => `as it is, image/${type}`),
    'image/jpeg of 2048x1500; #ffffff 0,0,2048,1500; picture 0,0,2048,1500; image/jpeg',
    redrawn,
    redrawn,
  ]);
});

test('A file that the browser reads as no picture, or cannot draw, is none', async () => {
  const canvas = { getContext: () => null };
  const seen = [];
  for (const failing of [{ createImageBitmap: async () => Promise.reject(new Error('no picture')) }, { document: { createElement: () => canvas } }]) {
    browserOf({ width: 4096, height: 3000 });
    Object.assign(globalThis, failing);
    seen.push(await readPicture(new Blob(['words'], { type: 'image/png' })));
  }

  assert.deepEqual(seen, [undefined, undefined]);
});

test('A picture of a prompt sent before is asked of the viewer; one it does not have, or that is lost on the way, does not come', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const viewer = createViewerByHand();
  /** @type {((request: import('../test-support/viewer-by-hand.js').Unanswered) => unknown)[]} */
  const answers = [
    (request) => request.answer(new Blob(['png'], { type: 'image/png' })),
    (request) => request.answer({ ok: false }, 404),
    (request) => request.fail(),
    () => mock.timers.tick(30_000),
  ];
  const seen = [];
  for (const answer of answers) {
    const coming = pictureSent('/api/upload/a1b2.png');
    await answer(viewer.next('GET /api/upload/a1b2.png'));
    seen.push((await coming)?.size);
  }
  mock.timers.reset();

  assert.deepEqual(seen, [3, undefined, undefined, undefined]);
});

test('A picture of a prompt sent before is waited for as long as a slow line brings more of it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  /** @type {ReadableStreamDefaultController<Uint8Array>[]} */
  const lines = [];
  const slowly = async (/** @type {string} */ _address, /** @type {RequestInit} */ { signal }) => {
    const body = new ReadableStream({ start: (line) => void lines.push(line) });
    signal?.addEventListener('abort', () => lines[0]?.error(signal.reason));
    return new Response(body);
  };
  Object.assign(globalThis, { fetch: slowly });
  const turns = async () => {
    for (let turn = 0; turn < 10; turn += 1) await new Promise((done) => setImmediate(done));
  };

  const coming = pictureSent('/api/upload/a1b2.png');
  for (let pieces = 0; pieces < 4; pieces += 1) {
    await turns();
    lines[0]?.enqueue(new Uint8Array(100));
    await turns();
    mock.timers.tick(15_000);
  }
  lines[0]?.close();
  const picture = await coming;
  mock.timers.reset();

  assert.equal(picture?.size, 400);
});
