import {
  DEFAULT_POINTS_FIELD, DEFAULT_POINTS_PER_DAY, MAX_ISSUES, PAGE_SIZE, MAX_PAGES,
  serverOrigin, isCloudServer, emailText, tokenText, boardId, pointsField, pointsPerDay, cleanText,
  selectSprint, normalizeIssue, normalizeProfile, sortIssues, analyze, riskOf, summarize, assigneeName, personCapacity
} from './core.js';
import { translator, notificationFor } from './i18n.js';

const POLL_MS = 5 * 60000;
// shortcut: the host caps a module reply at 64 KiB, so the result leaves headroom for the envelope
const RESPONSE_BUDGET = 60000;
const ISSUE_FIELDS = 'summary,status,assignee,issuetype,priority,labels,parent,components,subtasks,duedate,statuscategorychangedate,issuelinks';
// shortcut: page budget is in UTF-8 bytes with headroom for the page JSON wrapper; upgrade to a per-page check if a page can exceed the host cap after measurement
const PAGE_BUDGET = 50000;
// shortcut: cache lives one minute in memory; upgrade only if views must open offline
const CACHE_MS = 60000;

function todayIn(timeZone, date = new Date()) {
  try {
    const text = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  } catch { /* Fall back to UTC. */ }
  return date.toISOString().slice(0, 10);
}

function mapError(error) {
  if (error?.code === 'network-unknown') return { error: 'network' };
  if (['permission-denied', 'module-request-rejected'].includes(error?.code)) return { error: 'approval' };
  if (error?.code === 'rate-limit') return { error: 'rate' };
  if (error?.code === 'http-error') {
    const status = error.status;
    const code = [401, 403].includes(status) ? 'auth' : status === 404 ? 'notfound' : status === 429 ? 'rate' : status >= 500 ? 'server' : 'http';
    return { error: code, ...(Number.isInteger(status) && status >= 400 && status <= 599 ? { status } : {}) };
  }
  return { error: 'http' };
}

function detectPointsField(fields) {
  if (!Array.isArray(fields)) return null;
  const candidates = fields.filter(field => field && typeof field.id === 'string' && /^customfield_\d+$/.test(field.id) &&
    typeof field.name === 'string' && /story\s*points?|story point estimate/i.test(field.name));
  const best = candidates.find(field => /^story points?$/i.test(field.name.trim())) || candidates[0];
  try { return best ? pointsField(best.id) : null; } catch { return null; }
}

// Every field the day view filters or flags on; risk is relative to today, so it travels with the snapshot.
function compactIssue(issue, today) {
  const risk = riskOf(issue, today);
  return {
    key: issue.key, summary: issue.summary, status: issue.status, points: issue.points, category: issue.category,
    type: issue.type, priority: issue.priority, labels: issue.labels, epic: issue.epic, components: issue.components,
    assignee: issue.assignee ? assigneeName(issue.assignee) : '', due: issue.due, blocked: risk.blocked,
    daysInStatus: risk.daysInStatus, stale: risk.stale, overdueDays: risk.overdueDays, overdue: risk.overdue,
    subtasks: issue.subtasks
  };
}
const EMPTY_SUMMARY = summarize([], '2000-01-01');

function fitResult(result) {
  const size = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const fitted = { ...result, issues: result.issues };
  while (fitted.issues.length > 1 && size(fitted) > RESPONSE_BUDGET) {
    fitted.issues = fitted.issues.slice(0, -1);
    fitted.truncated = true;
  }
  return fitted;
}

export async function activate(api, options = {}) {
  const read = async () => (await api.call('storage.get')) || {};
  const write = value => api.call('storage.set', value);
  const now = () => typeof options.now === 'function' ? options.now() : new Date();
  // Unapproved server settings live only in memory, so a token never reaches storage before the native grant.
  let pending = null;
  let lastSignature = null;
  let refreshing = null;
  let cache = null;

  const safe = state => ({
    server: state.server || '',
    email: state.email || '',
    owner: state.owner || '',
    boardId: state.boardId ? String(state.boardId) : '',
    pointsField: state.pointsField || DEFAULT_POINTS_FIELD,
    pointsPerDay: state.pointsPerDay ?? DEFAULT_POINTS_PER_DAY,
    notify: state.notify !== false,
    hasToken: Boolean(state.token),
    pendingServer: pending?.server || ''
  });
  const stored = state => ({
    server: state.server, email: state.email, owner: state.owner || '', token: state.token, boardId: state.boardId,
    pointsField: state.pointsField, pointsPerDay: state.pointsPerDay, notify: state.notify !== false
  });
  const validStored = state => Boolean(state.server && state.token && state.boardId && state.pointsField && state.pointsPerDay && (!isCloudServer(state.server) || state.email));

  async function refreshSprint(input = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const state = await read();
        if (pending) { cache = null; return { ...safe(state), error: 'pending' }; }
        if (!validStored(state)) { cache = null; return { ...safe(state), error: 'setup' }; }
        const context = await api.call('ui.context');
        const tr = translator(context.language);
        const stamp = now();
        const key = JSON.stringify([state.server, state.email, state.owner || '', state.boardId, state.pointsField, state.pointsPerDay, state.notify !== false, context.timeZone, context.language]);
        if (!input?.force && cache && cache.key === key && stamp.getTime() >= cache.at && stamp.getTime() - cache.at < CACHE_MS) return cache.result;
        cache = null;
        const fail = value => { cache = null; return value; };
        const summary = { team: [], unassigned: { open: 0, remaining: 0 }, structure: EMPTY_SUMMARY.structure, overdue: [] };
        const origin = state.server, auth = isCloudServer(origin) ? { basic: { username: state.email, password: state.token } } : { bearer: state.token };
        const get = url => api.call('network.request', { url, method: 'GET', ...auth });
        let board;
        try { board = await get(`${origin}/rest/agile/1.0/board/${state.boardId}/sprint?state=active`); }
        catch (error) { return fail({ ...safe(state), ...mapError(error) }); }
        const list = Array.isArray(board?.values) ? board.values : Array.isArray(board?.sprints) ? board.sprints : null;
        if (!list) return fail({ ...safe(state), error: 'bad-response' });
        const sprint = selectSprint(list);
        if (!sprint) {
          lastSignature = null;
          const empty = { ...safe(state), sprint: null, issues: [], analysis: null, truncated: false, total: 0, loadedTotal: 0, effectivePointsField: state.pointsField, ...summary, updatedAt: stamp.toISOString() };
          cache = { key, result: empty, at: now().getTime() };
          return empty;
        }
        // An explicit owner replaces /myself, which fails or returns a service account for some tokens.
        const owner = cleanText(state.owner, 254).toLowerCase();
        let profile = owner ? normalizeProfile({ accountId: owner, name: owner, key: owner, emailAddress: owner, displayName: owner }) : null;
        if (!owner) {
          profile = isCloudServer(origin) ? normalizeProfile({ emailAddress: state.email }) : null;
          for (const version of ['2', '3']) {
            try { profile = normalizeProfile(await get(`${origin}/rest/api/${version}/myself`)) || profile; break; }
            catch { /* Without a Jira profile, issues are sorted by status only. */ }
          }
        }
        const loadIssues = async field => {
          let startAt = 0, pages = 0, truncated = false, total = null;
          const issues = [], seen = new Set(), encoder = new TextEncoder();
          const issueURL = (from, max) => `${origin}/rest/agile/1.0/sprint/${encodeURIComponent(sprint.id)}/issue?fields=${ISSUE_FIELDS},${encodeURIComponent(field)}&startAt=${from}&maxResults=${max}`;
          // Full status and issue links make one issue 4-5 KiB on Jira Cloud, so a fixed page size can exceed the
          // host's 64 KiB reply cap and surface as a network error; size each page by the heaviest issue seen and
          // shrink a failed page instead of giving up.
          let pageSize = PAGE_SIZE, cap = PAGE_SIZE, heaviest = 0;
          while (pages < MAX_PAGES && issues.length < MAX_ISSUES) {
            let page, requested = pageSize;
            const asked = now().getTime();
            try { page = await get(issueURL(startAt, pageSize)); }
            catch (error) {
              // An oversized page is cancelled as soon as the host sees 64 KiB; anything slower is a real network
              // failure or timeout, and retrying it would burn the command's 30 second budget.
              if (error?.code !== 'network-unknown' || pageSize === 1 || now().getTime() - asked > 10000) return { error };
              // A later page can be heavier than the one that sized it; retry this offset in smaller slices.
              cap = pageSize - 1;
              pageSize = Math.max(1, Math.floor(pageSize / 2));
              continue;
            }
            if (!page || !Array.isArray(page.issues)) return { bad: true };
            if (Number.isSafeInteger(page.total) && page.total >= 0) total = page.total;
            pages++;
            if (page.issues.length) {
              heaviest = Math.max(heaviest, ...page.issues.map(item => encoder.encode(JSON.stringify(item)).length));
              pageSize = Math.max(1, Math.min(cap, Math.floor(PAGE_BUDGET / heaviest)));
            }
            for (const raw of page.issues) {
              const issue = normalizeIssue(raw, field);
              if (!issue || seen.has(issue.key)) continue;
              if (issues.length >= MAX_ISSUES) { truncated = true; break; }
              seen.add(issue.key); issues.push(issue);
            }
            startAt += page.issues.length;
            if (page.issues.length < requested) break;
            if (pages >= MAX_PAGES || issues.length >= MAX_ISSUES) { truncated = true; break; }
          }
          if (total !== null && total > issues.length) truncated = true;
          return { issues, total, truncated };
        };
        let field = state.pointsField;
        let loaded = await loadIssues(field);
        if (loaded.error) return fail({ ...safe(state), ...mapError(loaded.error) });
        if (loaded.bad) return fail({ ...safe(state), error: 'bad-response' });
        // A configured field that yields no estimates is usually the wrong custom field ID.
        if (loaded.issues.length && loaded.issues.every(issue => issue.points == null)) {
          let fields = null;
          for (const version of ['2', '3']) {
            try { fields = await get(`${origin}/rest/api/${version}/field`); break; }
            catch { /* The field list is optional; keep the configured field on failure. */ }
          }
          const detected = detectPointsField(fields);
          if (detected && detected !== field) {
            const retry = await loadIssues(detected);
            if (retry.error) return fail({ ...safe(state), ...mapError(retry.error) });
            if (retry.bad) return fail({ ...safe(state), error: 'bad-response' });
            field = detected;
            loaded = retry;
          }
        }
        const today = todayIn(context.timeZone, stamp);
        const ordered = sortIssues(loaded.issues, profile);
        const analysis = analyze(sprint, ordered, today, state.pointsPerDay);
        const team = summarize(ordered, today, personCapacity(analysis, state.pointsPerDay));
        Object.assign(summary, { team: team.team, unassigned: team.unassigned, structure: team.structure, overdue: team.overdue });
        if (state.notify !== false) {
          const note = notificationFor(analysis, sprint, tr);
          if (note) {
            if (note.signature !== lastSignature) {
              try {
                const result = await api.call('notifications.show', { title: note.title, body: note.body });
                if (result?.shown === true) lastSignature = note.signature;
              } catch { /* Notification failure must not block sprint refresh. */ }
            }
          } else lastSignature = null;
        } else lastSignature = null;
        const result = fitResult({
          ...safe(state), sprint, issues: ordered.map(issue => compactIssue(issue, today)), analysis, ...summary,
          truncated: loaded.truncated, total: loaded.total, loadedTotal: loaded.issues.length, effectivePointsField: field,
          updatedAt: stamp.toISOString()
        });
        cache = { key, result, at: now().getTime() };
        return result;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  // shortcut: API 1 has no background scheduler, so reminders fire only while the module runtime is alive
  const timer = setInterval(() => { refreshSprint({ force: true }).catch(() => {}); }, POLL_MS);
  timer.unref?.();

  return { commands: {
    settings: async () => safe(await read()),
    save: async (input = {}) => {
      const state = await read();
      let server, email, token, id, field, perDay;
      try {
        server = serverOrigin(input.server);
        email = isCloudServer(server) ? emailText(input.email) : '';
        id = boardId(input.boardId);
        field = pointsField(input.pointsField);
        perDay = pointsPerDay(input.pointsPerDay);
      } catch (error) { return { ...safe(state), error: error.message }; }
      const owner = cleanText(input.owner, 254);
      const provided = typeof input.token === 'string' ? input.token.trim() : '';
      if (provided) { try { token = tokenText(provided); } catch { return { ...safe(state), error: 'token' }; } }
      else if (state.server === server && state.token) token = state.token;
      else return { ...safe(state), error: 'token' };
      const next = { server, email, owner, token, boardId: id, pointsField: field, pointsPerDay: perDay, notify: input.notify !== false };
      if (server !== state.server) {
        pending = next;
        cache = null;
        return { ...safe(state), needsApproval: true, pendingServer: server };
      }
      pending = null;
      await write(stored(next));
      cache = null;
      return { ...safe(next), saved: true };
    },
    'approve-server': async () => {
      const tr = translator((await api.call('ui.context')).language);
      const state = await read();
      if (!pending) return { ...safe(state), error: true, code: 'no-pending', message: tr('Нет сервера, ожидающего подтверждения.') };
      const next = pending;
      let granted = false;
      try { granted = Boolean((await api.call('network.requestOrigin', { origin: next.server }))?.granted); }
      catch { return { ...safe(state), needsApproval: true, error: true, code: 'approval', message: tr('Не удалось запросить доступ к серверу Jira.') }; }
      if (!granted) return { ...safe(state), needsApproval: true, error: true, code: 'approval', message: tr('Доступ к серверу Jira не разрешён. Настройки не изменены.') };
      await write(stored(next));
      pending = null;
      cache = null;
      return { ...safe(next), saved: true, message: tr('Сервер Jira разрешён. Настройки сохранены.') };
    },
    'clear-token': async () => {
      const state = await read();
      pending = null;
      const next = { ...state, token: '' };
      await write(stored(next));
      cache = null;
      return safe(next);
    },
    reset: async input => {
      if (input?.confirm !== true) return { ...safe(await read()), error: 'confirm' };
      pending = null; lastSignature = null; cache = null;
      await write({});
      return safe({});
    },
    refresh: refreshSprint
  } };
}
