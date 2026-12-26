import {
  DEFAULT_POINTS_FIELD, DEFAULT_POINTS_PER_DAY, MAX_ISSUES, PAGE_SIZE, MAX_PAGES,
  serverOrigin, isCloudServer, emailText, tokenText, boardId, pointsField, pointsPerDay,
  selectSprint, normalizeIssue, normalizeProfile, sortIssues, analyze
} from './core.js';
import { translator, notificationFor } from './i18n.js';

const POLL_MS = 5 * 60000;

function todayIn(timeZone) {
  try {
    const text = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  } catch { /* Fall back to UTC. */ }
  return new Date().toISOString().slice(0, 10);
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

export async function activate(api) {
  const read = async () => (await api.call('storage.get')) || {};
  const write = value => api.call('storage.set', value);
  // Unapproved server settings live only in memory, so a token never reaches storage before the native grant.
  let pending = null;
  let lastSignature = null;
  let refreshing = null;

  const safe = state => ({
    server: state.server || '',
    email: state.email || '',
    boardId: state.boardId ? String(state.boardId) : '',
    pointsField: state.pointsField || DEFAULT_POINTS_FIELD,
    pointsPerDay: state.pointsPerDay ?? DEFAULT_POINTS_PER_DAY,
    notify: state.notify !== false,
    hasToken: Boolean(state.token),
    pendingServer: pending?.server || ''
  });
  const stored = state => ({
    server: state.server, email: state.email, token: state.token, boardId: state.boardId,
    pointsField: state.pointsField, pointsPerDay: state.pointsPerDay, notify: state.notify !== false
  });
  const validStored = state => Boolean(state.server && state.token && state.boardId && state.pointsField && state.pointsPerDay && (!isCloudServer(state.server) || state.email));

  async function refreshSprint() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const state = await read();
        if (pending) return { ...safe(state), error: 'pending' };
        if (!validStored(state)) return { ...safe(state), error: 'setup' };
        const origin = state.server, auth = isCloudServer(origin) ? { basic: { username: state.email, password: state.token } } : { bearer: state.token };
        const get = url => api.call('network.request', { url, method: 'GET', ...auth });
        const context = await api.call('ui.context');
        const tr = translator(context.language);
        let board;
        try { board = await get(`${origin}/rest/agile/1.0/board/${state.boardId}/sprint?state=active`); }
        catch (error) { return { ...safe(state), ...mapError(error) }; }
        const list = Array.isArray(board?.values) ? board.values : Array.isArray(board?.sprints) ? board.sprints : null;
        if (!list) return { ...safe(state), error: 'bad-response' };
        const sprint = selectSprint(list);
        if (!sprint) {
          lastSignature = null;
          return { ...safe(state), sprint: null, issues: [], analysis: null, truncated: false, updatedAt: new Date().toISOString() };
        }
        let profile = isCloudServer(origin) ? normalizeProfile({ emailAddress: state.email }) : null;
        try { profile = normalizeProfile(await get(`${origin}/rest/api/2/myself`)) || profile; }
        catch { /* Without a Jira profile, issues are sorted by status only. */ }
        let startAt = 0, pages = 0, truncated = false, total = null;
        const issues = [], seen = new Set();
        while (pages < MAX_PAGES && issues.length < MAX_ISSUES) {
          let page;
          try {
            page = await get(`${origin}/rest/agile/1.0/sprint/${encodeURIComponent(sprint.id)}/issue?fields=summary,status,assignee,${encodeURIComponent(state.pointsField)}&startAt=${startAt}&maxResults=${PAGE_SIZE}`);
          } catch (error) { return { ...safe(state), ...mapError(error) }; }
          if (!page || !Array.isArray(page.issues)) return { ...safe(state), error: 'bad-response' };
          if (Number.isSafeInteger(page.total) && page.total >= 0) total = page.total;
          pages++;
          for (const raw of page.issues) {
            const issue = normalizeIssue(raw, state.pointsField);
            if (!issue || seen.has(issue.key)) continue;
            if (issues.length >= MAX_ISSUES) { truncated = true; break; }
            seen.add(issue.key); issues.push(issue);
          }
          startAt += page.issues.length;
          if (page.issues.length < PAGE_SIZE) break;
          if (pages >= MAX_PAGES || issues.length >= MAX_ISSUES) { truncated = true; break; }
        }
        if (total !== null && total > issues.length) truncated = true;
        const ordered = sortIssues(issues, profile);
        const analysis = analyze(sprint, ordered, todayIn(context.timeZone), state.pointsPerDay);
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
        return { ...safe(state), sprint, issues: ordered, analysis, truncated, updatedAt: new Date().toISOString() };
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  // shortcut: API 1 has no background scheduler, so reminders fire only while the module runtime is alive
  const timer = setInterval(() => { refreshSprint().catch(() => {}); }, POLL_MS);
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
      const provided = typeof input.token === 'string' ? input.token.trim() : '';
      if (provided) { try { token = tokenText(provided); } catch { return { ...safe(state), error: 'token' }; } }
      else if (state.server === server && state.token) token = state.token;
      else return { ...safe(state), error: 'token' };
      const next = { server, email, token, boardId: id, pointsField: field, pointsPerDay: perDay, notify: input.notify !== false };
      if (server !== state.server) {
        pending = next;
        return { ...safe(state), needsApproval: true, pendingServer: server };
      }
      pending = null;
      await write(stored(next));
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
      return { ...safe(next), saved: true, message: tr('Сервер Jira разрешён. Настройки сохранены.') };
    },
    'clear-token': async () => {
      const state = await read();
      pending = null;
      const next = { ...state, token: '' };
      await write(stored(next));
      return safe(next);
    },
    reset: async input => {
      if (input?.confirm !== true) return { ...safe(await read()), error: 'confirm' };
      pending = null; lastSignature = null;
      await write({});
      return safe({});
    },
    refresh: refreshSprint
  } };
}
