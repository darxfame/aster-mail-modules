const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../scripts/catalog.cjs');
const manifest = require('../ktalk/module.json');
const files = () => new Map(['module.json', ...manifest.files].map(file => [file, fs.readFileSync(path.join(__dirname, '../ktalk', file))]));
function entry() {
  return { id: manifest.id, name: manifest.name, version: manifest.version, source: { repository: 'https://github.com/darxfame/aster-mail-modules', directory: 'ktalk', commit: 'a'.repeat(40) }, sha256: C.fingerprint(files()), permissions: manifest.permissions, networkOrigins: manifest.networkOrigins, networkHeaders: manifest.networkHeaders, optionalOrigins: manifest.optionalOrigins, meetingLinks: manifest.meetingLinks, authentication: manifest.authentication, host: { apiVersion: 1, features: ['meeting.launch', 'auth.session', 'auth.start-origin', 'auth.identity-redirects', 'rpc.error-details', 'network.origin-grants', 'settings.migrations'] } };
}
test('catalog requires immutable commits, SHA-256, unique entries, declared scopes and no unknown fields', () => {
  assert.equal(C.validateCatalog({ schemaVersion: 1, modules: [entry()] }).modules.length, 1);
  for (const change of [{ source: { ...entry().source, commit: 'main' } }, { source: { ...entry().source, directory: '../ktalk' } }, { sha256: 'not-a-digest' }, { permissions: ['sendMail'] }, { authToken: 'never-publish' }, { networkOrigins: ['https://*.ktalk.ru'] }]) assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...entry(), ...change }] }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [entry(), entry()] }));
});
test('catalog verification rejects modified resources, permissions, identity origins and manifest versions', () => {
  assert.equal(C.verifyEntry(entry(), files()), true);
  assert.throws(() => C.verifyEntry(entry(), files(), { features: [], fromFiles() {} }));
  const modified = files(); modified.set('core.js', Buffer.from('changed'));
  assert.throws(() => C.verifyEntry(entry(), modified));
  assert.throws(() => C.verifyEntry({ ...entry(), permissions: entry().permissions.filter(item => item !== 'storage') }, files()));
  assert.throws(() => C.verifyEntry({ ...entry(), version: '99.0.0' }, files()));
  assert.throws(() => C.verifyEntry({ ...entry(), authentication: { ...entry().authentication, identityOrigins: ['https://evil.test'] } }, files()));
});

test('published package uses the common browser-token contract without a provider-specific host adapter', () => {
  assert.equal(manifest.authentication.type, 'browser-token');
  assert.deepEqual(manifest.authentication.capture.tokenPath, ['data', 'token']);
  assert.equal(manifest.authentication.authorization.scheme, 'Session');
});


test('central sign-in declares a supported feature and an exact approved start origin', () => {
  const current = entry();
  assert.equal(current.authentication.startOrigin, 'https://app.ktalk.ru');
  const noFeature = { ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'auth.start-origin') } };
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [noFeature] }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, authentication: { ...current.authentication, startOrigin: 'https://unapproved.example.test' } }] }));
});


test('corporate identity redirects require an explicit declaration and compatible host feature', () => {
  const current = entry(); assert.equal(current.authentication.identityRedirects, true);
  for (const identityRedirects of ['true', 1, null]) assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, authentication: { ...current.authentication, identityRedirects } }] }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'auth.identity-redirects') } }] }));
});

test('Jira package declares notifications, optional Atlassian and custom origins and day views with matching host features', () => {
  const jira = require('../jira/module.json');
  const jiraFiles = () => new Map(['module.json', ...jira.files].map(file => [file, fs.readFileSync(path.join(__dirname, '../jira', file))]));
  const current = { id: jira.id, name: jira.name, version: jira.version, source: { repository: 'https://github.com/darxfame/aster-mail-modules', directory: 'jira', commit: 'a'.repeat(40) }, sha256: C.fingerprint(jiraFiles()), permissions: jira.permissions, networkOrigins: jira.networkOrigins, networkHeaders: [], optionalOrigins: jira.optionalOrigins, host: { apiVersion: 1, features: ['rpc.error-details', 'network.origin-grants', 'settings.migrations', 'day.views', 'notifications.show', 'network.basic-auth', 'network.origin-grants-any', 'mail.draft', 'workspace.views'] } };
  assert.equal(C.verifyEntry(current, jiraFiles()), true);
  assert.deepEqual(jira.optionalOrigins, [{ domain: 'atlassian.net', includeSubdomains: true }, { domain: '*', includeSubdomains: true }]);
  assert.deepEqual(jira.views.map(view => view.slot).sort(), ['day', 'panel', 'workspace']);
  assert.deepEqual(jira.views.find(view => view.slot === 'workspace').file, 'day.html');
  assert.throws(() => C.verifyEntry(current, jiraFiles(), { features: current.host.features.filter(value => value !== 'workspace.views'), fromFiles() {} }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'notifications.show') } }] }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'network.origin-grants-any') } }] }));
  assert.throws(() => C.validateCatalog({ schemaVersion: 1, modules: [{ ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'mail.draft') } }] }));
  assert.throws(() => C.verifyEntry({ ...current, host: { ...current.host, features: current.host.features.filter(value => value !== 'settings.migrations') } }, jiraFiles()));
});
