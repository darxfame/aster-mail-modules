const test = require('node:test');
const assert = require('node:assert/strict');
const { pinnedFiles, verifyEntry } = require('../scripts/catalog.cjs');
const { modules } = require('../catalog.json');

test('Northern Tide is pinned as a dark palette module without resources or permissions', () => {
  const entry = modules.find(item => item.id === 'app.astermail.northern-tide');
  const files = pinnedFiles(entry);
  const manifest = JSON.parse(files.get('module.json'));
  assert.deepEqual([...files.keys()], ['module.json']);
  assert.equal(manifest.type, 'theme');
  assert.equal(manifest.palette.base, 'dark');
  assert.deepEqual(manifest.permissions, []);
  assert.equal(verifyEntry(entry, files), true);
  assert.throws(() => verifyEntry({ ...entry, host: { ...entry.host, features: [] } }, files));
});
