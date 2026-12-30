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
const wednesday = () => new Date('2026-12-23T12:00:00.000Z');
const issue = (key, points, category = 'new', summary = `Summary ${key}`, assignee = null) => ({
  key,
  fields: {
    summary,
    status: { name: category === 'done' ? 'Done' : category === 'new' ? 'To Do' : 'In Progress', statusCategory: { key: category } },
    ...(assignee ? { assignee } : {}),
    customfield_10016: points
  }
});
const issuesPage = (issues, total = issues.length, pageSize = 20) => ({ startAt: 0, maxResults: pageSize, total, issues });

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
  const { commands } = await (await main).activate(api, options.now ? { now: options.now } : {});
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
  assert.equal(f.state().server, configured.server); assert.equal(f.state().token, configured.token);
});

test('refresh makes read-only Basic auth GETs, chooses the latest active sprint and skips non-active entries', async () => {
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [{ ...sprint, id: 3, state: 'future', startDate: '2026-12-28T00:00:00.000Z' }, { ...sprint, id: 9, startDate: '2026-12-20T00:00:00.000Z' }, sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1', emailAddress: configured.email };
    assert.match(input.url, /\/rest\/agile\/1\.0\/sprint\/7\/issue\?fields=summary,status,assignee,issuetype,priority,labels,parent,components,subtasks,duedate,statuscategorychangedate,issuelinks,customfield_10016&startAt=0&maxResults=20$/);
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'indeterminate', undefined, { accountId: 'fictional-acc-1' }), issue('ABC-3', 2, 'done')]);
  }, configured, { timeZone: 'UTC' });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(result.sprint.id, '7'); assert.equal(result.issues.length, 3);
  assert.deepEqual(result.issues.map(item => item.key), ['ABC-2', 'ABC-1', 'ABC-3']);
  assert.deepEqual(result.issues[0], {
    key: 'ABC-2', summary: 'Summary ABC-2', status: 'In Progress', points: 5, category: 'indeterminate',
    type: '', priority: '', labels: [], epic: null, components: [], assignee: '', due: null, blocked: false,
    daysInStatus: null, stale: false, overdueDays: 0, overdue: false, subtasks: { total: 0, done: 0 }
  });
  assert.equal(result.total, 3); assert.equal(result.truncated, false); assert.equal(result.effectivePointsField, 'customfield_10016');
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

test('pagination follows 20-issue pages, stops at caps, flags truncation and deduplicates keys', async () => {
  // The second page repeats a key from the first, so ten pages yield 199 unique issues.
  const page = start => Array.from({ length: 20 }, (_, i) => issue(start === 20 && i === 0 ? 'P-2' : `P-${start + i + 1}`, 1));
  const pages = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index * 20, page(index * 20)]));
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    const url = new URL(input.url);
    const startAt = Number(url.searchParams.get('startAt'));
    return issuesPage(pages[startAt], 250);
  });
  const result = await f.commands.refresh();
  assert.equal(result.issues.length, 199); assert.equal(result.total, 250); assert.equal(result.truncated, true);
  const issueRequests = f.requests.filter(request => request.url.includes('/issue?'));
  assert.deepEqual(issueRequests.map(request => new URL(request.url).searchParams.get('startAt')), ['0', '20', '40', '60', '80', '100', '120', '140', '160', '180']);
  assert.ok(issueRequests.every(request => Number(new URL(request.url).searchParams.get('maxResults')) === 20));
  assert.equal(f.requests.length, 12);
  assert.equal(new Set(result.issues.map(item => item.key)).size, 199);
});

test('an issue page rejected for exceeding the host cap is retried in smaller slices without losing issues', async () => {
  const all = Array.from({ length: 10 }, (_, i) => issue(`S-${i + 1}`, 1));
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    const url = new URL(input.url);
    const startAt = Number(url.searchParams.get('startAt')), max = Number(url.searchParams.get('maxResults'));
    // Only the first page is over the cap, at any maxResults above 2.
    if (startAt === 0 && max > 2) throw { code: 'network-unknown' };
    return issuesPage(all.slice(startAt, startAt + max), 10);
  });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(result.issues.length, 10); assert.equal(result.truncated, false);
  const sizes = f.requests.filter(request => request.url.includes('/issue?')).map(request => Number(new URL(request.url).searchParams.get('maxResults')));
  assert.deepEqual(sizes.slice(0, 3), [20, 10, 5]); assert.equal(result.issues[0].key, 'S-1'); assert.equal(result.issues[9].key, 'S-10');
  const failed = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    throw { code: 'network-unknown' };
  });
  assert.equal((await failed.commands.refresh()).error, 'network');
});

test('issue pages with full Jira Cloud objects stay under the host 64 KiB reply cap', async () => {
  const base = 'https://fictional-team.atlassian.net';
  const status = { self: `${base}/rest/api/2/status/3`, description: '', iconUrl: `${base}/`, name: 'In Progress', id: '3', statusCategory: { self: `${base}/rest/api/2/statuscategory/4`, id: 4, key: 'indeterminate', colorName: 'yellow', name: 'In Progress' } };
  const person = id => ({ self: `${base}/rest/api/2/user?accountId=${id}`, accountId: id, avatarUrls: Object.fromEntries(['48x48', '24x24', '16x16', '32x32'].map(size => [size, `https://avatar-management--avatars.us-west-2.prod.public.atl-paas.net/${id}/${size}.png`])), displayName: 'Fictional User', active: true, timeZone: 'Europe/Moscow', accountType: 'atlassian' });
  const priority = { self: `${base}/rest/api/2/priority/3`, iconUrl: `${base}/images/icons/priorities/medium.svg`, name: 'Medium', id: '3' };
  const type = { self: `${base}/rest/api/2/issuetype/10004`, id: '10004', description: 'A task that needs to be done.', iconUrl: `${base}/secure/viewavatar?avatarType=issuetype&avatarId=10318`, name: 'Task', subtask: false, avatarId: 10318 };
  const description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: Array.from({ length: 12 }, () => ({ type: 'text', text: 'Fictional acceptance criteria text.' })) }] };
  const verbose = i => ({
    expand: 'operations,versionedRepresentations,editmeta,changelog,renderedFields', id: String(10000 + i), self: `${base}/rest/agile/1.0/issue/${10000 + i}`, key: `ABC-${i}`, fields: {
      summary: `Fictional task ${i} for the sprint board`, description, status, assignee: person('5b10a2844c20165700ede21g'), issuetype: type, priority, labels: ['sprint', 'fictional'], duedate: '2026-12-24', statuscategorychangedate: '2026-12-19T09:00:00.000+0300',
      parent: { id: '10001', key: 'EPIC-1', self: `${base}/rest/api/2/issue/10001`, fields: { summary: 'Fictional epic', status, priority, issuetype: type } },
      components: [{ self: `${base}/rest/api/2/component/10010`, id: '10010', name: 'Payments' }],
      subtasks: [{ id: '10050', key: `ABC-${i}-1`, self: `${base}/rest/api/2/issue/10050`, fields: { summary: 'Fictional subtask', status, priority, issuetype: type } }],
      issuelinks: [{ id: '20001', self: `${base}/rest/api/2/issueLink/20001`, type: { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks', self: `${base}/rest/api/2/issueLinkType/10000` }, inwardIssue: { id: '10099', key: 'ABC-99', self: `${base}/rest/api/2/issue/10099`, fields: { summary: 'Fictional blocker', status, priority, issuetype: type } } }],
      customfield_10016: 3
    }
  });
  let largest = 0;
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: '5b10a2844c20165700ede21g' };
    const url = new URL(input.url);
    const startAt = Number(url.searchParams.get('startAt'));
    const max = Number(url.searchParams.get('maxResults'));
    const body = JSON.stringify({ expand: 'names,schema', startAt, maxResults: max, total: 40, issues: Array.from({ length: Math.min(max, Math.max(0, 40 - startAt)) }, (_, i) => verbose(startAt + i + 1)) });
    const bytes = Buffer.byteLength(body);
    if (bytes > 65536) throw { code: 'network-unknown' };
    largest = Math.max(largest, bytes);
    return JSON.parse(body);
  });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(result.issues.length, 40); assert.equal(result.truncated, false);
  const sizes = f.requests.filter(request => request.url.includes('/issue?')).map(request => Number(new URL(request.url).searchParams.get('maxResults')));
  assert.equal(sizes[0], 20); assert.ok(sizes.at(-1) < 20);
  assert.ok(largest > 65536 / 2 && largest <= 65536);
  assert.equal(result.issues[39].blocked, true);
});

test('large sprint payloads are trimmed to fit the host reply budget and still report total', async () => {
  const big = Array.from({ length: 200 }, (_, i) => issue(`B-${i + 1}`, 1, 'new', 'Ж'.repeat(160)));
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    const startAt = Number(new URL(input.url).searchParams.get('startAt'));
    return { startAt, maxResults: 20, total: 200, issues: big.slice(startAt, startAt + 20) };
  });
  const result = await f.commands.refresh();
  const bytes = new TextEncoder().encode(JSON.stringify(result)).length;
  assert.equal(result.error, undefined); assert.equal(result.total, 200); assert.equal(result.truncated, true);
  assert.ok(result.issues.length > 0 && result.issues.length < 200);
  assert.ok(bytes <= 60000);
  assert.equal(result.issues[0].key, 'B-1');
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
  const tight = { ...configured, pointsPerDay: 1 };
  const network = items => input => input.url.endsWith('/sprint?state=active') ? { values: [sprint] }
    : input.url.endsWith('/rest/api/2/myself') ? { accountId: 'fictional-acc-1' } : issuesPage(items);
  const f = await fixture(network([issue('ABC-1', 30, 'new'), issue('ABC-2', 2, 'done')]), tight, { now: wednesday });
  const first = await f.commands.refresh();
  assert.equal(first.analysis.status, 'move'); assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].title, 'Jira: time to move issues');
  assert.match(f.notifications[0].body, /Move out: ABC-1 \(30\)/);
  await f.commands.refresh(); assert.equal(f.notifications.length, 1);
  await f.commands.refresh({ force: true }); assert.equal(f.notifications.length, 1);
  f.setNetwork(network([issue('ABC-1', 1, 'new')]));
  await f.commands.refresh({ force: true });
  f.setNetwork(network([issue('ABC-1', 30, 'new')]));
  await f.commands.refresh({ force: true }); assert.equal(f.notifications.length, 2);
  const hidden = await fixture(network([issue('ABC-1', 30, 'new')]), { ...configured, pointsPerDay: 1, notify: false }, { now: wednesday });
  await hidden.commands.refresh(); assert.equal(hidden.notifications.length, 0);
});

test('unshown notifications are retried on the next refresh and notification failures do not block refresh', async () => {
  const network = input => input.url.endsWith('/sprint?state=active') ? { values: [sprint] }
    : input.url.endsWith('/rest/api/2/myself') ? { accountId: 'fictional-acc-1' } : issuesPage([issue('ABC-1', 30, 'new')]);
  const f = await fixture(network, { ...configured, pointsPerDay: 1 }, { notified: { shown: false }, now: wednesday });
  const first = await f.commands.refresh();
  assert.equal(first.analysis.status, 'move'); assert.equal(f.notifications.length, 1);
  await f.commands.refresh({ force: true }); assert.equal(f.notifications.length, 2);
  const g = await fixture(network, { ...configured, pointsPerDay: 1 }, { now: wednesday });
  const orig = g.api.call;
  g.api.call = async (method, input) => { if (method === 'notifications.show') throw new Error('denied'); return orig(method, input); };
  const result = await g.commands.refresh();
  assert.equal(result.analysis.status, 'move'); assert.equal(result.error, undefined);
});

test('refresh serves a one-minute memory cache, bypasses it on force and clears it on settings changes', async () => {
  let clock = Date.parse('2026-12-23T12:00:00.000Z');
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    return issuesPage([issue('ABC-1', 30, 'new')]);
  }, { ...configured, pointsPerDay: 1 }, { now: () => new Date(clock) });
  const first = await f.commands.refresh();
  const afterFirst = f.requests.length;
  assert.equal(first.analysis.status, 'move'); assert.equal(f.notifications.length, 1); assert.ok(afterFirst > 0);
  clock += 30000;
  const cached = await f.commands.refresh();
  assert.deepEqual(cached, first); assert.equal(f.requests.length, afterFirst); assert.equal(f.notifications.length, 1);
  clock += 31000;
  await f.commands.refresh();
  const afterExpiry = f.requests.length;
  assert.ok(afterExpiry > afterFirst); assert.equal(f.notifications.length, 1);
  await f.commands.refresh({ force: true });
  const afterForce = f.requests.length;
  assert.ok(afterForce > afterExpiry);
  await f.commands.save({ ...configured, pointsPerDay: 1 });
  await f.commands.refresh();
  assert.ok(f.requests.length > afterForce);
  f.setNetwork(() => { throw { code: 'http-error', status: 500 }; });
  assert.equal((await f.commands.refresh({ force: true })).error, 'server');
  const afterError = f.requests.length;
  f.setNetwork(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    return issuesPage([issue('ABC-1', 30, 'new')]);
  });
  assert.equal((await f.commands.refresh()).error, undefined);
  assert.ok(f.requests.length > afterError);
});

test('issues and profile normalization tolerate missing and malformed fields', async () => {
  const { normalizeIssue, normalizeProfile } = await core;
  const parsed = normalizeIssue({ key: 'ABC-1', fields: { summary: 'Fix\nlogin', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, assignee: { accountId: ' acc-1 ', name: 'fictional', key: 'jira-1', emailAddress: 'Fictional@Example.test' }, customfield_10016: '5,5' } }, 'customfield_10016');
  assert.deepEqual(parsed, { key: 'ABC-1', summary: 'Fix login', status: 'In Progress', points: 5.5, category: 'indeterminate', assignee: { accountId: 'acc-1', name: 'fictional', key: 'jira-1', emailAddress: 'Fictional@Example.test', displayName: '' }, type: '', priority: '', labels: [], epic: null, components: [], due: null, since: null, blocked: false, subtasks: { total: 0, done: 0 } });
  assert.equal(normalizeIssue({ key: 'ABC-2', fields: { assignee: 'nobody', status: { statusCategory: { key: 'weird' } } } }, 'customfield_10016').assignee, null);
  assert.equal(normalizeIssue({ key: 'ABC-3', fields: { assignee: ['acc-1'] } }, 'customfield_10016').assignee, null);
  assert.equal(normalizeIssue({ key: 'ABC-4', fields: { status: { statusCategory: { key: 'weird' } } } }, 'customfield_10016').category, 'unknown');
  assert.deepEqual(normalizeProfile({ accountId: ' Acc-1 ', displayName: ' Fictional Me ', emailAddress: ' Fictional@Example.test ', name: '', key: '   ' }), { accountId: 'acc-1', emailAddress: 'fictional@example.test', displayName: 'fictional me' });
  for (const raw of [null, 'text', [], {}, { name: '  ' }]) assert.equal(normalizeProfile(raw), null);
});

test('sortIssues puts my issues first, then other open work, then done, keeping board order in each group', async () => {
  const { sortIssues } = await core;
  const mk = (key, category, assignee = null) => ({ key, category, assignee });
  const profile = { accountId: 'acc-1', emailAddress: 'me@example.test', name: 'fictional-me', key: 'jira-user-1', displayName: 'fictional me' };
  const list = [
    mk('D', 'done', { accountId: 'acc-1' }),
    mk('N1', 'new', { name: 'Fictional-Me' }),
    mk('I1', 'indeterminate', { emailAddress: 'ME@example.test' }),
    mk('N2', 'new', { accountId: 'acc-1' }),
    mk('O1', 'indeterminate', { name: 'other' }),
    mk('U1', 'unknown'),
    mk('M3', 'done'),
    mk('O2', 'indeterminate', { displayName: 'Fictional Me' }),
    mk('O3', 'indeterminate', { key: 'JIRA-USER-1' })
  ];
  const snapshot = structuredClone(list);
  assert.deepEqual(sortIssues(list, profile).map(item => item.key), ['I1', 'O2', 'O3', 'N1', 'N2', 'D', 'O1', 'U1', 'M3']);
  assert.deepEqual(list, snapshot);
  assert.deepEqual(sortIssues(list, null).map(item => item.key), ['I1', 'O1', 'O2', 'O3', 'N1', 'N2', 'U1', 'D', 'M3']);
  assert.deepEqual(sortIssues(list, { key: 'absent' }).map(item => item.key), ['I1', 'O1', 'O2', 'O3', 'N1', 'N2', 'U1', 'D', 'M3']);
});

test('a configured token owner is saved and sorts their issues first without asking /myself', async () => {
  const mine = { name: 'ivan.petrov', displayName: 'Ivan Petrov', emailAddress: 'ivan@example.test' };
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/myself')) throw new Error('myself must not be requested when owner is set');
    return issuesPage([issue('ABC-1', 3, 'new', undefined, { name: 'other.user', displayName: 'Other User' }), issue('ABC-2', 1, 'done', undefined, mine), issue('ABC-3', 5, 'new', undefined, { accountId: 'ivan-acc' })]);
  });
  const saved = await f.commands.save({ ...configured, owner: '  Ivan.Petrov ' });
  assert.equal(saved.saved, true); assert.equal(saved.owner, 'Ivan.Petrov'); assert.equal(f.state().owner, 'Ivan.Petrov');
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined);
  assert.deepEqual(result.issues.map(item => item.key), ['ABC-2', 'ABC-1', 'ABC-3']);
  assert.equal(f.requests.some(request => request.url.endsWith('/myself')), false);
  // Changing the owner invalidates the cache key; clearing it restores /myself detection.
  const before = f.requests.length;
  await f.commands.save({ ...configured, owner: 'ivan-acc' });
  assert.deepEqual((await f.commands.refresh()).issues.map(item => item.key), ['ABC-3', 'ABC-1', 'ABC-2']);
  assert.ok(f.requests.length > before);
  await f.commands.save({ ...configured, owner: '' });
  assert.equal((await f.commands.settings()).owner, '');
  // A new server keeps the owner with the staged settings until approval.
  f.setNetwork(input => input.url.endsWith('/myself') ? { accountId: 'ivan-acc' } : { values: [sprint] });
  const staged = await f.commands.save({ ...configured, server: 'https://jira.example.net', email: '', owner: 'ivan-acc' });
  assert.equal(staged.needsApproval, true); assert.equal(staged.owner, '');
  assert.equal(f.state().owner, '');
  const approved = await f.commands['approve-server']();
  assert.equal(approved.saved, true); assert.equal(f.state().owner, 'ivan-acc'); assert.equal(f.state().server, 'https://jira.example.net');
});

test('the sprint shows the whole team, risks and structure, and ignores the retired only-mine setting', async () => {
  const rich = (key, points, category, extra = {}) => {
    const item = issue(key, points, category, undefined, extra.assignee === undefined ? { accountId: `acc-${key}`, displayName: extra.name || `Fictional ${key}`, emailAddress: `${key.toLowerCase()}@example.test` } : extra.assignee);
    Object.assign(item.fields, extra.fields || {});
    return item;
  };
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'acc-ABC-1' };
    return issuesPage([
      rich('ABC-1', 5, 'indeterminate', { fields: { issuetype: { name: 'Bug' }, priority: { name: 'High' }, labels: ['regression'], duedate: '2026-12-22', statuscategorychangedate: '2026-12-18T09:00:00.000Z',
        parent: { key: 'EPIC-1', fields: { summary: 'Payments' } }, components: [{ name: 'API' }], subtasks: [{ fields: { status: { statusCategory: { key: 'done' } } } }, { fields: { status: { statusCategory: { key: 'new' } } } }],
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { fields: { status: { statusCategory: { key: 'indeterminate' } } } } }] } }),
      rich('ABC-2', 9, 'new', { fields: { issuetype: { name: 'Task' }, duedate: '2026-12-30', issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { fields: { status: { statusCategory: { key: 'done' } } } } }] } }),
      rich('ABC-3', 3, 'done', { fields: { issuetype: { name: 'Bug' } } }),
      rich('ABC-4', 2, 'new', { assignee: null, fields: { issuetype: { name: 'Story' } } })
    ], 4);
  }, { ...configured, onlyMine: true }, { now: wednesday });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined);
  assert.deepEqual(result.issues.map(item => item.key), ['ABC-1', 'ABC-2', 'ABC-4', 'ABC-3']);
  assert.equal(result.onlyMine, undefined);
  const first = result.issues[0];
  assert.equal(first.assignee, 'Fictional ABC-1'); assert.equal(first.type, 'Bug'); assert.equal(first.priority, 'High'); assert.deepEqual(first.labels, ['regression']);
  assert.deepEqual(first.epic, { key: 'EPIC-1', summary: 'Payments' }); assert.deepEqual(first.subtasks, { total: 2, done: 1 });
  assert.equal(first.blocked, true); assert.equal(first.overdue, true); assert.equal(first.overdueDays, 1); assert.equal(first.stale, true); assert.equal(first.daysInStatus, 5);
  assert.equal(result.issues[1].blocked, false); assert.equal(result.issues[1].overdue, false); assert.equal(result.issues[1].stale, false);
  assert.equal(result.issues[3].overdue, false); assert.equal(result.issues[3].daysInStatus, null);
  // A 5-workday sprint at 8 SP/day gives one person 40 SP: nobody is overloaded.
  assert.equal(result.analysis.capacity, 24);
  assert.deepEqual(result.team.map(row => [row.name, row.open, row.remaining, row.done, row.stuck, row.overdue, row.overloaded, row.idle]), [
    ['Fictional ABC-2', 1, 9, 0, 0, 0, false, false],
    ['Fictional ABC-1', 1, 5, 0, 1, 1, false, false],
    ['Fictional ABC-3', 0, 0, 1, 0, 0, false, true]
  ]);
  assert.deepEqual(result.unassigned, { open: 1, remaining: 2 });
  assert.deepEqual(result.structure.types, { bug: { total: 2, done: 1 }, story: { total: 1, done: 0 }, task: { total: 1, done: 0 }, other: { total: 0, done: 0 } });
  assert.deepEqual(result.structure.closers.map(row => [row.name, row.bug, row.story, row.task]), [['Fictional ABC-3', 1, 0, 0]]);
  assert.deepEqual(result.structure.epics, [['EPIC-1', 1]]); assert.deepEqual(result.structure.components, [['API', 1]]); assert.deepEqual(result.structure.labels, [['regression', 1]]);
  assert.deepEqual(result.structure.subtasks, { total: 2, done: 1 });
  assert.deepEqual(result.overdue.map(person => [person.name, person.email, person.issues.map(item => [item.key, item.overdueDays])]), [['Fictional ABC-1', 'abc-1@example.test', [['ABC-1', 1]]]]);
  const saved = await f.commands.save({ ...configured, onlyMine: true });
  assert.equal(saved.saved, true); assert.equal('onlyMine' in f.state(), false);
});

test('normalizeIssue keeps issue types, structure, due date and blocking links', async () => {
  const { normalizeIssue, riskOf, summarize } = await core;
  const parsed = normalizeIssue({ key: 'ABC-9', fields: {
    summary: 'Fix\npayments', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, issuetype: { name: 'Bug' }, priority: { name: 'Highest' }, assignee: { accountId: 'acc-9', displayName: 'Fictional Ann', emailAddress: 'ann@example.test' },
    labels: ['a', '', 7, 'b'], parent: { key: 'EPIC-2', fields: { summary: 'Billing' } }, components: [{ name: 'API' }, null, { name: 'Web' }],
    subtasks: [{ fields: { status: { statusCategory: { key: 'done' } } } }, null], duedate: '2026-12-20', statuscategorychangedate: '2026-12-19T23:00:00.000+0300',
    issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { fields: { status: { statusCategory: { key: 'done' } } } } }, { type: { inward: 'is blocked by' } }, null], customfield_10016: 3
  } }, 'customfield_10016');
  assert.equal(parsed.type, 'Bug'); assert.equal(parsed.priority, 'Highest'); assert.deepEqual(parsed.labels, ['a', 'b']);
  assert.deepEqual(parsed.epic, { key: 'EPIC-2', summary: 'Billing' }); assert.deepEqual(parsed.components, ['API', 'Web']);
  assert.deepEqual(parsed.subtasks, { total: 2, done: 1 }); assert.equal(parsed.due, '2026-12-20'); assert.equal(parsed.since, '2026-12-19'); assert.equal(parsed.blocked, false);
  const malformed = normalizeIssue({ key: 'ABC-10', fields: { parent: { key: '../bad' }, duedate: '2026-02-31', statuscategorychangedate: 'not-a-date', labels: 'x', issuelinks: 'x', components: {} } }, 'customfield_10016');
  assert.equal(malformed.epic, null); assert.equal(malformed.due, null); assert.equal(malformed.since, null); assert.deepEqual(malformed.labels, []); assert.equal(malformed.blocked, false);
  const done = { ...parsed, category: 'done' };
  assert.deepEqual(riskOf(done, '2026-12-28').overdue, false);
  // Status changed on 19 Dec, checked on 28 Dec: 9 calendar days; stale starts at STALE_DAYS (3).
  assert.deepEqual(riskOf(parsed, '2026-12-28'), { daysInStatus: 9, stale: true, overdueDays: 8, overdue: true, blocked: false });
  assert.deepEqual(riskOf({ ...parsed, since: '2026-12-25' }, '2026-12-28').stale, true);
  assert.deepEqual(riskOf({ ...parsed, since: '2026-12-26' }, '2026-12-28').stale, false);
  // Capacity 5 SP: one person holding 3 + 4 SP is overloaded, and a malformed email hides the reminder.
  const second = { ...parsed, key: 'ABC-11', due: null, since: null, points: 4, assignee: { ...parsed.assignee, emailAddress: 'bad mail' } };
  const team = summarize([parsed, second], '2026-12-28', 5);
  assert.equal(team.team[0].overloaded, true); assert.equal(team.team[0].overdue, 1);
  assert.equal(team.overdue[0].issues.length, 1);
  const bad = summarize([second], '2026-12-28', 5);
  assert.equal(bad.team[0].email, '');
});

test('refresh falls back when the Jira profile is unavailable', async () => {
  const cloud = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) throw { code: 'http-error', status: 403 };
    if (input.url.endsWith('/rest/api/3/myself')) return { accountId: 'acc-9', displayName: 'Fictional Me' };
    return issuesPage([issue('ABC-1', 3, 'new', undefined, { emailAddress: configured.email }), issue('ABC-2', 5, 'new'), issue('ABC-3', 1, 'new', undefined, { displayName: 'Fictional Me' })]);
  });
  const cloudResult = await cloud.commands.refresh();
  assert.equal(cloudResult.error, undefined);
  assert.ok(cloud.requests.some(request => request.url.endsWith('/rest/api/3/myself')));
  assert.deepEqual(cloudResult.issues.map(item => item.key), ['ABC-3', 'ABC-1', 'ABC-2']);
  const emailOnly = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/myself')) throw { code: 'http-error', status: 403 };
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'new', undefined, { emailAddress: configured.email })]);
  });
  const emailResult = await emailOnly.commands.refresh();
  assert.equal(emailResult.error, undefined);
  assert.equal(emailOnly.requests.filter(request => request.url.endsWith('/myself')).length, 2);
  assert.deepEqual(emailResult.issues.map(item => item.key), ['ABC-2', 'ABC-1']);
  const server = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/myself')) throw { code: 'http-error', status: 404 };
    return issuesPage([issue('ABC-1', 3, 'new'), issue('ABC-2', 5, 'new', undefined, { emailAddress: configured.email }), issue('ABC-3', 1, 'indeterminate')]);
  }, { ...configured, server: 'https://jira.example.net', email: '' });
  const serverResult = await server.commands.refresh();
  assert.equal(serverResult.error, undefined);
  // A self-hosted server has no email fallback: without a profile only status order applies.
  assert.deepEqual(serverResult.issues.map(item => item.key), ['ABC-3', 'ABC-1', 'ABC-2']);
});

test('refresh detects the story points field when the configured field has no estimates', async () => {
  const raw = (key, points, category = 'new') => {
    const item = issue(key, undefined, category);
    item.fields.customfield_10016 = points;
    item.fields.customfield_99999 = null;
    return item;
  };
  let fieldCalls = 0;
  const f = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    if (input.url.endsWith('/rest/api/2/field')) { fieldCalls++; return [{ id: 'customfield_99999', name: 'Other' }, { id: 'customfield_10016', name: 'Story Points' }]; }
    if (input.url.includes('/issue?')) return issuesPage([raw('ABC-1', 3), raw('ABC-2', 5, 'indeterminate')]);
    return {};
  }, { ...configured, pointsField: 'customfield_99999' }, { now: wednesday });
  const result = await f.commands.refresh();
  assert.equal(result.error, undefined); assert.equal(fieldCalls, 1);
  assert.equal(result.effectivePointsField, 'customfield_10016'); assert.equal(result.pointsField, 'customfield_99999');
  assert.equal(result.analysis.totalPoints, 8); assert.equal(f.state().pointsField, 'customfield_99999');
  const issueRequests = f.requests.filter(request => request.url.includes('/issue?'));
  assert.equal(issueRequests.length, 2);
  assert.match(issueRequests[0].url, /customfield_99999/); assert.match(issueRequests[1].url, /customfield_10016/);

  let fieldLookups = 0;
  const g = await fixture(input => {
    if (input.url.endsWith('/sprint?state=active')) return { values: [sprint] };
    if (input.url.endsWith('/rest/api/2/myself')) return { accountId: 'fictional-acc-1' };
    if (input.url.includes('/field')) { fieldLookups++; if (input.url.endsWith('/rest/api/2/field')) throw { code: 'http-error', status: 404 }; return {}; }
    if (input.url.includes('/issue?')) return issuesPage([issue('ABC-1', null)]);
    return {};
  }, configured, { now: wednesday });
  const fallback = await g.commands.refresh();
  assert.equal(fallback.error, undefined); assert.equal(fieldLookups, 2);
  assert.equal(fallback.effectivePointsField, 'customfield_10016');
  assert.equal(fallback.analysis.missingPoints, 1);
  assert.equal(g.requests.filter(request => request.url.includes('/issue?')).length, 1);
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

  const weekendSprint = { ...sprint, endDate: '2026-12-29T00:00:00.000Z' };
  const saturday = analyze(weekendSprint, [mk('A', 30, 'new'), mk('B', 0.5, 'new')], '2026-12-26', 8);
  assert.equal(saturday.status, 'weekend'); assert.deepEqual(saturday.suggestions, []); assert.equal(saturday.remainingWorkdays, 2);
  assert.equal(saturday.halfDay, true); assert.equal(saturday.midday, true); assert.equal(saturday.capacity, 12);
  assert.equal(analyze(weekendSprint, [mk('A', 30, 'new')], '2026-12-27', 8).status, 'weekend');

  const shortSprint = { ...sprint, endDate: '2026-12-24T00:00:00.000Z' };
  const fractional = analyze(shortSprint, [mk('A', 6, 'indeterminate'), mk('B', 1.5, 'new')], '2026-12-23', 4);
  assert.equal(fractional.halfDay, true); assert.equal(fractional.midday, true);
  assert.equal(fractional.remainingWorkdays, 2); assert.equal(fractional.capacity, 6); assert.equal(fractional.excess, 1.5);
  assert.equal(fractional.status, 'move'); assert.deepEqual(fractional.suggestions.map(item => item.key), ['B']);
  const whole = analyze(shortSprint, [mk('A', 6, 'indeterminate'), mk('B', 2, 'new')], '2026-12-23', 4);
  assert.equal(whole.halfDay, false); assert.equal(whole.midday, false); assert.equal(whole.capacity, 8); assert.equal(whole.status, 'on-track');
  const doneFraction = analyze(shortSprint, [mk('A', 6, 'indeterminate'), mk('B', 1.5, 'done')], '2026-12-23', 4);
  assert.equal(doneFraction.halfDay, false); assert.equal(doneFraction.midday, false);
  const before = analyze(shortSprint, [mk('A', 6, 'new'), mk('B', 1.5, 'new')], '2026-12-20', 4);
  assert.equal(before.status, 'upcoming'); assert.equal(before.midday, false); assert.equal(before.capacity, 16);
});

test('pace text and notifications are bounded and localized', async () => {
  const { translator, paceText, errorText, notificationFor } = await i18n;
  const { analyze } = await core;
  const tr = translator('en');
  const tight = analyze({ ...sprint, endDate: '2026-12-24T00:00:00Z', name: 'Sprint\u0007‮ name' }, [{ key: 'B', summary: '', status: '', points: 20, category: 'new' }], '2026-12-23', 8);
  assert.equal(paceText(tight, tr), '20 SP left, capacity until the sprint end is 16 SP over 2 workdays. Move out 4 SP, suggested 20 SP: B (20).');
  assert.equal(errorText({ error: 'auth', status: 401 }, tr), 'Jira rejected sign-in. Check the token, and for Jira Cloud the email and API token. HTTP 401.');
  const note = notificationFor(tight, { id: '7', name: 'Sprint ' + 'x'.repeat(200) + '\n' }, tr);
  assert.ok(note.title.length <= 120); assert.ok(note.body.length <= 400); assert.doesNotMatch(note.body, /[\u0000-\u001f\u007f‪-‮⁦-⁩]/);
  assert.equal(notificationFor({ status: 'on-track' }, sprint, tr), null);

  const fractional = analyze({ ...sprint, endDate: '2026-12-24T00:00:00Z' }, [{ key: 'A', summary: '', status: '', points: 6, category: 'indeterminate' }, { key: 'B', summary: '', status: '', points: 1.5, category: 'new' }], '2026-12-23', 4);
  assert.equal(paceText(fractional, tr), '7.5 SP left, capacity until the sprint end is 6 SP over 2 workdays counting half of today. Move out 1.5 SP by mid-workday, suggested 1.5 SP: B (1.5).');
  const short = analyze({ ...sprint, endDate: '2026-12-24T00:00:00Z' }, [{ key: 'A', summary: '', status: '', points: 30, category: 'indeterminate' }, { key: 'B', summary: '', status: '', points: 1, category: 'new' }, { key: 'C', summary: '', status: '', points: 0.5, category: 'new' }], '2026-12-23', 4);
  assert.equal(short.movePoints, 1.5); assert.equal(short.excess, 25.5); assert.equal(short.shownPoints, 1.5);
  assert.equal(paceText(short, tr), '31.5 SP left, capacity until the sprint end is 6 SP over 2 workdays counting half of today. Move out 25.5 SP by mid-workday, suggested 1.5 SP: B (1), C (0.5).');
  const middayNote = notificationFor(fractional, { id: '7', name: 'Sprint 12' }, tr);
  assert.equal(middayNote.body, '“Sprint 12”: 7.5 SP left, 6 SP fits in 2 workdays counting half of today. Move out by mid-workday: B (1.5).');
  assert.match(middayNote.signature, /\|midday\|/);

  const weekend = analyze({ ...sprint, endDate: '2026-12-29T00:00:00Z' }, [{ key: 'A', summary: '', status: '', points: 30, category: 'new' }], '2026-12-26', 8);
  assert.equal(paceText(weekend, tr), 'Today is a weekend day, so nothing needs to be moved. Workdays left in the sprint: 2.');
  assert.equal(notificationFor(weekend, { id: '7', name: 'Sprint 12' }, tr), null);
});

test('sprint carry-over groups the suggested issues per assignee with totals and an unassigned row', async () => {
  const { analyze } = await core;
  const end = { ...sprint, endDate: '2027-02-23T00:00:00.000Z' };
  const mk = (key, points, assignee, category = 'new') => ({ key, summary: '', status: '', points, category, assignee });
  const team = analyze(end, [
    mk('K-1', 5, { accountId: 'acc-beta', displayName: 'Beta Person1' }),
    mk('K-2', 8, { accountId: 'acc-alpha', displayName: 'Alpha Person1' }),
    mk('K-3', 3, { accountId: 'acc-beta', displayName: 'Beta Person1' }),
    mk('K-4', 4, null),
    mk('K-5', 1, { accountId: 'acc-gamma', displayName: 'Gamma Person1' }),
    mk('K-0', 10, null, 'indeterminate')
  ], '2027-02-22', 8);
  assert.equal(team.status, 'move');
  assert.equal(team.capacity, 16);
  assert.equal(team.excess, 15);
  assert.equal(team.movePoints, 17);
  assert.equal(team.carryOver.reduce((sum, row) => sum + row.points, 0), team.movePoints);
  assert.deepEqual(team.carryOver, [
    { id: 'acc-alpha', name: 'Alpha Person1', email: '', points: 8, issues: [{ key: 'K-2', points: 8 }] },
    { id: 'acc-beta', name: 'Beta Person1', email: '', points: 5, issues: [{ key: 'K-1', points: 5 }] },
    { id: '', name: '', email: '', points: 4, issues: [{ key: 'K-4', points: 4 }] }
  ]);
  const withUnassigned = analyze(end, [mk('K-6', 20, null)], '2027-02-22', 8);
  assert.equal(withUnassigned.status, 'move');
  assert.deepEqual(withUnassigned.carryOver, [{ id: '', name: '', email: '', points: 20, issues: [{ key: 'K-6', points: 20 }] }]);

  const quiet = { ...sprint, endDate: '2027-02-22T00:00:00.000Z' };
  const statuses = [
    analyze(quiet, [mk('K-7', 2, null)], '2027-02-22', 8),
    analyze(quiet, [], '2027-02-22', 8),
    analyze({ ...quiet, endDate: '' }, [mk('K-8', 2, null)], '2027-02-22', 8),
    analyze(quiet, [mk('K-9', 2, null)], '2027-02-27', 8),
    analyze(quiet, [mk('K-10', 2, null)], '2027-02-23', 8),
    analyze({ ...quiet, startDate: '2027-02-22T00:00:00.000Z' }, [mk('K-11', 2, null)], '2027-02-16', 8)
  ];
  assert.deepEqual(statuses.map(result => result.status), ['on-track', 'no-points', 'undated', 'weekend', 'overdue', 'upcoming']);
  for (const result of statuses) assert.deepEqual(result.carryOver, []);
});

test('sprint carry-over heading shows the listed total and the missing deficit, localized', async () => {
  const { translator, carryOverHeading } = await i18n;
  const ru = translator('ru'), en = translator('en');
  assert.equal(carryOverHeading({ midday: false, excess: 13, movePoints: 17 }, ru), 'Перенести задачи: Перенести на 17 SP');
  assert.equal(carryOverHeading({ midday: true, excess: 20, movePoints: 27 }, en), 'Move out by mid-workday: Move out 27 SP');
  assert.equal(carryOverHeading({ midday: true, excess: 26, movePoints: 5.5 }, ru), 'Перенести до середины рабочего дня: Перенести на 5.5 SP (не хватает 20.5 SP)');
  assert.equal(carryOverHeading({ midday: false, excess: 0.5, movePoints: 0.5 }, ru), 'Перенести задачи: Перенести на 0.5 SP');
  assert.equal(carryOverHeading({ midday: false, excess: 26, movePoints: 5.5 }, en), 'Move out issues: Move out 5.5 SP (still missing 20.5 SP)');
});

test('day view filters match assignee, status, type, priority and labels', async () => {
  const { issueFacets, issueMatches } = await core;
  const tr = value => value;
  const issue = { assignee: 'Fictional Ann', status: 'In Progress', type: 'Bug', priority: 'High', labels: ['regression', 'ui'] };
  assert.deepEqual(issueFacets(issue, tr), { assignee: 'Fictional Ann', status: 'In Progress', type: 'Bug', priority: 'High', label: ['regression', 'ui'] });
  assert.deepEqual(issueFacets({}, tr).status, 'Без статуса');
  assert.equal(issueMatches(issue, {}, tr), true);
  assert.equal(issueMatches(issue, { assignee: 'Fictional Ann', label: 'ui', priority: 'High' }, tr), true);
  assert.equal(issueMatches(issue, { label: 'bug' }, tr), false);
  assert.equal(issueMatches(issue, { status: 'Done' }, tr), false);
});

test('reminder drafts are localized, bounded and only for a valid assignee email', async () => {
  const { reminderDraft } = await i18n;
  const { translator } = await i18n;
  const person = { name: 'Fictional Ann', email: 'ann@example.test', issues: [{ key: 'ABC-1', summary: 'Fix login\nnow', due: '2026-12-20', overdueDays: 3, points: 2 }] };
  const ru = reminderDraft(person, { name: 'Sprint 12' }, translator('ru'));
  assert.equal(ru.to, 'ann@example.test');
  assert.match(ru.subject, /Просроченные задачи/); assert.match(ru.text, /ABC-1 Fix login now/); assert.match(ru.text, /2026-12-20/);
  const en = reminderDraft(person, { name: 'Sprint 12' }, translator('en'));
  assert.match(en.subject, /Overdue issues/); assert.match(en.text, /Fictional Ann/);
  assert.ok(ru.subject.length <= 200 && en.text.length <= 1500);
  assert.equal(reminderDraft({ ...person, email: 'not an email' }, null, translator('en')), null);
});
