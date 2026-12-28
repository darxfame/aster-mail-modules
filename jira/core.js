export const DEFAULT_POINTS_FIELD = 'customfield_10016';
export const DEFAULT_POINTS_PER_DAY = 8;
// shortcut: the host drops any network reply over 64 KiB and reports it as a network error; 20 issues with full status and assignee stay near 26 KiB, upgrade to field trimming if a page grows
export const MAX_ISSUES = 200;
export const PAGE_SIZE = 20;
export const MAX_PAGES = 10;

export function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function formatPoints(value) {
  return String(round2(Number(value) || 0));
}

// Same DNS-name rule as the host's wildcard optional origin, so any accepted address is also requestable.
const dnsHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;

export function serverOrigin(value) {
  if (typeof value !== 'string' || value.length > 300 || /[\s\\]/.test(value)) throw new Error('server');
  const text = value.trim();
  let url;
  try { url = new URL(/^https:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new Error('server'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) throw new Error('server');
  if (!dnsHost.test(url.hostname)) throw new Error('server');
  return url.origin;
}

// Jira Cloud uses Basic auth with the Atlassian email; Jira Server and Data Center use a bearer PAT.
export function isCloudServer(origin) {
  try { return new URL(origin).hostname.endsWith('.atlassian.net'); } catch { return false; }
}

export function emailText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 254 || /[\s:\u0000-\u001f\u007f]/.test(text) || !/^[^@]+@[^@]+$/.test(text)) throw new Error('email');
  return text;
}

export function tokenText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 4096 || /[\s:\u0000-\u001f\u007f]/.test(text)) throw new Error('token');
  return text;
}

export function boardId(value) {
  const text = typeof value === 'number' && Number.isInteger(value) ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^[1-9]\d{0,11}$/.test(text)) throw new Error('board');
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id > 2147483647) throw new Error('board');
  return id;
}

export function pointsField(value) {
  const field = typeof value === 'string' ? value.trim() : '';
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field) || ['__proto__', 'constructor', 'prototype'].includes(field)) throw new Error('field');
  return field;
}

export function pointsPerDay(value) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(text)) throw new Error('points');
  const points = Number(text.replace(',', '.'));
  if (!Number.isFinite(points) || points <= 0 || points > 100) throw new Error('points');
  return round2(points);
}

export function dateOnly(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(value);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]) - 1, day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

const DAY_MS = 86400000;
function utcMs(day) { return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))); }
function shiftDay(day, delta) { return new Date(utcMs(day) + delta * DAY_MS).toISOString().slice(0, 10); }

export function workdaysBetween(from, to) {
  if (!dateOnly(from) || !dateOnly(to)) return 0;
  const start = utcMs(from), end = utcMs(to);
  if (start > end) return 0;
  const total = Math.floor((end - start) / DAY_MS) + 1;
  const fullWeeks = Math.floor(total / 7);
  let count = fullWeeks * 5;
  const startDay = new Date(start).getUTCDay();
  for (let index = fullWeeks * 7; index < total; index++) {
    const weekday = (startDay + index) % 7;
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

export function selectSprint(values) {
  if (!Array.isArray(values)) return null;
  const active = values.filter(sprint => sprint && typeof sprint === 'object' && !Array.isArray(sprint) && sprint.state === 'active' &&
    (Number.isSafeInteger(sprint.id) && sprint.id > 0 || typeof sprint.id === 'string' && /^[1-9]\d{0,11}$/.test(sprint.id)));
  if (!active.length) return null;
  const stamp = sprint => { const value = typeof sprint.startDate === 'string' ? Date.parse(sprint.startDate) : NaN; return Number.isFinite(value) ? value : -Infinity; };
  // Sort is stable: active sprints without dates keep API order after dated ones.
  const chosen = [...active].sort((a, b) => stamp(b) - stamp(a))[0];
  return {
    id: String(chosen.id),
    name: cleanText(chosen.name, 120) || 'Sprint',
    startDate: dateOnly(chosen.startDate) || '',
    endDate: dateOnly(chosen.endDate) || ''
  };
}

export function normalizeIssue(raw, field) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const key = cleanText(raw.key, 64);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(key)) return null;
  const fields = raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields) ? raw.fields : {};
  const statusObject = fields.status && typeof fields.status === 'object' && !Array.isArray(fields.status) ? fields.status : {};
  const categoryObject = statusObject.statusCategory && typeof statusObject.statusCategory === 'object' && !Array.isArray(statusObject.statusCategory) ? statusObject.statusCategory : {};
  const categoryKey = typeof categoryObject.key === 'string' ? categoryObject.key : '';
  const category = ['done', 'new', 'indeterminate'].includes(categoryKey) ? categoryKey : 'unknown';
  const person = fields.assignee && typeof fields.assignee === 'object' && !Array.isArray(fields.assignee) ? fields.assignee : null;
  const assignee = person ? {
    accountId: cleanText(person.accountId, 128),
    name: cleanText(person.name, 128),
    key: cleanText(person.key, 128),
    emailAddress: cleanText(person.emailAddress, 254),
    displayName: cleanText(person.displayName, 128)
  } : null;
  const value = fields[field];
  let points = null;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000) points = round2(value);
  else if (typeof value === 'string' && /^\d{1,5}(?:[.,]\d{1,2})?$/.test(value.trim())) {
    const parsed = Number(value.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10000) points = round2(parsed);
  }
  return { key, summary: cleanText(fields.summary, 160), status: cleanText(statusObject.name, 60), points, category, assignee };
}

const PROFILE_FIELDS = ['accountId', 'name', 'key', 'emailAddress', 'displayName'];

export function normalizeProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const profile = {};
  for (const field of PROFILE_FIELDS) {
    const value = cleanText(raw[field], 254).toLowerCase();
    if (value) profile[field] = value;
  }
  return Object.keys(profile).length ? profile : null;
}

export function isMyIssue(issue, profile) {
  return Boolean(profile && issue?.assignee) && PROFILE_FIELDS.some(field => {
    const value = cleanText(issue.assignee[field], 254).toLowerCase();
    return Boolean(value) && value === profile[field];
  });
}

export function sortIssues(issues, profile) {
  // Mine first, then other open work, then other done; equal groups keep Jira board order (stable sort).
  const group = issue => isMyIssue(issue, profile) ? 0 : issue.category === 'done' ? 2 : 1;
  const status = { indeterminate: 0, new: 1, unknown: 2, done: 3 };
  return [...(issues || [])].sort((a, b) => group(a) - group(b) || (status[a.category] ?? 2) - (status[b.category] ?? 2));
}

export function analyze(sprint, issues, today, perDay = DEFAULT_POINTS_PER_DAY) {
  const day = dateOnly(today);
  const units = pointsPerDay(perDay);
  if (!day) throw new Error('today');
  let totalPoints = 0, donePoints = 0, remainingPoints = 0, missingPoints = 0;
  for (const issue of issues || []) {
    if (!issue || issue.points == null) { missingPoints++; continue; }
    totalPoints += issue.points;
    if (issue.category === 'done') donePoints += issue.points;
    else remainingPoints += issue.points;
  }
  totalPoints = round2(totalPoints); donePoints = round2(Math.min(donePoints, totalPoints)); remainingPoints = round2(Math.max(0, totalPoints - donePoints));
  // Fractional story points allow half-day capacity, so the check happens at mid-workday.
  const halfDay = (issues || []).some(issue => issue && issue.category !== 'done' && issue.points != null && Math.abs(issue.points - Math.round(issue.points)) > 1e-9);
  const base = { totalPoints, donePoints, remainingPoints, missingPoints, halfDay };
  if (totalPoints <= 0) return { ...base, status: 'no-points', suggestions: [] };
  if (remainingPoints <= 0) return { ...base, status: 'complete', suggestions: [] };
  const start = dateOnly(sprint?.startDate), end = dateOnly(sprint?.endDate);
  if (!start || !end || end < start) return { ...base, status: 'undated', suggestions: [] };
  const totalWorkdays = workdaysBetween(start, end);
  if (totalWorkdays <= 0) return { ...base, status: 'undated', suggestions: [] };
  let elapsedWorkdays, remainingWorkdays;
  if (day < start) { elapsedWorkdays = 0; remainingWorkdays = totalWorkdays; }
  else if (day > end) { elapsedWorkdays = totalWorkdays; remainingWorkdays = 0; }
  else { elapsedWorkdays = workdaysBetween(start, shiftDay(day, -1)); remainingWorkdays = workdaysBetween(day, end); }
  const midday = halfDay && day >= start && day <= end && remainingWorkdays > 0;
  const capacity = round2((midday ? remainingWorkdays - 0.5 : remainingWorkdays) * units);
  const expectedDone = round2(totalPoints * elapsedWorkdays / totalWorkdays);
  const excess = round2(Math.max(0, remainingPoints - capacity));
  const requiredPerDay = remainingWorkdays > 0 ? round2(remainingPoints / remainingWorkdays) : null;
  const metrics = { ...base, midday, totalWorkdays, elapsedWorkdays, remainingWorkdays, capacity, expectedDone, excess, requiredPerDay };
  if (day < start) return { ...metrics, status: 'upcoming', suggestions: [] };
  // No move recommendations or overdue reminders on weekends.
  const weekday = new Date(utcMs(day)).getUTCDay();
  if (weekday === 0 || weekday === 6) return { ...metrics, status: 'weekend', suggestions: [] };
  if (remainingWorkdays === 0) return { ...metrics, status: 'overdue', suggestions: [] };
  if (excess > 0) {
    const suggestions = [];
    let covered = 0;
    const candidates = (issues || []).filter(issue => issue.category === 'new' && issue.points > 0)
      .sort((a, b) => b.points - a.points || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const issue of candidates) {
      if (covered >= excess) break;
      suggestions.push({ key: issue.key, summary: issue.summary, status: issue.status, points: issue.points });
      covered = round2(covered + issue.points);
    }
    if (suggestions.length) return { ...metrics, status: 'move', suggestions, movePoints: round2(covered) };
    return { ...metrics, status: 'behind', suggestions: [] };
  }
  return { ...metrics, status: 'on-track', suggestions: [] };
}
