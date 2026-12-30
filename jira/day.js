import { translator, errorText, paceText, fill, reminderDraft } from './i18n.js';
import { FILTER_FIELDS, formatPoints, cleanText, issueFacets, issueMatches } from './core.js';
const $ = selector => document.querySelector(selector);
const bridge = window.asterModule;
let tr = value => value, busy = false, server = '', current = null, tab = 'board';
const filters = Object.fromEntries(FILTER_FIELDS.map(name => [name, '']));
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const statusOf = issue => cleanText(issue.status, 60) || tr('Без статуса');
const flagValues = issue => issueFacets(issue, tr);
function applyFilters() {
  const active = Object.fromEntries(FILTER_FIELDS.map(name => [name, filters[name]]));
  return (current?.issues || []).filter(issue => issueMatches(issue, active, tr));
}
function riskFlag(text, urgent) {
  return el('span', urgent ? 'flag flag-urgent' : 'flag', text);
}

function card(issue) {
  const item = el('button', 'card');
  item.type = 'button'; item.dataset.key = issue.key; item.title = tr('Открыть в Jira');
  item.append(el('span', 'card-key', issue.key), el('span', 'card-summary', issue.summary || ''));
  item.append(el('span', 'card-points', issue.points == null ? tr('нет оценки') : `${formatPoints(issue.points)} SP`));
  const flags = [];
  if (issue.overdue) flags.push(riskFlag(fill(tr('просрочено {days} дн.'), { days: issue.overdueDays }), true));
  if (issue.blocked) flags.push(riskFlag(tr('заблокирована'), true));
  if (issue.stale) flags.push(riskFlag(fill(tr('{days} дн. без движения'), { days: issue.daysInStatus }), false));
  if (flags.length) item.append(el('span', 'card-flags'), ...flags);
  return item;
}
function column(name, issues) {
  const section = el('section', 'column');
  const header = el('header');
  const estimated = issues.filter(issue => issue.points != null);
  const points = estimated.reduce((sum, issue) => sum + issue.points, 0);
  header.append(el('span', 'column-name', name), el('span', 'column-meta', String(issues.length) + (estimated.length ? ` · ${formatPoints(points)} SP` : '')));
  const list = el('div', 'cards');
  list.append(...issues.map(card));
  section.append(header, list);
  return section;
}
function boardColumns(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const name = statusOf(issue);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(issue);
  }
  return [...groups].map(([name, group]) => column(name, group));
}

function renderFilters() {
  const issues = current?.issues || [];
  for (const name of FILTER_FIELDS) {
    const select = $(`#filter-${name}`);
    const values = new Set();
    for (const issue of issues) for (const value of [].concat(flagValues(issue)[name])) if (value) values.add(value);
    const options = [new Option(tr('Все'), '')];
    for (const value of [...values].sort((a, b) => a.localeCompare(b))) options.push(new Option(value, value));
    select.replaceChildren(...options);
    if (!values.has(filters[name])) filters[name] = '';
    select.value = filters[name];
  }
}

function renderBoard(issues) {
  const board = $('#board');
  if (issues.length) board.replaceChildren(...boardColumns(issues));
  else { const empty = el('p', 'note', tr('Нет задач под фильтры.')); board.replaceChildren(empty); }
}
function renderTeam(result) {
  const overdue = $('#overdue');
  const people = Array.isArray(result.overdue) ? result.overdue : [];
  overdue.hidden = !people.length;
  overdue.replaceChildren(...(people.length ? [el('h4', null, tr('Просроченные задачи'))] : []), ...people.map((person, index) => {
    const row = el('div', 'overdue-person');
    const issues = (person.issues || []).map(issue => `${issue.key}${issue.due ? ` — ${issue.due}` : ''} (${fill(tr('{days} дн.'), { days: issue.overdueDays })})`).join('; ');
    row.append(el('span', 'person-name', cleanText(person.name, 80)), el('span', 'person-issues', issues));
    const button = el('button', null, tr('Написать напоминание'));
    button.type = 'button'; button.dataset.overdue = String(index);
    if (!person.email) { button.disabled = true; button.title = tr('В профиле Jira нет почты исполнителя.'); }
    row.append(button);
    return row;
  }));
  const workload = $('#workload');
  const team = Array.isArray(result.team) ? result.team : [];
  workload.replaceChildren(el('h4', null, tr('Команда')));
  if (!team.length) workload.append(el('p', 'note', tr('Нет задач с исполнителями.')));
  for (const person of team) {
    const row = el('div', 'person-row');
    row.append(el('span', 'person-name', cleanText(person.name, 80)));
    const flags = [];
    if (person.overloaded) flags.push(riskFlag(tr('перегрузка'), true));
    if (person.overdue) flags.push(riskFlag(fill(tr('просрочено: {count}'), { count: person.overdue }), true));
    if (person.stuck) flags.push(riskFlag(fill(tr('без движения: {count}'), { count: person.stuck }), false));
    if (person.idle) flags.push(riskFlag(tr('нет задач'), false));
    if (flags.length) row.append(el('span', 'flags'), ...flags);
    row.append(el('span', 'person-meta', fill(tr('в работе {open} · {points} SP · закрыто {done}'), { open: person.open, points: formatPoints(person.remaining), done: person.done })));
    workload.append(row);
  }
  if (result.unassigned?.open) {
    workload.append(el('p', 'note', `${tr('Без исполнителя')}: ${fill(tr('в работе {open} · {points} SP · закрыто {done}'), { open: result.unassigned.open, points: formatPoints(result.unassigned.remaining), done: 0 })}`));
  }
}
function renderStructure(result) {
  const structure = result.structure || {};
  const box = $('#structure');
  const types = structure.types || {};
  const typeNames = { bug: 'Баги', story: 'Истории', task: 'Задачи', other: 'Прочее' };
  const sections = [];
  sections.push(el('p', null, Object.entries(typeNames).map(([key, name]) => {
    const row = types[key] || { total: 0, done: 0 };
    return `${tr(name)}: ${fill(tr('{done} из {total} закрыто'), { done: row.done, total: row.total })}`;
  }).join(' · ')));
  const closers = Array.isArray(structure.closers) ? structure.closers : [];
  if (closers.length) {
    const section = el('section');
    section.append(el('h4', null, tr('Кто закрывает')), ...closers.map(row => el('div', 'person-meta',
      `${cleanText(row.name, 80)} — ${fill(tr('баги {bug} · истории {story} · задачи {task} · прочее {other}'), { bug: row.bug, story: row.story, task: row.task, other: row.other })}`)));
    sections.push(section);
  }
  const list = (title, rows) => {
    if (!Array.isArray(rows) || !rows.length) return;
    sections.push(el('p', null, `${tr(title)}: ${rows.map(([name, count]) => `${name} (${count})`).join(', ')}`));
  };
  list('Приоритеты', structure.priorities);
  list('Эпики', structure.epics);
  list('Компоненты', structure.components);
  list('Метки', structure.labels);
  if (structure.subtasks?.total) sections.push(el('p', null, `${tr('Подзадачи')}: ${fill(tr('{done} из {total} закрыто'), { done: structure.subtasks.done, total: structure.subtasks.total })}`));
  box.replaceChildren(...sections);
}

function showTab(name) {
  tab = ['board', 'team', 'structure'].includes(name) ? name : 'board';
  for (const button of document.querySelectorAll('#tabs [data-tab]')) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  $('#board').hidden = tab !== 'board';
  $('#team').hidden = tab !== 'team';
  $('#structure').hidden = tab !== 'structure';
  $('#filters').hidden = tab !== 'board';
}
function refreshView() {
  if (!current) return;
  if (tab === 'team') renderTeam(current);
  else if (tab === 'structure') renderStructure(current);
  else renderBoard(applyFilters());
}
function renderCarryOver(analysis) {
  const box = $('#carry-over');
  const people = analysis.status === 'move' && Array.isArray(analysis.carryOver) ? analysis.carryOver : [];
  box.hidden = !people.length;
  if (!people.length) { box.replaceChildren(); return; }
  const heading = `${tr(analysis.midday ? 'Перенести до середины рабочего дня' : 'Перенести задачи')}: ${fill(tr('Перенести на {points} SP'), { points: formatPoints(analysis.excess) })}`;
  box.replaceChildren(el('h4', null, heading), ...people.map(person => {
    const row = el('div', 'carry-over-person');
    const issues = (person.issues || []).map(issue => `${issue.key} (${formatPoints(issue.points)})`).join(', ');
    row.append(el('span', 'person-name', person.id ? cleanText(person.name, 80) : tr('Без исполнителя')), el('span', 'carry-over-points', `${formatPoints(person.points)} SP`), el('span', 'person-issues', issues));
    return row;
  }));
}
function render(result) {
  const analysis = result?.analysis;
  $('#content').hidden = !result?.sprint;
  if (!result?.sprint) { $('#sprint').textContent = ''; $('#status').textContent = tr('Активный спринт не найден.'); $('#status').classList.remove('error'); return; }
  $('#status').textContent = ''; $('#status').classList.remove('error');
  const sprint = result.sprint;
  server = result.server || '';
  current = result;
  $('#sprint').textContent = [tr('Спринт:') + ' ' + cleanText(sprint.name, 120), [sprint.startDate, sprint.endDate].filter(Boolean).join(' — ')].filter(Boolean).join(' · ');
  $('#progress').max = Math.max(1, analysis.totalPoints);
  $('#progress').value = analysis.donePoints;
  $('#done-label').textContent = fill(tr('Выполнено {done} из {total} SP'), { done: formatPoints(analysis.donePoints), total: formatPoints(analysis.totalPoints) });
  $('#days').textContent = analysis.remainingWorkdays == null ? '—' : String(analysis.remainingWorkdays);
  $('#capacity').textContent = analysis.capacity == null ? '—' : `${formatPoints(analysis.capacity)} SP`;
  const issues = Array.isArray(result.issues) ? result.issues : [];
  $('#count').textContent = String(issues.length) + (analysis.missingPoints ? ` · ${fill(tr('Задачи без оценки: {count}'), { count: analysis.missingPoints })}` : '');
  $('#pace').textContent = paceText(analysis, tr);
  renderCarryOver(analysis);
  const fieldNote = $('#field-note');
  if (result.effectivePointsField && result.effectivePointsField !== result.pointsField) {
    fieldNote.textContent = fill(tr('Поле сторипоинтов определено автоматически: {field}.'), { field: result.effectivePointsField });
    fieldNote.hidden = false;
  } else { fieldNote.textContent = ''; fieldNote.hidden = true; }
  renderFilters();
  refreshView();
  const total = Number.isSafeInteger(result.total) && result.total > issues.length ? result.total : null;
  $('#truncated').textContent = total !== null ? fill(tr('Показано {shown} из {total} задач спринта.'), { shown: issues.length, total }) : result.truncated ? tr('Показаны не все задачи спринта.') : '';
  $('#truncated').hidden = !$('#truncated').textContent;
}
async function load(force = false) {
  if (busy) return;
  busy = true; $('#refresh').disabled = true;
  $('#status').classList.add('note'); $('#status').textContent = tr('Работаем…');
  try {
    const result = await bridge.command('refresh', force ? { force: true } : {});
    if (result?.error) {
      $('#content').hidden = true; $('#sprint').textContent = ''; current = null;
      $('#status').textContent = errorText(result, tr); $('#status').classList.add('error');
    } else render(result);
  } catch {
    $('#content').hidden = true; $('#sprint').textContent = ''; current = null;
    $('#status').textContent = tr('Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.'); $('#status').classList.add('error');
  } finally { busy = false; $('#refresh').disabled = false; }
}
async function remind(person) {
  const draft = reminderDraft(person, current?.sprint, tr);
  const status = $('#status');
  if (!draft) { status.textContent = tr('В профиле Jira нет почты исполнителя.'); status.classList.add('error'); return; }
  try {
    await bridge.call('mail.composeDraft', draft);
    status.textContent = fill(tr('Черновик напоминания для {name} открыт в окне письма. Отправьте его вручную.'), { name: cleanText(person.name, 80) });
    status.classList.remove('error');
  } catch (error) {
    status.textContent = tr(error?.code === 'permission-denied'
      ? 'Модулю нужно разрешение на черновики писем. Включите его в настройках модуля.'
      : 'Не удалось открыть черновик письма. Проверьте разрешение модуля на черновики писем.');
    status.classList.add('error');
  }
}
$('#refresh').addEventListener('click', () => load(true));
$('#tabs').addEventListener('click', event => {
  const button = event.target.closest('button[data-tab]');
  if (button) { showTab(button.dataset.tab); refreshView(); }
});
$('#filters').addEventListener('change', event => {
  const select = event.target.closest('select');
  if (!select?.id.startsWith('filter-')) return;
  filters[select.id.slice(7)] = select.value;
  if (tab === 'board') renderBoard(applyFilters());
});
$('#board').addEventListener('click', openIssue);
$('#overdue').addEventListener('click', event => {
  const button = event.target.closest('button[data-overdue]');
  const person = button && current?.overdue?.[Number(button.dataset.overdue)];
  if (person) remind(person);
});
async function openIssue(event) {
  const button = event.target.closest('button.card');
  if (!button || !server) return;
  try { await bridge.call('ui.openExternal', { url: `${server}/browse/${encodeURIComponent(button.dataset.key)}` }); }
  catch {
    $('#status').textContent = tr('Не удалось открыть задачу в браузере.');
    $('#status').classList.add('error');
  }
}
try {
  const ui = await bridge.call('ui.context');
  tr = translator(ui.language); document.documentElement.lang = ui.language === 'en' ? 'en' : 'ru';
  if (['dark', 'light'].includes(ui.theme)) document.body.dataset.theme = ui.theme;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.textContent);
  for (const element of document.querySelectorAll('select[data-label]')) element.setAttribute('aria-label', tr(element.dataset.label));
} catch { /* Defaults stay Russian. */ }
showTab('board');
load();
setInterval(() => load(true), 5 * 60000);
