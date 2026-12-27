/** Until the end of the test the home folder is this one. @param {import('node:test').TestContext} t @param {string} folder */
export function haveHomeAt(t, folder) {
  for (const name of ['USERPROFILE', 'HOME']) {
    const before = process.env[name];
    process.env[name] = folder;
    t.after(() => {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    });
  }
}
