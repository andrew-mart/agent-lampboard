import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { filesNamedIn } from '../server/document-paths.js';

/**
 * A home folder with these files in it, by their paths from it — a path in .git makes its folder a repository — and
 * what a document there leads to: each path found, with its file from the home folder.
 * @param {readonly string[]} files
 */
async function homeWith(files) {
  const home = tempDir('document-paths-');
  for (const file of files) {
    await mkdir(dirname(join(home, file)), { recursive: true });
    await writeFile(join(home, file), '');
  }
  return {
    /**
     * @param {string} document
     * @param {readonly string[]} paths
     * @param {readonly string[]} [folders] - those the document names by their whole paths, from the home folder
     */
    async leads(document, paths, folders = []) {
      const found = await filesNamedIn(join(home, document), { paths, folders: folders.map((folder) => join(home, folder)) }, { home });
      return Object.fromEntries(found.map(({ path, file }) => [path, file.slice(home.length + 1).replaceAll('\\', '/')]));
    },
  };
}

// A document in a project names its files from the project's top, or from a folder on the way to it: each is looked for
// from the document's own folder up; a path that leads to no file — words parted by a slash, a folder — is not told
test('A path in a document leads to the file it names from the document\'s folder or one above it', async () => {
  const { leads } = await homeWith(['shop/src/cart.ts', 'shop/docs/refunds.md', 'shop/docs/plans/checkout.md', 'shop/docs/plans/steps/first.md']);

  assert.deepEqual(await leads('shop/docs/plans/checkout.md', ['src/cart.ts', 'docs/refunds.md', 'steps/first.md', '../refunds.md', './steps/first.md', 'src\\cart.ts', 'and/or.md', 'shop/src']), {
    'src/cart.ts': 'shop/src/cart.ts',
    'docs/refunds.md': 'shop/docs/refunds.md',
    'steps/first.md': 'shop/docs/plans/steps/first.md',
    '../refunds.md': 'shop/docs/refunds.md',
    './steps/first.md': 'shop/docs/plans/steps/first.md',
    'src\\cart.ts': 'shop/src/cart.ts',
  });
});

// A review kept apart from the code names the repository once, by its whole path, and its files from there: they are
// looked for in every folder named so. A file named so is no folder to count a path from, a folder not there has none,
// and a file by the document itself is its own
test('A path in a document leads to the file it names from a folder the document names by its whole path', async () => {
  const { leads } = await homeWith(['code/shop/src/cart.ts', 'code/shop/notes/totals.md', 'code/shop/docs/plan.md', 'code/shop/docs/README.md', 'papers/review/brief.md', 'papers/review/notes/totals.md']);

  assert.deepEqual(await leads('papers/review/brief.md', ['src/cart.ts', 'notes/totals.md', '../README.md'], ['code/shop/docs/plan.md', 'code/gone', 'code/shop']), {
    'src/cart.ts': 'code/shop/src/cart.ts',
    'notes/totals.md': 'papers/review/notes/totals.md',
  });
});

// The papers of a review lie next to the repository, and may not name it: a file is looked for in the folders beside
// the document too, those nearest to it first. What the home folder holds is not beside it — everything is there — nor
// is what is installed, built or hidden
test('A path in a document leads to the file it names from a folder beside it, the nearest first', async () => {
  const { leads } = await homeWith([
    'work/review/papers/brief.md',
    'work/review/repo/src/cart.ts',
    'work/review/.cache/src/hidden.ts',
    'work/review/node_modules/src/installed.ts',
    'work/shop/src/cart.ts',
    'work/shop/src/orders.ts',
    'letters/src/stray.ts',
  ]);

  assert.deepEqual(await leads('work/review/papers/brief.md', ['src/cart.ts', 'src/orders.ts', 'src/stray.ts', 'src/hidden.ts', 'src/installed.ts']), {
    'src/cart.ts': 'work/review/repo/src/cart.ts',
    'src/orders.ts': 'work/shop/src/orders.ts',
  });
});

// A document in a repository speaks of the repository: a file gone from it is not looked for in another project beside
// it, which has one by the same path. A workspace kept as a repository around several lets them speak of each other
test('A path in a document of a repository leads nowhere out of it, but to another in the same workspace', async () => {
  const { leads } = await homeWith([
    'code/shop/.git/HEAD',
    'code/shop/docs/plan.md',
    'code/shop/apps/web/main.ts',
    'code/shop-old/src/cart.ts',
    'office/.git/HEAD',
    'office/site/.git/HEAD',
    'office/site/docs/plan.md',
    'office/billing/.git/HEAD',
    'office/billing/src/invoice.ts',
  ]);

  assert.deepEqual(
    { alone: await leads('code/shop/docs/plan.md', ['src/cart.ts', 'web/main.ts']), workspace: await leads('office/site/docs/plan.md', ['src/invoice.ts']) },
    { alone: { 'web/main.ts': 'code/shop/apps/web/main.ts' }, workspace: { 'src/invoice.ts': 'office/billing/src/invoice.ts' } },
  );
});

// Copies of one repository lie beside the document — a branch in a worktree of its own — with most files in each: the
// one that has the most of the document's files is the one it speaks of, and its paths lead there together; copies
// alike, to the one the others are named after
test('A path in a document leads to the copy beside it that has the most of the files the document names', async () => {
  const { leads } = await homeWith([
    'team/notes/refunds.md',
    'team/shop/src/cart.ts',
    'team/shop/src/orders.ts',
    'team/shop-refunds/src/cart.ts',
    'team/shop-refunds/src/orders.ts',
    'team/shop-refunds/src/refunds.ts',
  ]);

  assert.deepEqual(
    { branch: await leads('team/notes/refunds.md', ['src/cart.ts', 'src/orders.ts', 'src/refunds.ts']), alike: await leads('team/notes/refunds.md', ['src/cart.ts', 'src/orders.ts']) },
    {
      branch: { 'src/cart.ts': 'team/shop-refunds/src/cart.ts', 'src/orders.ts': 'team/shop-refunds/src/orders.ts', 'src/refunds.ts': 'team/shop-refunds/src/refunds.ts' },
      alike: { 'src/cart.ts': 'team/shop/src/cart.ts', 'src/orders.ts': 'team/shop/src/orders.ts' },
    },
  );
});

// Projects with nothing in common may each have a file by one path — deploy/production.yml: there is no telling which is
// meant, and the path leads nowhere rather than to any of them, unless the document names more of one's files
test('A path in a document leads nowhere when unrelated folders beside it have the file alike', async () => {
  const { leads } = await homeWith(['office/notes/release.md', 'office/billing/deploy/production.yml', 'office/billing/src/invoice.ts', 'office/mailer/deploy/production.yml']);

  assert.deepEqual(
    { alike: await leads('office/notes/release.md', ['deploy/production.yml']), told: await leads('office/notes/release.md', ['deploy/production.yml', 'src/invoice.ts']) },
    { alike: {}, told: { 'deploy/production.yml': 'office/billing/deploy/production.yml', 'src/invoice.ts': 'office/billing/src/invoice.ts' } },
  );
});
