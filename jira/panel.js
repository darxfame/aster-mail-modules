import { translator, errorText, paceText } from './i18n.js';
const $ = selector => document.querySelector(selector);
const bridge = window.asterModule;
let tr = value => value, state = {}, busy = false;
const messages = {
  server: 'Укажите сайт вида company.atlassian.net или jira.example.net.',
  email: 'Укажите электронную почту аккаунта Atlassian.',
  token: 'Укажите токен без пробелов и двоеточий.',
  board: 'Укажите номер доски положительным числом.',
  field: 'Укажите поле сторипоинтов, например customfield_10016.',
  points: 'Укажите число сторипоинтов в день больше нуля.',
  confirm: 'Подтвердите сброс настроек Jira.',
  'no-pending': 'Нет сервера, ожидающего подтверждения.'
};
function cloudFromInput() {
  const text = $('#server').value.trim();
  if (!text) return true;
  try { return new URL(/^https:\/\//i.test(text) ? text : `https://${text}`).hostname.endsWith('.atlassian.net'); } catch { return true; }
}
function render() {
  $('#pending').hidden = !state.pendingServer;
  $('#email-row').hidden = !cloudFromInput();
  $('#token-hint').textContent = tr(state.hasToken ? 'Токен сохранён. Оставьте поле пустым, чтобы сохранить его для этого же сервера.' : 'Токен нужен для доступа к Jira.');
  $('#clear-token').disabled = !state.hasToken && !state.pendingServer;
}
function fill() {
  $('#server').value = state.server || '';
  $('#email').value = state.email || '';
  $('#board').value = state.boardId || '';
  $('#field').value = state.pointsField || '';
  $('#per-day').value = state.pointsPerDay ?? '';
  $('#notify').checked = state.notify !== false;
  $('#only-mine').checked = state.onlyMine === true;
  render();
}
$('#server').addEventListener('input', render);
async function run(command, input, success) {
  if (busy) return;
  busy = true; $('main').setAttribute('aria-busy', 'true');
  const controls = [...document.querySelectorAll('button,input')].map(element => [element, element.disabled]);
  for (const [element] of controls) element.disabled = true;
  $('#status').classList.remove('error'); $('#status').textContent = tr('Работаем…');
  try {
    const value = await bridge.command(command, input);
    if (value && typeof value === 'object') state = { ...state, ...value };
    const text = value?.error ? tr(messages[value.error] || '') || errorText(value, tr) : typeof success === 'function' ? success(value) : tr(success || '');
    $('#status').textContent = text;
    $('#status').classList.toggle('error', Boolean(value?.error));
    return value;
  } catch {
    $('#status').textContent = tr('Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.');
    $('#status').classList.add('error');
    try { state = await bridge.command('settings'); fill(); } catch { /* Account may have retired. */ }
  } finally { busy = false; $('main').setAttribute('aria-busy', 'false'); for (const [element, disabled] of controls) element.disabled = disabled; render(); }
}
$('#settings').addEventListener('submit', async event => {
  event.preventDefault();
  const value = await run('save', {
    server: $('#server').value, email: $('#email').value, token: $('#token').value,
    boardId: $('#board').value, pointsField: $('#field').value, pointsPerDay: $('#per-day').value, notify: $('#notify').checked, onlyMine: $('#only-mine').checked
  }, result => tr(result.needsApproval ? 'Сервер Jira ожидает подтверждения. Нажмите «⋯» на верхней панели и выберите «Jira: разрешить сервер».' : 'Настройки Jira сохранены.'));
  $('#token').value = '';
  if (value && !value.error) fill();
});
$('#clear-token').addEventListener('click', async () => {
  await run('clear-token', {}, 'Токен удалён.'); $('#token').value = ''; fill();
});
$('#refresh').addEventListener('click', () => run('refresh', { force: true }, result => result.sprint ? paceText(result.analysis, tr) : tr('Активный спринт не найден.')));
$('#reset').addEventListener('click', async () => {
  if ($('#reset').dataset.confirmed !== 'true') {
    $('#reset').dataset.confirmed = 'true'; $('#reset').textContent = tr('Подтвердить сброс');
    $('#status').textContent = tr('Будут удалены адрес сайта, почта, API-токен и параметры спринта. Задачи в Jira не изменятся.'); return;
  }
  delete $('#reset').dataset.confirmed; $('#reset').textContent = tr('Сбросить настройки Jira');
  const value = await run('reset', { confirm: true }, 'Настройки Jira очищены.');
  if (value && !value.error) { $('#token').value = ''; fill(); }
});
try {
  const ui = await bridge.call('ui.context');
  tr = translator(ui.language); document.documentElement.lang = ui.language === 'en' ? 'en' : 'ru';
  if (['dark', 'light'].includes(ui.theme)) document.body.dataset.theme = ui.theme;
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = tr(element.textContent);
  state = await bridge.command('settings'); fill(); render();
} catch { $('#status').textContent = tr('Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.'); }
setInterval(async () => {
  if (busy || !state.pendingServer) return;
  try { const next = await bridge.command('settings'); if (!next.pendingServer) { state = { ...state, ...next }; fill(); render(); } } catch { /* Account retirement closes this view. */ }
}, 1200);
