const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const roles = ['background', 'surface', 'surfaceAlt', 'sidebar', 'text', 'mutedText', 'border', 'accent', 'accentSurface', 'onAccent'];
const packages = [
  ['liquid-glass-light', 'app.astermail.liquid-glass-light', 'Liquid Glass Light', 'light'],
  ['liquid-glass-dark', 'app.astermail.liquid-glass-dark', 'Liquid Glass Dark', 'dark'],
];

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(pair => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(colors, a, b) {
  const x = luminance(colors[a]), y = luminance(colors[b]);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

for (const [directory, id, name, base] of packages) {
  test(`${name} is a valid ${base} Liquid Glass palette`, () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, directory, 'module.json'), 'utf8'));
    assert.deepEqual(Object.keys(manifest), ['apiVersion', 'id', 'version', 'type', 'name', 'files', 'permissions', 'palette']);
    assert.equal(manifest.apiVersion, 1);
    assert.equal(manifest.id, id);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.type, 'theme');
    assert.equal(manifest.name, name);
    assert.deepEqual(manifest.files, []);
    assert.deepEqual(manifest.permissions, []);
    assert.equal(manifest.palette.base, base);
    assert.deepEqual(Object.keys(manifest.palette.colors), roles);
    for (const role of roles) assert.match(manifest.palette.colors[role], /^#[0-9a-f]{6}$/);
    for (const surface of ['background', 'surface', 'surfaceAlt', 'sidebar', 'accentSurface']) {
      for (const role of ['text', 'mutedText', 'accent']) {
        assert.ok(contrast(manifest.palette.colors, role, surface) >= 4.5, `${role} on ${surface}`);
        assert.equal(luminance(manifest.palette.colors.text) > luminance(manifest.palette.colors[surface]), base === 'dark');
      }
    }
    assert.ok(contrast(manifest.palette.colors, 'onAccent', 'accent') >= 4.5);
  });
}

test('Liquid Glass palettes are listed as pinned catalog entries', () => {
  const { pinnedFiles, verifyEntry } = require('../scripts/catalog.cjs');
  const { modules } = require('../catalog.json');
  for (const [, id] of packages) {
    const entry = modules.find(item => item.id === id);
    const files = pinnedFiles(entry);
    assert.equal(verifyEntry(entry, files), true);
    assert.throws(() => verifyEntry({ ...entry, host: { ...entry.host, features: [] } }, files));
  }
});
