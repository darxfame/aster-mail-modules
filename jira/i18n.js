import { cleanText, formatPoints } from './core.js';

const en = {
  'Настройки Jira': 'Jira settings',
  'Спринт Jira, темп по сторипоинтам и уведомления о переносе задач': 'Jira sprint, story-point pace and move-out notifications',
  'Подключение к Jira': 'Jira connection',
  'Адрес сайта': 'Site address',
  'Электронная почта аккаунта Atlassian': 'Atlassian account email (Jira Cloud only)',
  'Владелец токена': 'Token owner',
  'Логин, почта или имя в Jira владельца токена. Его задачи показываются и сортируются первыми; пустое поле — определить владельца по профилю токена.': 'Jira username, email or display name of the token owner. Their issues are shown and sorted first; leave empty to detect the owner from the token profile.',
  'API-токен или Personal Access Token': 'API token or personal access token',
  'Токен хранится защищённо в Aster Mail. Для Jira Cloud создайте API-токен в профиле Atlassian: «Настройки» → «Безопасность» → «API-токены». Для Jira Server или Data Center создайте Personal Access Token в профиле Jira.': 'The token is stored securely by Aster Mail. For Jira Cloud create an API token in your Atlassian profile: Settings → Security → API tokens. For Jira Server or Data Center create a personal access token in your Jira profile.',
  'Токен сохранён. Оставьте поле пустым, чтобы сохранить его для этого же сервера.': 'Token saved. Leave the field blank to keep it for the same server.',
  'Для нового сервера нужен отдельный API-токен.': 'A new server needs its own token.',
  'Токен нужен для доступа к Jira.': 'A token is required to access Jira.',
  'Номер доски': 'Board ID',
  'Поле сторипоинтов': 'Story points field',
  'Обычно это customfield_10016. ID поля можно посмотреть в настройках доски Jira.': 'Usually customfield_10016. You can find the field ID in Jira board settings.',
  'Сторипоинтов в день': 'Story points per day',
  'Показывать системные уведомления, когда задачи пора двигать': 'Show a system notification when issues should be moved',
  'Сохранить настройки': 'Save settings',
  'Проверить спринт': 'Check sprint',
  'Удалить токен': 'Remove token',
  'Сбросить настройки Jira': 'Reset Jira settings',
  'Подтвердить сброс': 'Confirm reset',
  'Будут удалены адрес сайта, почта, токен и параметры спринта. Задачи в Jira не изменятся.': 'This clears the site address, email, token and sprint options. Jira issues are not changed.',
  'Настройки Jira сохранены.': 'Jira settings saved.',
  'Токен удалён.': 'Token removed.',
  'Настройки Jira очищены.': 'Jira settings cleared.',
  'Сервер Jira ожидает подтверждения. Нажмите «⋯» на верхней панели и выберите «Jira: разрешить сервер».': 'The Jira server is awaiting approval. Open «⋯» in the top bar and choose «Jira: разрешить сервер».',
  'Спринт:': 'Sprint:',
  'срок {due}, {days} дн.': 'due {due}, {days} d',
  'Просроченные задачи в спринте «{sprint}»': 'Overdue issues in sprint «{sprint}»',
  'Просроченные задачи в спринте': 'Overdue issues in sprint',
  '{name}, привет!': 'Hi {name}!',
  'Привет': 'there',
  'В спринте «{sprint}» у тебя есть просроченные задачи:': 'You have overdue issues in sprint «{sprint}»:',
  'В активном спринте у тебя есть просроченные задачи:': 'You have overdue issues in the active sprint:',
  'Посмотри, пожалуйста, их статус или перенеси срок.': 'Please check their status or move the due date.',
  'Задач в спринте:': 'Issues in sprint:',
  'Показаны не все задачи спринта.': 'Not all sprint issues are shown.',
  'Активный спринт не найден.': 'No active sprint found.',
  'Работаем…': 'Working…',
  'Сначала укажите адрес сайта, токен и номер доски, а для Jira Cloud ещё и почту.': 'Enter the site address, token and board ID first, plus the email for Jira Cloud.',
  'Укажите сайт вида company.atlassian.net или jira.example.net.': 'Enter a site like company.atlassian.net or jira.example.net.',
  'Укажите электронную почту аккаунта Atlassian.': 'Enter the Atlassian account email.',
  'Укажите токен без пробелов и двоеточий.': 'Enter a token without spaces or colons.',
  'Укажите номер доски положительным числом.': 'Enter the board ID as a positive number.',
  'Укажите поле сторипоинтов, например customfield_10016.': 'Enter the story points field, for example customfield_10016.',
  'Укажите число сторипоинтов в день больше нуля.': 'Enter story points per day greater than zero.',
  'Подтвердите сброс настроек Jira.': 'Confirm resetting Jira settings.',
  'Нет сервера, ожидающего подтверждения.': 'No server is awaiting approval.',
  'Сервер Jira разрешён. Настройки сохранены.': 'Jira server approved. Settings saved.',
  'Доступ к серверу Jira не разрешён. Настройки не изменены.': 'Access to the Jira server was not granted. Settings are unchanged.',
  'Не удалось запросить доступ к серверу Jira.': 'Could not request access to the Jira server.',

  'Сначала настройте Jira в разделе «Модули».': 'Set up Jira under Modules first.',
  'Сервер Jira ожидает подтверждения на верхней панели: «⋯» → «Jira: разрешить сервер».': 'The Jira server awaits approval in the top bar: «⋯» → «Jira: разрешить сервер».',
  'Доступ к серверу Jira не разрешён. Подтвердите сервер в настройках модуля и на верхней панели.': 'Access to the Jira server was not granted. Approve the server in the module settings and top bar.',
  'Jira отклонила вход. Проверьте токен, а для Jira Cloud — почту и API-токен.': 'Jira rejected sign-in. Check the token, and for Jira Cloud the email and API token.',
  'Jira не нашла доску или спринт. Проверьте номер доски.': 'Jira did not find the board or sprint. Check the board ID.',
  'Jira ограничила частоту запросов. Попробуйте позже.': 'Jira rate limit reached. Try later.',
  'Jira вернула ошибку сервера. Попробуйте позже.': 'Jira returned a server error. Try later.',
  'Jira отклонила запрос.': 'Jira rejected the request.',
  'Нет ответа от Jira. Проверьте подключение.': 'No response from Jira. Check connectivity.',
  'Jira вернула неожиданный ответ.': 'Jira returned an unexpected response.',
  'Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.': 'Action failed. Check the input and module status.',

  'Спринт закрыт по сторипоинтам.': 'The sprint is complete by story points.',
  'В спринте нет оценённых задач. Проверьте поле сторипоинтов в настройках модуля.': 'The sprint has no estimated issues. Check the story points field in module settings.',
  'У спринта не указаны даты — темп рассчитать нельзя.': 'The sprint has no dates, so pace cannot be calculated.',
  'Спринт ещё не начался. Ёмкость на спринт: {capacity} SP.': 'The sprint has not started. Sprint capacity: {capacity} SP.',
  'Спринт закончился, осталось {remaining} SP. Невыполненные задачи пора перенести.': 'The sprint ended with {remaining} SP left. Move unfinished issues out.',
  'Осталось {remaining} SP, ёмкость до конца спринта — {capacity} SP за {days} раб. дн. Нужно перенести {excess} SP, предлагаю {shown} SP: {keys}.': '{remaining} SP left, capacity until the sprint end is {capacity} SP over {days} workdays. Move out {excess} SP, suggested {shown} SP: {keys}.',
  'Осталось {remaining} SP, ёмкость до конца спринта — {capacity} SP за {days} раб. дн. с учётом середины рабочего дня. Нужно перенести до середины рабочего дня {excess} SP, предлагаю {shown} SP: {keys}.': '{remaining} SP left, capacity until the sprint end is {capacity} SP over {days} workdays counting half of today. Move out {excess} SP by mid-workday, suggested {shown} SP: {keys}.',
  'Сегодня выходной — двигать задачи не нужно. Рабочих дней до конца спринта: {days}.': 'Today is a weekend day, so nothing needs to be moved. Workdays left in the sprint: {days}.',
  'Осталось {remaining} SP, ёмкость — {capacity} SP за {days} раб. дн. Не хватает незапущенных оценённых задач, чтобы закрыть спринт переносом.': '{remaining} SP left, capacity is {capacity} SP over {days} workdays. There are not enough unstarted estimated issues to close the gap by moving them out.',
  'Темп в норме: осталось {remaining} SP, ёмкость — {capacity} SP за {days} раб. дн.': 'Pace is on track: {remaining} SP left, capacity is {capacity} SP over {days} workdays.',

  'Jira: пора двигать задачи': 'Jira: time to move issues',
  'Jira: спринт закрылся с остатком': 'Jira: sprint ended with work left',
  'Спринт': 'Sprint',
  '«{sprint}»: осталось {remaining} SP, за {days} раб. дн. влезает {capacity} SP. Перенесите: {keys}.': '“{sprint}”: {remaining} SP left, {capacity} SP fits in {days} workdays. Move out: {keys}.',
  '«{sprint}»: осталось {remaining} SP, за {days} раб. дн. влезает {capacity} SP с учётом середины рабочего дня. Перенесите до середины рабочего дня: {keys}.': '“{sprint}”: {remaining} SP left, {capacity} SP fits in {days} workdays counting half of today. Move out by mid-workday: {keys}.',
  '«{sprint}»: осталось {remaining} SP, рабочих дней не осталось. Невыполненные задачи пора перенести.': '“{sprint}”: {remaining} SP left, no workdays remain. Move unfinished issues out.',

  'Обновить': 'Refresh',
  'Задачи спринта': 'Sprint issues',
  'Перенести из спринта': 'Move out of the sprint',
  'Рабочих дней осталось': 'Workdays left',
  'Ёмкость': 'Capacity',
  'Выполнено {done} из {total} SP': 'Done {done} of {total} SP',
  'Задач: {count}': 'Issues: {count}',
  'Задачи без оценки: {count}': 'Unestimated issues: {count}',
  'Jira · спринт': 'Jira · sprint',
  'нет оценки': 'unestimated',
  'Обновите спринт': 'Refresh sprint',
  'Открыть в Jira': 'Open in Jira',
  'Без статуса': 'No status',
  'Не удалось открыть задачу в браузере.': 'Could not open the issue in the browser.',
  'Поле сторипоинтов определено автоматически: {field}.': 'Story points field detected automatically: {field}.',
  'Показано {shown} из {total} задач спринта.': 'Showing {shown} of {total} sprint issues.',

  'Доска': 'Board',
  'Команда': 'Team',
  'Структура': 'Structure',
  'Просроченные задачи': 'Overdue issues',
  'Написать напоминание': 'Write a reminder',
  'Все': 'All',
  'Исполнитель': 'Assignee',
  'Статус': 'Status',
  'Тип': 'Type',
  'Приоритет': 'Priority',
  'Метка': 'Label',
  'просрочено {days} дн.': 'overdue {days} d',
  'заблокирована': 'blocked',
  '{days} дн. без движения': '{days} d without movement',
  'нет задач': 'no issues',
  'перегрузка': 'overloaded',
  'просрочено: {count}': 'overdue: {count}',
  'без движения: {count}': 'stalled: {count}',
  'в работе {open} · {points} SP · закрыто {done}': 'open {open} · {points} SP · done {done}',
  'Без исполнителя': 'Unassigned',
  'Нет задач с исполнителями.': 'No assigned issues.',
  'Баги': 'Bugs',
  'Истории': 'Stories',
  'Задачи': 'Tasks',
  'Прочее': 'Other',
  '{done} из {total} закрыто': '{done} of {total} done',
  'Кто закрывает': 'Who closes',
  'баги {bug} · истории {story} · задачи {task} · прочее {other}': 'bugs {bug} · stories {story} · tasks {task} · other {other}',
  'Подзадачи': 'Subtasks',
  'Приоритеты': 'Priorities',
  'Эпики': 'Epics',
  'Компоненты': 'Components',
  'Метки': 'Labels',
  '{days} дн.': '{days} d',
  'В профиле Jira нет почты исполнителя.': 'The Jira profile has no email for this person.',
  'Черновик напоминания для {name} открыт в окне письма. Отправьте его вручную.': 'A reminder draft for {name} is open in the compose window. Send it manually.',
  'Модулю нужно разрешение на черновики писем. Включите его в настройках модуля.': 'The module needs permission to create email drafts. Enable it in the module settings.',
  'Не удалось открыть черновик письма. Проверьте разрешение модуля на черновики писем.': 'Could not open the email draft. Check the module permission for email drafts.',
  'Нет задач под фильтры.': 'No issues match the filters.',
  'Перенести задачи': 'Move out issues',
  'Перенести до середины рабочего дня': 'Move out by mid-workday',
  'Перенести на {points} SP': 'Move out {points} SP',
  'Перенести на {shown} SP': 'Move out {shown} SP',
  '(не хватает {excess} SP)': '(still missing {excess} SP)'
};

export const translator = language => value => language === 'en' ? en[value] || value : value;

export function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match);
}

export function errorText(result, tr) {
  const codes = {
    setup: 'Сначала настройте Jira в разделе «Модули».',
    pending: 'Сервер Jira ожидает подтверждения на верхней панели: «⋯» → «Jira: разрешить сервер».',
    approval: 'Доступ к серверу Jira не разрешён. Подтвердите сервер в настройках модуля и на верхней панели.',
    auth: 'Jira отклонила вход. Проверьте токен, а для Jira Cloud — почту и API-токен.',
    notfound: 'Jira не нашла доску или спринт. Проверьте номер доски.',
    rate: 'Jira ограничила частоту запросов. Попробуйте позже.',
    server: 'Jira вернула ошибку сервера. Попробуйте позже.',
    http: 'Jira отклонила запрос.',
    network: 'Нет ответа от Jira. Проверьте подключение.',
    'bad-response': 'Jira вернула неожиданный ответ.'
  };
  const text = tr(codes[result?.error] || 'Не удалось выполнить действие. Проверьте введённые данные и состояние модуля.');
  const status = Number.isInteger(result?.status) && result.status >= 400 && result.status <= 599 ? ` HTTP ${result.status}.` : '';
  return text + status;
}

export function carryOverHeading(analysis, tr) {
  const shown = analysis.movePoints ?? analysis.excess;
  const missing = analysis.excess > shown ? ` ${fill(tr('(не хватает {excess} SP)'), { excess: formatPoints(analysis.excess - shown) })}` : '';
  return `${tr(analysis.midday ? 'Перенести до середины рабочего дня' : 'Перенести задачи')}: ${fill(tr('Перенести на {shown} SP'), { shown: formatPoints(shown) })}${missing}`;
}

export function paceText(analysis, tr) {
  if (!analysis) return '';
  const values = {
    remaining: formatPoints(analysis.remainingPoints), capacity: formatPoints(analysis.capacity),
    days: analysis.remainingWorkdays ?? 0, excess: formatPoints(analysis.excess), shown: formatPoints(analysis.movePoints ?? analysis.excess),
    keys: (analysis.suggestions || []).map(issue => `${issue.key} (${formatPoints(issue.points)})`).join(', ')
  };
  const keys = {
    complete: 'Спринт закрыт по сторипоинтам.',
    'no-points': 'В спринте нет оценённых задач. Проверьте поле сторипоинтов в настройках модуля.',
    undated: 'У спринта не указаны даты — темп рассчитать нельзя.',
    upcoming: 'Спринт ещё не начался. Ёмкость на спринт: {capacity} SP.',
    overdue: 'Спринт закончился, осталось {remaining} SP. Невыполненные задачи пора перенести.',
    weekend: 'Сегодня выходной — двигать задачи не нужно. Рабочих дней до конца спринта: {days}.',
    move: 'Осталось {remaining} SP, ёмкость до конца спринта — {capacity} SP за {days} раб. дн. Нужно перенести {excess} SP, предлагаю {shown} SP: {keys}.',
    'move-midday': 'Осталось {remaining} SP, ёмкость до конца спринта — {capacity} SP за {days} раб. дн. с учётом середины рабочего дня. Нужно перенести до середины рабочего дня {excess} SP, предлагаю {shown} SP: {keys}.',
    behind: 'Осталось {remaining} SP, ёмкость — {capacity} SP за {days} раб. дн. Не хватает незапущенных оценённых задач, чтобы закрыть спринт переносом.',
    'on-track': 'Темп в норме: осталось {remaining} SP, ёмкость — {capacity} SP за {days} раб. дн.'
  };
  const key = analysis.status === 'move' && analysis.midday ? 'move-midday' : analysis.status;
  return fill(tr(keys[key] || keys.undated), values);
}

// Only status changes worth acting on produce a notification; the caller keeps the last shown signature.
export function notificationFor(analysis, sprint, tr) {
  if (!analysis || !['move', 'overdue'].includes(analysis.status)) return null;
  const name = cleanText(sprint?.name, 120) || tr('Спринт');
  const values = {
    sprint: name, remaining: formatPoints(analysis.remainingPoints), capacity: formatPoints(analysis.capacity),
    days: analysis.remainingWorkdays ?? 0, excess: formatPoints(analysis.excess),
    keys: (analysis.suggestions || []).map(issue => `${issue.key} (${formatPoints(issue.points)})`).join(', ')
  };
  const title = cleanText(tr(analysis.status === 'move' ? 'Jira: пора двигать задачи' : 'Jira: спринт закрылся с остатком'), 120);
  const body = cleanText(fill(tr(analysis.status === 'move'
    ? analysis.midday
      ? '«{sprint}»: осталось {remaining} SP, за {days} раб. дн. влезает {capacity} SP с учётом середины рабочего дня. Перенесите до середины рабочего дня: {keys}.'
      : '«{sprint}»: осталось {remaining} SP, за {days} раб. дн. влезает {capacity} SP. Перенесите: {keys}.'
    : '«{sprint}»: осталось {remaining} SP, рабочих дней не осталось. Невыполненные задачи пора перенести.'), values), 400);
  const signature = [sprint?.id || '', analysis.status, analysis.midday ? 'midday' : '', analysis.excess, analysis.remainingPoints, ...(analysis.suggestions || []).map(issue => `${issue.key}:${issue.points}`)].join('|');
  return { title, body, signature };
}

// A reminder draft for the host compose dialog; the module never sends mail itself.
export function reminderDraft(person, sprint, tr) {
  if (!person || typeof person.email !== 'string' || !/^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(person.email)) return null;
  const name = cleanText(person.name, 80), sprintName = cleanText(sprint?.name, 120);
  const lines = (person.issues || []).slice(0, 5).map(issue => {
    const due = issue.due ? ` (${fill(tr('срок {due}, {days} дн.'), { due: issue.due, days: issue.overdueDays ?? 0 })})` : '';
    return `- ${cleanText(issue.key, 40)} ${cleanText(issue.summary, 160)}${due}`;
  });
  const subject = cleanText(fill(tr(sprintName ? 'Просроченные задачи в спринте «{sprint}»' : 'Просроченные задачи в спринте'), { sprint: sprintName }), 200);
  const text = [
    fill(tr('{name}, привет!'), { name: name || tr('Привет') }),
    fill(tr(sprintName ? 'В спринте «{sprint}» у тебя есть просроченные задачи:' : 'В активном спринте у тебя есть просроченные задачи:'), { sprint: sprintName }),
    ...lines,
    tr('Посмотри, пожалуйста, их статус или перенеси срок.')
  ].map(line => cleanText(line, 400)).filter(Boolean).join('\n').slice(0, 1500);
  return { to: person.email, subject, text };
}
