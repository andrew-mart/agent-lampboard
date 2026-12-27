import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verbatim } from '../server/powershell.js';

// Anyone may have named a file so, and the script that opens it has its path in it
test('A text put into a PowerShell script stays one text, whatever quotes are in it', () => {
  const texts = {
    "D:\\Ann's\\todo.md": "'D:\\Ann''s\\todo.md'",
    'D:\\Ann’s\\todo.md': "'D:\\Ann’’s\\todo.md'",
    'a’; calc; ‘.png': "'a’’; calc; ‘‘.png'",
    '‚low‛': "'‚‚low‛‛'",
    '"plain" “curly” $env:PATH `': "'\"plain\" “curly” $env:PATH `'",
  };

  assert.deepEqual(Object.keys(texts).map(verbatim), Object.values(texts));
});
