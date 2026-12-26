const test = require('node:test');
const assert = require('node:assert/strict');
const main = import('../jira/main.js');
const core = import('../jira/core.js');
const i18n = import('../jira/i18n.js');

const configured = {
  server: 'https://fictional-team.atlassian.net',
  email: 'fictional@example.test',
  token: 'fictional-api-token',
  boardId: 42,
  pointsField: 'customfield_10016',
  pointsPerDay: 8,
  notify: true
};
const sprint = { id: 7, state: 'active', name: 'Sprint 12', startDate: '2026-12-21T00:00:00.000Z', endDate: '2026-12-25T00:00:00.000Z' };
const issue = (key, points, category = 'new', summary = `Summary ${key}`, assignee = null) => ({
  key,
  fields: {
    summary,
    status: { name: category === 'done' ? 'Done' : category === 'new' ? 'To Do' : 'In Progress', statusCategory: { key: category } },
    ...(assignee ? { assignee } : {}),
    customfield_10016: points
  }
});
// The module reads the real date, so notification tests need a sprint that covers today.
const sprintAroundToday = () => {
  const day = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  return { ...sprint, startDate: new Date(day - 7 * 86400000).toISOString(), endDate: new Date(day + 7 * 86400000).toISOString() };
};
const issuesPage = (issues, total = issues.length) => ({ startAt: 0, maxResults: 20, total, issues });

async function fixture(network = () => ({}), initial = configured, options = {}) {
  let stored = structuredClone(initial), writes = [], requests = [], notifications = [], grants = [];
  const api = { async call(method, input) {
    if (method === 'storage.get') return structuredClone(stored);
    if (method === 'storage.set') { stored = structuredClone(input); writes.push(structuredClone(input)); return true; }
    if (method === 'network.request') { requests.push(structuredClone(input)); return network(input, stored, requests.length); }
    if (method === 'network.requestOrigin') { grants.push(input.origin); return options.grant === undefined ? { granted: true, origin: input.origin } : options.grant; }
    if (method === 'notifications.show') { notifications.push(input); return options.notified === undefined ? { shown: true } : options.notified; }
    if (method === 'ui.context') return { language: options.language || 'en', timeZone: options.timeZone || 'UTC', theme: 'light' };
    throw new Error(`Unexpected API: ${method}`);
  } };
  const { commands } = await (await main).activate(api);
  return { commands, api, requests, writes, notifications, grants, state: () => structuredClone(stored), setNetwork(fn) { network = fn; } };
}

test('settings are validated and normalized before any network request', async () => {
  for (const [input, code] of [
    [{ ...configured, server: 'http://fictional-team.atlassian.net' }, 'server'],
    [{ ...configured, server: 'http://jira.example.net' }, 'server'],
    [{ ...configured, server: 'https://jira' }, 'server'],
    [{ ...configured, server: 'https://10.0.0.1' }, 'server'],
    [{ ...configured, server: 'https://jira.example.net:8443' }, 'server'],
    [{ ...configured, server: 'https://*.example.net' }, 'server'],
    [{ ...configured, server: 'https://user@fictional-team.atlassian.net' }, 'server'],
    [{ ...configured, server: 'https://fictional-team.atlassian.net/path' }, 'server'],
    [{ ...configured, email: 'not-an-email' }, 'email'],
    [{ ...configured, email: 'a:b@example.test' }, 'email'],
    [{ ...configured, token: 'two words' }, 'token'],
    [{ ...configured, token: 'x'.repeat(4097) }, 'token'],
    [{ ...configured, boardId: '0' }, 'board'],
    [{ ...configured, boardId: 'abc' }, 'board'],
    [{ ...configured, pointsField: '__proto__' }, 'field'],
    [{ ...configured, pointsField: 'custom-field' }, 'field'],
    [{ ...configured, pointsPerDay: 0 }, 'points'],
    [{ ...configured, pointsPerDay: 101 }, 'points'],
    [{ ...configured, pointsPerDay: '8,555' }, 'points']
  ]) {
    const f = await fixture(() => assert.fail('Validation must not touch network'), {}, {});
    const result = await f.commands.save(input);
    assert.equal(result.error, code);
    assert.equal(f.requests.length, 0); assert.deepEqual(f.state(), {});
  }
});

test('a new server stages settings in memory until the topbar approval succeeds', async () => {
  const f = await fixture(() => assert.fail('No network until approved'), {}, { grant: { granted: false } });
  const saved = await f.commands.save({ ...configured, notify: false });
  assert.equal(saved.needsApproval, true); assert.equal(saved.pendingServer, configured.server);
  assert.equal(saved.hasToken, false); assert.deepEqual(f.state(), {});
  assert.doesNotMatch(JSON.stringify(saved), /fictional-api-token/);
  assert.equal((await f.commands.refresh()).error, 'pending');
  assert.equal((await f.commands.settings()).pendingServer, configured.server);
  const denied = await f.commands['approve-server']();
  assert.equal(denied.error, true); assert.equal(denied.code, 'approval'); assert.equal(denied.needsApproval, true);
  assert.match(denied.message, /not granted/);
  assert.deepEqual(f.state(), {}); assert.equal(f.grants.length, 1);
  f.api.call = (orig => async (method, input) => method === 'network.requestOrigin' ? (f.grants.push(input.origin), { granted: true, origin: input.origin }) : orig(method, input))(f.api.call);
  const approved = await f.commands['approve-server']();
  assert.equal(approved.saved, true); assert.equal(approved.pendingServer, '');
  assert.equal(approved.message, 'Jira server approved. Settings saved.');
  assert.equal(f.state().server, configured.server); assert.equal(f.state().token, configured.token); assert.equal(f.state().notify, false);
  assert.equal((await f.commands['approve-server']()).code, 'no-pending');
});

test('same-server save keeps the stored token, another server requires a new one', async () => {
  const f = await fixture(() => assert.fail('Save should not call Jira'));
  const kept = await f.commands.save({ ...configured, token: '', perDay: undefined, pointsPerDay: 6 });
  assert.equal(kept.saved, true); assert.equal(f.state().token, configured.token); assert.equal(f.state().pointsPerDay, 6);
  const missing = await f.commands.save({ ...configured, server: 'https://other-team.atlassian.net', token: '' });
  assert.equal(missing.error, 'token'); assert.equal(f.state().server, configured.server);
  const other = await f.commands.save({ ...configured, server: 'https://other-team.atlassian.net', token: 'other-fictional-token' });
  assert.equal(other.needsApproval, true); assert.equal(other.pendingServer, 'https://other-team.atlassian.net');
  assert.equal(f.state().server, configured.server); assert.equal(f.state().token, configured.apiToken || configured.token);
});

test('refresh makes read-only Basic auth GETs, chooses the latest active sprint and skips non-active entries', async () => {
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [{ ...sprint, id: 3, state: 'future', startDate: '2026-12-28T00:00:00.000Z' }, { ...sprint, id: 9, startDate: '2026-12-20T00:00:00.000Z' }, sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1', emailAddress: configured.email };
    assert.match(input.url, /\/rest\/agile\/1\.0\/sprint\/7\/issue\?fields=summary,status,assignee,customfield_10016&startAt=0&maxResults=20$/);
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'indeterminate', undefined, { accountId: 'fictional-acc-1' }), issue('ABC-3', 2, 'done')]);
  }, configured, { timeZone: 'UTC' });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(result.sprint.id, '7'); assert.equal(result.issues.length, 3);
  assert.deepEqual(result.issues.map(item => item.key), ['ABC-2', 'ABC-1', 'ABC-3']);
  assert.equal(result.analysis.donePoints, 2); assert.equal(result.analysis.remainingPoints, 8); assert.equal(result.analysis.totalPoints, 10);
  assert.deepEqual(f.requests.map(request => [request.method, request.basic]), f.requests.map(() => ['GET', { username: configured.email, password: configured.token }]));
  assert.ok(f.requests.every(request => Object.keys(request).sort().join() === 'basic,method,url'));
  assert.doesNotMatch(JSON.stringify(result), /fictional-api-token/);
});

test('a self-hosted Jira server uses bearer auth and needs no Atlassian email', async () => {
  const custom = { ...configured, server: 'https://jira.example.net', email: '' };
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { name: 'fictional-user', key: 'jira-user-1' };
    return issuesPage([issue('ABC-1', 3, 'new')]);
  }, custom);
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(result.sprint.id, '7');
  assert.deepEqual(f.requests.map(request => [request.method, request.bearer]), f.requests.map(() => ['GET', configured.token]));
  assert.ok(f.requests.every(request => Object.keys(request).sort().join() === 'bearer,method,url' && (request.url.startsWith('https://jira.example.net/rest/agile/1.0/') || request.url === 'https://jira.example.net/rest/api/2/myself')));
  const saved = await f.commands.save({ ...custom, email: 'ignored@example.test', token: '' });
  assert.equal(saved.saved, true); assert.equal(f.state().email, '');
  const cloud = await fixture(() => assert.fail('Save should not call Jira'));
  assert.equal((await cloud.commands.save({ ...configured, email: '' })).error, 'email');
  const { isCloudServer, serverOrigin } = await core;
  assert.equal(serverOrigin('jira.example.net'), 'https://jira.example.net');
  assert.equal(isCloudServer('https://jira.example.net'), false);
  assert.equal(isCloudServer('https://fictional-team.atlassian.net'), true);
});

test('pagination stops at caps, flags truncation and deduplicates keys', async () => {
  const first = Array.from({ length: 20 }, (_, i) => issue(`P-${i + 1}`, 1));
  const second = Array.from({ length: 20 }, (_, i) => issue(`P-${i + 1 === 1 ? 2 : i + 21}`, 1));
  const third = Array.from({ length: 20 }, (_, i) => issue(`P-${i + 41}`, 1));
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    if (input.url.includes('startAt=0&')) return issuesPage(first, 90);
    if (input.url.includes('startAt=20&')) return issuesPage(second, 90);
    assert.match(input.url, /startAt=40&/);
    return issuesPage(third, 90);
  });
  const result = await f.commands.refresh();
  assert.equal(result.issues.length, 59); assert.equal(result.truncated, true); assert.equal(f.requests.length, 5);
});

test('no active sprint and malformed responses are reported without guessing', async () => {
  const none = await fixture(() => ({ values: [{ ...sprint, state: 'closed' }] }));
  const empty = await none.commands.refresh();
  assert.equal(empty.error, undefined); assert.equal(empty.sprint, null); assert.equal(empty.issues.length, 0);
  const bad = await fixture(() => ({ nope: true }));
  assert.equal((await bad.commands.refresh()).error, 'bad-response');
  const badIssues = await fixture(input => input.url.includes('/issue?') ? { issues: 'no' } : { values: [sprint] });
  assert.equal((await badIssues.commands.refresh()).error, 'bad-response');
});

test('HTTP, network and rejected-request failures map to safe codes', async () => {
  for (const [failure, code, status] of [
    [{ code: 'http-error', status: 401 }, 'auth', 401],
    [{ code: 'http-error', status: 403 }, 'auth', 403],
    [{ code: 'http-error', status: 404 }, 'notfound', 404],
    [{ code: 'http-error', status: 429 }, 'rate', 429],
    [{ code: 'http-error', status: 502 }, 'server', 502],
    [{ code: 'http-error', status: 418 }, 'http', 418],
    [{ code: 'network-unknown', message: 'private detail' }, 'network', undefined],
    [{ code: 'module-request-rejected', message: 'private detail' }, 'approval', undefined],
    [{ code: 'permission-denied' }, 'approval', undefined],
    [{ code: 'rate-limit' }, 'rate', undefined]
  ]) {
    const f = await fixture(() => { throw failure; });
    const result = await f.commands.refresh();
    assert.equal(result.error, code); assert.equal(result.status, status);
    assert.doesNotMatch(JSON.stringify(result), /private detail/);
  }
});

test('notifications fire once per recommendation signature and reset when pace returns', async () => {
  const live = sprintAroundToday();
  const tight = { ...configured, pointsPerDay: 1 };
  const network = items => input => input.url.endsWith('/sprint?state=active') ? { values: [live] } : issuesPage(items);
  const f = await fixture(network([issue('ABC-1', 30, 'new'), issue('ABC-2', 2, 'done')]), tight);
  const first = await f.commands.refresh();
  assert.equal(first.analysis.status, 'move'); assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].title, 'Jira: time to move issues');
  assert.match(f.notifications[0].body, /Move out: ABC-1 \(30\)/);
  await f.commands.refresh(); assert.equal(f.notifications.length, 1);
  f.setNetwork(network([issue('ABC-1', 1, 'new')]));
  await f.commands.refresh();
  f.setNetwork(network([issue('ABC-1', 30, 'new')]));
  await f.commands.refresh(); assert.equal(f.notifications.length, 2);
  const hidden = await fixture(network([issue('ABC-1', 30, 'new')]), { ...configured, pointsPerDay: 1, notify: false });
  await hidden.commands.refresh(); assert.equal(hidden.notifications.length, 0);
});

test('unshown notifications are retried on the next refresh and notification failures do not block refresh', async () => {
  const live = sprintAroundToday();
  const network = input => input.url.endsWith('/sprint?state=active') ? { values: [live] } : issuesPage([issue('ABC-1', 30, 'new')]);
  const f = await fixture(network, { ...configured, pointsPerDay: 1 }, { notified: { shown: false } });
  const first = await f.commands.refresh();
  assert.equal(first.analysis.status, 'move'); assert.equal(f.notifications.length, 1);
  await f.commands.refresh(); assert.equal(f.notifications.length, 2);
  const g = await fixture(network, { ...configured, pointsPerDay: 1 });
  const orig = g.api.call;
  g.api.call = async (method, input) => { if (method === 'notifications.show') throw new Error('denied'); return orig(method, input); };
  const result = await g.commands.refresh();
  assert.equal(result.analysis.status, 'move'); assert.equal(result.error, undefined);
});

test('issues and profile normalization tolerate missing and malformed fields', async () => {
  const { normalizeIssue, normalizeProfile } = await core;
  const parsed = normalizeIssue({ key: 'ABC-1', fields: { summary: 'Fix\nlogin', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, assignee: { accountId: ' acc-1 ', name: 'fictional', key: 'jira-1', emailAddress: 'Fictional@Example.test' }, customfield_10016: '5,5' } }, 'customfield_10016');
  assert.deepEqual(parsed, { key: 'ABC-1', summary: 'Fix login', status: 'In Progress', points: 5.5, category: 'indeterminate', assignee: { accountId: 'acc-1', name: 'fictional', key: 'jira-1', emailAddress: 'Fictional@Example.test' } });
  assert.equal(normalizeIssue({ key: 'ABC-2', fields: { assignee: 'nobody', status: { statusCategory: { key: 'weird' } } } }, 'customfield_10016').assignee, null);
  assert.equal(normalizeIssue({ key: 'ABC-3', fields: { assignee: ['acc-1'] } }, 'customfield_10016').assignee, null);
  assert.equal(normalizeIssue({ key: 'ABC-4', fields: { status: { statusCategory: { key: 'weird' } } } }, 'customfield_10016').category, 'unknown');
  assert.deepEqual(normalizeProfile({ accountId: ' Acc-1 ', emailAddress: ' Fictional@Example.test ', name: '', key: '   ' }), { accountId: 'acc-1', emailAddress: 'fictional@example.test' });
  for (const raw of [null, 'text', [], {}, { name: '  ' }]) assert.equal(normalizeProfile(raw), null);
});

test('sortIssues puts my issues first, then other open work, then done, keeping board order in each group', async () => {
  const { sortIssues } = await core;
  const mk = (key, category, assignee = null) => ({ key, category, assignee });
  const profile = { accountId: 'acc-1', emailAddress: 'me@example.test', name: 'fictional-me', key: 'jira-user-1' };
  const list = [
    mk('D', 'done', { accountId: 'acc-1' }),
    mk('N1', 'new', { name: 'Fictional-Me' }),
    mk('I1', 'indeterminate', { emailAddress: 'ME@example.test' }),
    mk('N2', 'new', { accountId: 'acc-1' }),
    mk('O1', 'indeterminate', { name: 'other' }),
    mk('U1', 'unknown'),
    mk('M3', 'done'),
    mk('O2', 'indeterminate', { key: 'JIRA-USER-1' })
  ];
  const snapshot = structuredClone(list);
  assert.deepEqual(sortIssues(list, profile).map(item => item.key), ['I1', 'O2', 'N1', 'N2', 'O1', 'U1', 'D', 'M3']);
  assert.deepEqual(list, snapshot);
  assert.deepEqual(sortIssues(list, null).map(item => item.key), ['I1', 'O1', 'O2', 'N1', 'N2', 'U1', 'D', 'M3']);
  assert.deepEqual(sortIssues(list, { key: 'absent' }).map(item => item.key), ['I1', 'O1', 'O2', 'N1', 'N2', 'U1', 'D', 'M3']);
});

test('refresh falls back when the Jira profile is unavailable', async () => {
  const cloud = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) throw { code: 'http-error', status: 403 };
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'new', undefined, { emailAddress: configured.email })]);
  });
  const cloudResult = await cloud.commands.refresh();
  assert.equal(cloudResult.error, undefined);
  // Cloud keeps the settings email as the profile, so the matching issue moves first.
  assert.deepEqual(cloudResult.issues.map(item => item.key), ['ABC-2', 'ABC-1']);
  const server = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) throw { code: 'http-error', status: 404 };
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'new', undefined, { emailAddress: configured.email }), issue('ABC-3', 1, 'indeterminate')]);
  }, { ...configured, server: 'https://jira.example.net', email: '' });
  const serverResult = await server.commands.refresh();
  assert.equal(serverResult.error, undefined);
  // A self-hosted server has no email fallback: without a profile only status order applies.
  assert.deepEqual(serverResult.issues.map(item => item.key), ['ABC-3', 'ABC-1', 'ABC-2']);
});

test('clear-token, reset confirmation and pending cancellation never leak secrets', async () => {
  const f = await fixture(() => assert.fail('No network for local actions'));
  assert.equal((await f.commands.reset({})).error, 'confirm'); assert.equal(f.state().token, configured.token);
  const cleared = await f.commands['clear-token']();
  assert.equal(cleared.hasToken, false); assert.equal(f.state().token, ''); assert.equal(f.state().server, configured.server);
  await f.commands.save({ ...configured, token: 'fictional-again', server: 'https://other-team.atlassian.net' });
  await f.commands['clear-token']();
  assert.equal((await f.commands.settings()).pendingServer, '');
  const reset = await f.commands.reset({ confirm: true });
  assert.equal(reset.server, ''); assert.deepEqual(f.state(), {});
  assert.equal((await f.commands.refresh()).error, 'setup'); assert.equal(f.requests.length, 0);
});

test('workday math, sprint selection and pace analysis cover boundaries', async () => {
  const { workdaysBetween, analyze, selectSprint, dateOnly } = await core;
  assert.equal(workdaysBetween('2026-12-21', '2026-12-25'), 5);
  assert.equal(workdaysBetween('2026-12-25', '2026-12-28'), 2);
  assert.equal(workdaysBetween('2026-12-26', '2026-12-27'), 0);
  assert.equal(dateOnly('2026-02-30'), null); assert.equal(dateOnly('2026-12-21T10:00:00Z'), '2026-12-21');
  assert.equal(selectSprint([{ id: 1, state: 'active', startDate: '2026-12-01' }, { id: 2, state: 'active', startDate: '2026-12-10' }, { id: 3, state: 'closed', startDate: '2026-12-20' }]).id, '2');
  const mk = (key, points, category) => ({ key, summary: '', status: '', points, category });
  const split = analyze(sprint, [mk('A', 5, 'indeterminate'), mk('B', 3, 'new'), mk('C', 2, 'done')], '2026-12-23', 8);
  assert.equal(split.elapsedWorkdays, 2); assert.equal(split.remainingWorkdays, 3); assert.equal(split.capacity, 24); assert.equal(split.excess, 0); assert.equal(split.status, 'on-track');
  const behind = analyze(sprint, [mk('B', 3, 'done'), mk('A', 20, 'indeterminate')], '2026-12-23', 8);
  assert.equal(behind.remainingPoints, 20); assert.equal(behind.capacity, 24); assert.equal(behind.status, 'on-track');
  const move = analyze(sprint, [mk('A', 14, 'indeterminate'), mk('B', 8, 'new'), mk('C', 2, 'new')], '2026-12-23', 8);
  assert.equal(move.capacity, 24); assert.equal(move.excess, 0);
  const tight = analyze({ ...sprint, endDate: '2026-12-24T00:00:00Z' }, [mk('A', 10, 'indeterminate'), mk('B', 8, 'new'), mk('C', 4, 'new')], '2026-12-23', 8);
  assert.equal(tight.remainingWorkdays, 2); assert.equal(tight.capacity, 16); assert.equal(tight.excess, 6); assert.equal(tight.status, 'move');
  assert.deepEqual(tight.suggestions.map(item => item.key), ['B']);
  const overdue = analyze(sprint, [mk('B', 4, 'new')], '2026-12-28', 8);
  assert.equal(overdue.status, 'overdue'); assert.equal(overdue.remainingWorkdays, 0); assert.deepEqual(overdue.suggestions, []);
  assert.equal(analyze(sprint, [mk('B', 4, 'new')], '2026-12-20', 8).status, 'upcoming');
  assert.equal(analyze(sprint, [mk('B', 4, 'done')], '2026-12-23', 8).status, 'complete');
  assert.equal(analyze(sprint, [mk('B', 0, 'new')], '2026-12-23', 8).status, 'no-points');
  assert.equal(analyze({ ...sprint, startDate: '', endDate: '' }, [mk('B', 4, 'new')], '2026-12-23', 8).status, 'undated');
  assert.equal(analyze(sprint, [mk('A', 30, 'indeterminate'), mk('B', 8, 'done')], '2026-12-23', 8).status, 'behind');
});

test('pace text and notifications are bounded and localized', async () => {
  const { translator, paceText, errorText } = await i18n;
  const { analyze } = await core;
  const tr = translator('en');
  const tight = analyze({ ...sprint, endDate: '2026-12-24T00:00:00Z', name: 'Sprint\u0007‮ name' }, [{ key: 'B', summary: '', status: '', points: 20, category: 'new' }], '2026-12-23', 8);
  assert.equal(paceText(tight, tr), '20 SP left, capacity until the sprint end is 16 SP over 2 workdays. Move out 4 SP: B (20).');
  assert.equal(errorText({ error: 'auth', status: 401 }, tr), 'Jira rejected sign-in. Check the token, and for Jira Cloud the email and API token. HTTP 401.');
  const { notificationFor } = await i18n;
  const note = notificationFor(tight, { id: '7', name: 'Sprint ' + 'x'.repeat(200) + '\n' }, tr);
  assert.ok(note.title.length <= 120); assert.ok(note.body.length <= 400); assert.doesNotMatch(note.body, /[\u0000-\u001f\u007f‪-‮⁦-⁩]/);
  assert.equal(notificationFor({ status: 'on-track' }, sprint, tr), null);
});
