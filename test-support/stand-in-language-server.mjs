// A language server's stand-in: it speaks the protocol over its input and output as a real one does, and knows of a name
// only the line "class <name>" in the files it was given. Told to read projects, it says at once that it is ready, tells
// of the first project, and of the second once there is a file named "read" in its folder. Asked where Slow is used, it
// never answers; asked where Broken is, it ends.
import { existsSync } from 'node:fs';
import { setInterval } from 'node:timers';

const texts = new Map();
let unread = Buffer.alloc(0);
const send = (message) => {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
};
const project = (ProjectId) => send({ method: 'workspace/projectConfigurationTelemetry', params: { ProjectId } });
const wordAt = ({ textDocument, position }) => /^\w+/.exec(texts.get(textDocument.uri).split('\n')[position.line].slice(position.character))?.[0];
const linesWith = (pattern) => [...texts].flatMap(([uri, text]) => text.split('\n').flatMap((line, index) => (pattern.test(line) ? [{ uri, range: { start: { line: index, character: 0 }, end: { line: index, character: 1 } } }] : [])));

const answers = {
  initialize: () => ({ capabilities: {} }),
  shutdown: () => null,
  'textDocument/definition': (params) => {
    if (wordAt(params) === 'Broken') process.exit(3);
    return linesWith(new RegExp(`class ${wordAt(params)}\\b`));
  },
  'textDocument/references': (params) => (wordAt(params) === 'Slow' ? undefined : linesWith(new RegExp(`(?<!class )\\b${wordAt(params)}\\b`))),
};
const told = {
  exit: () => process.exit(0),
  'solution/open': () => {
    send({ method: 'workspace/projectInitializationComplete' });
    project('one');
    const waiting = setInterval(() => {
      if (!existsSync('read')) return;
      clearInterval(waiting);
      project('two');
    }, 10);
  },
  'textDocument/didOpen': ({ textDocument }) => texts.set(textDocument.uri, textDocument.text),
  'textDocument/didChange': ({ textDocument, contentChanges }) => texts.set(textDocument.uri, contentChanges[0].text),
  'textDocument/didClose': ({ textDocument }) => texts.delete(textDocument.uri),
};

process.stdin.on('data', (chunk) => {
  unread = Buffer.concat([unread, chunk]);
  for (;;) {
    const head = unread.indexOf('\r\n\r\n');
    const length = Number(/Content-Length: (\d+)/.exec(unread.toString('latin1', 0, Math.max(0, head)))?.[1]);
    if (head < 0 || unread.length < head + 4 + length) return;
    const { id, method, params } = JSON.parse(unread.toString('utf8', head + 4, head + 4 + length));
    unread = unread.subarray(head + 4 + length);
    if (id === undefined) told[method]?.(params);
    else {
      const result = answers[method]?.(params);
      if (result !== undefined) send({ id, result });
    }
  }
});
process.stdin.on('end', () => process.exit(0));
