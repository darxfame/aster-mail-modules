import { translator, errorText, paceText, fill } from './i18n.js';
import { formatPoints, cleanText } from './core.js';
const $ = selector => document.querySelector(selector);
const bridge = window.asterModule;
let tr = value => value, busy = false, server = '';
function card(issue) {
  const item = document.createElement('button');
  item.type = 'button'; item.className = 'card'; item.dataset.key = issue.key; item.title = tr('Открыть в Jira');
  const key = document.createElement('span'); key.className = 'card-key'; key.textContent = issue.key;
  const text = document.createElement('span'); text.className = 'card-summary'; text.textContent = issue.summary || '';
  const points = document.createElement('span'); points.className = 'card-points';
  points.textContent = issue.points == null ? tr('нет оценки') : `${formatPoints(issue.points)} SP`;
  item.append(key, text, points);
  return item;
}
function column(name, issues) {
  const section = document.createElement('section');
  section.className = 'column';
  const header = document.createElement('header');
  const label = document.createElement('span'); label.className = 'column-name'; label.textContent = name;
  const meta = document.createElement('span'); meta.className = 'column-meta';
  const estimated = issues.filter(issue => issue.points != null);
  const points = estimated.reduce((sum, issue) => sum + issue.points, 0);
  meta.textContent = String(issues.length) + (estimated.length ? ` · ${formatPoints(points)} SP` : '');
  header.append(label, meta);
  const list = document.createElement('div'); list.className = 'cards';
  list.append(...issues.map(card));
  section.append(header, list);
  return section;
}
function boardColumns(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const name = cleanText(issue.status, 60) || tr('Без статуса');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(issue);
  }
  return [...groups].map(([name, group]) => column(name, group));
}
function render(result) {
  const analysis = result?.analysis;
  $('#content').hidden = !result?.sprint;
  if (!result?.sprint) { $('#sprint').textContent = ''; $('#status').textContent = tr('Активный спринт не найден.'); $('#status').classList.remove('error'); return; }
  $('#status').textContent = ''; $('#status').classList.remove('error');
  const sprint = result.sprint;
  server = result.server || '';
  $('#sprint').textContent = [tr('Спринт:') + ' ' + cleanText(sprint.name, 120), [sprint.startDate, sprint.endDate].filter(Boolean).join(' — ')].filter(Boolean).join(' · ');
  const issues = Array.isArray(result.issues) ? result.issues : [];
  $('#progress').max = Math.max(1, analysis.totalPoints);
  $('#progress').value = analysis.donePoints;
  $('#done-label').textContent = fill(tr('Выполнено {done} из {total} SP'), { done: formatPoints(analysis.donePoints), total: formatPoints(analysis.totalPoints) });
  $('#days').textContent = analysis.remainingWorkdays == null ? '—' : String(analysis.remainingWorkdays);
  $('#capacity').textContent = analysis.capacity == null ? '—' : `${formatPoints(analysis.capacity)} SP`;
  $('#count').textContent = String(issues.length) + (analysis.missingPoints ? ` · ${fill(tr('Задачи без оценки: {count}'), { count: analysis.missingPoints })}` : '');
  $('#pace').textContent = paceText(analysis, tr);
  const fieldNote = $('#field-note');
  if (result.effectivePointsField && result.effectivePointsField !== result.pointsField) {
    fieldNote.textContent = fill(tr('Поле сторипоинтов определено автоматически: {field}.'), { field: result.effectivePointsField });
    fieldNote.hidden = false;
  } else { fieldNote.textContent = ''; fieldNote.hidden = true; }
  $('#board').replaceChildren(...boardColumns(issues));
  const total = Number.isSafeInteger(result.total) && result.total > issues.length ? result.total : null;
  const mineOnly = result.onlyMine === true;
  const shown = mineOnly ? fill(tr('Показано {shown} из {total} — только мои задачи.'), { shown: issues.length, total: result.loadedTotal ?? issues.length }) : null;
  $('#truncated').textContent = shown || (total !== null ? fill(tr('Показано {shown} из {total} задач спринта.'), { shown: issues.length, total }) : result.truncated ? tr('Показаны не все задачи спринта.') : '');
  $('#truncated').hidden = !$('#truncated').textContent;
}
async function load(force = false) {
  if (busy) return;
  busy = true; $('#refresh').disabled = true;
  $('#status').classList.add('note'); $('#status').textContent = tr('Работаем…');
  try {
    const result = await bridge.command('refresh', force ? { force: true } : {});
    if (result?.error) {
      $('#content').hidden = true; $('#sprint').textContent = '';
      $('#status').textContent = errorText(result, tr); $('#status').classList.add('error');
    } else render(result);
  } catch {
    $('#content').hidden = true; $('#sprint').textContent = '';
    $('#status').textContent = tr('Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.'); $('#status').classList.add('error');
  } finally { busy = false; $('#refresh').disabled = false; }
}
$('#refresh').addEventListener('click', () => load(true));
$('#board').addEventListener('click', async event => {
  const button = event.target.closest('button.card');
  if (!button || !server) return;
  try { await bridge.call('ui.openExternal', { url: `${server}/browse/${encodeURIComponent(button.dataset.key)}` }); }
  catch {
    $('#status').textContent = tr('Не удалось открыть задачу в браузере.');
    $('#status').classList.add('error');
  }
});
try {
  const ui = await bridge.call('ui.context');
  tr = translator(ui.language); document.documentElement.lang = ui.language === 'en' ? 'en' : 'ru';
  if (['dark', 'light'].includes(ui.theme)) document.body.dataset.theme = ui.theme;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.textContent);
} catch { /* Defaults stay Russian. */ }
load();
setInterval(() => load(true), 5 * 60000);
