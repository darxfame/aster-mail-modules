import { translator, errorText, paceText, fill } from './i18n.js';
import { formatPoints, cleanText } from './core.js';
const $ = selector => document.querySelector(selector);
const bridge = window.asterModule;
let tr = value => value, busy = false;
function issueItem(issue, showStatus) {
  const item = document.createElement('li');
  const key = document.createElement('strong'); key.textContent = issue.key;
  const text = document.createElement('span'); text.className = 'summary'; text.textContent = issue.summary ? ` ${issue.summary}` : '';
  const meta = document.createElement('span'); meta.className = 'meta';
  const points = issue.points == null ? tr('нет оценки') : `${formatPoints(issue.points)} SP`;
  meta.textContent = ` ${showStatus && issue.status ? `${issue.status} · ` : ''}${points}`;
  item.append(key, text, meta);
  return item;
}
function render(result) {
  const analysis = result?.analysis;
  $('#content').hidden = !result?.sprint;
  if (!result?.sprint) { $('#status').textContent = tr('Активный спринт не найден.'); $('#status').classList.remove('error'); return; }
  $('#status').textContent = ''; $('#status').classList.remove('error');
  const sprint = result.sprint;
  $('#sprint').textContent = [tr('Спринт:') + ' ' + cleanText(sprint.name, 120), [sprint.startDate, sprint.endDate].filter(Boolean).join(' — ')].filter(Boolean).join(' · ');
  const issues = Array.isArray(result.issues) ? result.issues : [];
  $('#progress').max = Math.max(1, analysis.totalPoints);
  $('#progress').value = analysis.donePoints;
  $('#done-label').textContent = fill(tr('Выполнено {done} из {total} SP'), { done: formatPoints(analysis.donePoints), total: formatPoints(analysis.totalPoints) });
  $('#days').textContent = analysis.remainingWorkdays == null ? '—' : String(analysis.remainingWorkdays);
  $('#capacity').textContent = analysis.capacity == null ? '—' : `${formatPoints(analysis.capacity)} SP`;
  $('#count').textContent = String(issues.length) + (analysis.missingPoints ? ` · ${fill(tr('Задачи без оценки: {count}'), { count: analysis.missingPoints })}` : '');
  $('#pace').textContent = paceText(analysis, tr);
  const moves = Array.isArray(analysis.suggestions) ? analysis.suggestions : [];
  $('#moves').hidden = !moves.length;
  $('#move-list').replaceChildren(...moves.map(issue => issueItem(issue, false)));
  $('#issue-list').replaceChildren(...issues.map(issue => issueItem(issue, true)));
  $('#truncated').hidden = !result.truncated;
}
async function load() {
  if (busy) return;
  busy = true; $('#refresh').disabled = true;
  $('#status').classList.add('note'); $('#status').textContent = tr('Работаем…');
  try {
    const result = await bridge.command('refresh');
    if (result?.error) {
      $('#content').hidden = true;
      $('#status').textContent = errorText(result, tr); $('#status').classList.add('error');
    } else render(result);
  } catch {
    $('#content').hidden = true;
    $('#status').textContent = tr('Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.'); $('#status').classList.add('error');
  } finally { busy = false; $('#refresh').disabled = false; }
}
$('#refresh').addEventListener('click', load);
try {
  const ui = await bridge.call('ui.context');
  tr = translator(ui.language); document.documentElement.lang = ui.language === 'en' ? 'en' : 'ru';
  if (['dark', 'light'].includes(ui.theme)) document.body.dataset.theme = ui.theme;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.textContent);
} catch { /* Defaults stay Russian. */ }
load();
setInterval(load, 5 * 60000);
