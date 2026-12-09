function field(name, label, type, options = {}) {
  const { autocomplete = 'off', placeholder = '', maxLength = 254, minLength = 1, inputmode = '' } = options;
  return { name, label, type, autocomplete, placeholder, maxLength, minLength, inputmode };
}

const emailField = field('email', 'Электронная почта', 'email', { autocomplete: 'email', placeholder: 'you@example.com' });
const loginPasswordField = field('password', 'Пароль', 'password', { autocomplete: 'current-password', maxLength: 72 });
const newPasswordField = field('password', 'Пароль', 'password', { autocomplete: 'new-password', minLength: 8, maxLength: 72 });
const repeatPasswordField = field('confirmation', 'Повторите пароль', 'password', { autocomplete: 'new-password', minLength: 8, maxLength: 72 });
const phoneField = field('phone', 'Номер телефона', 'tel', { autocomplete: 'tel', placeholder: '+79991234567', maxLength: 16 });
const codeField = field('code', 'Одноразовый код', 'text', { autocomplete: 'one-time-code', inputmode: 'numeric', minLength: 6, maxLength: 10 });

function node(tag, name, text) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  if (text) element.textContent = text;
  return element;
}

export function mountAuth(root, onSession, invoke, getGameName = () => null) {
  let page = 'loading';
  let configured = false;
  let managed = false;
  let account = null;
  let email = '';
  let phone = '';
  let message = '';
  let isError = false;
  let busy = false;

  root.classList.add('auth-surface');

  async function request(action, payload) {
    const result = await invoke(action, payload);
    if (!result?.ok) throw new Error(result?.message || 'Сервис аккаунтов недоступен.');
    return result.data;
  }

  function show(next, text = '') {
    page = next;
    message = text;
    isError = false;
    render();
  }

  function updateAccount(profile, text = '') {
    account = profile;
    email = '';
    phone = '';
    show(profile ? 'profile' : 'login', text);
    onSession(profile);
  }

  function openLogin() {
    if (page.startsWith('recover')) void request('cancelRecovery').catch(() => {});
    show('login');
  }

  function refreshStatus() {
    return busyAction(async () => {
      const status = await request('status');
      ({ configured, managed, profile: account } = status);
      show(account ? 'profile' : configured ? 'login' : 'configure');
      if (account) onSession(account);
    });
  }

  async function busyAction(operation) {
    if (busy) return;
    busy = true;
    message = '';
    isError = false;
    syncControls();
    try {
      await operation();
    } catch (error) {
      message = error.message;
      isError = true;
    } finally {
      busy = false;
      syncControls();
    }
  }

  function syncControls() {
    for (const control of root.querySelectorAll('button, input')) control.disabled = busy;
    const form = root.querySelector('form');
    if (form) form.setAttribute('aria-busy', String(busy));
    const status = root.querySelector('.auth-notice');
    if (status) {
      status.textContent = busy ? 'Связываемся с сервисом…' : message;
      status.dataset.error = String(isError);
    }
  }

  function button(label, operation) {
    const control = node('button', 'auth-button auth-button-subtle', label);
    control.type = 'button';
    control.addEventListener('click', operation);
    return control;
  }

  function form(fields, submitLabel, operation) {
    const element = node('form', 'auth-form');
    for (const spec of fields) {
      const label = node('label', 'auth-field');
      const input = node('input', 'auth-input');
      const { name, type, autocomplete, placeholder, maxLength, minLength, inputmode, value } = spec;
      Object.assign(input, { name, type, autocomplete, placeholder, maxLength, minLength, required: true });
      if (inputmode) input.inputMode = inputmode;
      if (value) input.value = value;
      label.append(node('span', 'auth-label', spec.label), input);
      element.append(label);
    }
    const submit = node('button', 'auth-button auth-button-primary', submitLabel);
    submit.type = 'submit';
    element.append(submit);
    element.addEventListener('submit', event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(element));
      void busyAction(() => operation(values));
    });
    return element;
  }

  function ensurePasswordConfirmation(values) {
    if (values.password !== values.confirmation) throw new Error('Введённые пароли не совпадают.');
  }

  function content(title, description, body, actions = []) {
    const panel = node('section', 'auth-panel');
    const heading = node('h2', 'auth-title', title);
    panel.append(heading);
    if (description) panel.append(node('p', 'auth-detail', description));
    if (body) panel.append(body);
    if (actions.length) {
      const buttons = node('div', 'auth-actions');
      buttons.append(...actions);
      panel.append(buttons);
    }
    const status = node('p', 'auth-notice');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    panel.append(status);
    root.replaceChildren(panel);
    syncControls();
  }

  function render() {
    switch (page) {
      case 'loading':
        content('Аккаунт Tenno Relay', 'Получаем параметры сервиса аккаунтов.', null,
          [button('Повторить', refreshStatus)]);
        break;
      case 'configure':
        content('Сервис аккаунтов', 'Подключите проект Supabase, чтобы включить вход, email-коды и восстановление по SMS.', form([
          field('url', 'URL проекта Supabase', 'url', { placeholder: 'https://project.supabase.co' }),
          field('key', 'Публичный ключ Supabase', 'text', { placeholder: 'sb_publishable_…', maxLength: 2000 }),
        ], 'Подключить', async data => {
          await request('configure', data);
          configured = true;
          show('login', 'Сервис аккаунтов подключён.');
        }), configured ? [button('Назад', openLogin)] : []);
        break;
      case 'login': {
        const actions = [
          button('Создать аккаунт', () => show('signup')),
          button('Забыли пароль?', () => show('recoverPhone')),
          button('Подтвердить email', () => show('verifyEmail')),
        ];
        if (!managed) actions.push(button('Сервис аккаунтов', () => show('configure')));
        content('Вход в Tenno Relay', 'Используйте почту и пароль, заданные при регистрации.', form([
          { ...emailField, value: email }, loginPasswordField,
        ], 'Войти', async values => {
          email = values.email;
          updateAccount(await request('login', values));
        }), actions);
        break;
      }
      case 'signup': {
        const gameName = getGameName();
        content('Создать аккаунт', gameName ? `Игровой клиент передал ник ${gameName}.` : 'Мы отправим код подтверждения на указанную почту.', form([
          { ...emailField, value: email }, newPasswordField, repeatPasswordField,
        ], 'Отправить код', async values => {
          ensurePasswordConfirmation(values);
          email = values.email;
          await request('signup', { email, password: values.password, gameName: getGameName() });
          show('verifyEmail', 'Введите код из письма с подтверждением.');
        }), [button('Вернуться ко входу', openLogin)]);
        break;
      }
      case 'verifyEmail':
        content('Подтвердить email', 'Проверьте входящие и папку со спамом.', form([
          { ...emailField, value: email }, codeField,
        ], 'Подтвердить', async values => {
          email = values.email;
          updateAccount(await request('verifyEmail', values), 'Почта подтверждена. В профиле можно привязать номер для восстановления.');
        }), [button('Отправить код снова', () => busyAction(async () => {
          email = root.querySelector('input[name=email]').value;
          await request('resendEmail', { email });
          show('verifyEmail', 'Если адрес ожидает подтверждения, на него придёт письмо с кодом.');
        })), button('Вернуться ко входу', openLogin)]);
        break;
      case 'profile': {
        const details = node('dl', 'auth-profile');
        for (const [label, value] of [
          ['Электронная почта', account.email],
          ['Телефон для восстановления', account.phone || 'Добавьте номер'],
          ['Ник Warframe', account.gameName || 'Ожидает синхронизации'],
        ]) details.append(node('dt', '', label), node('dd', '', value));
        content('Аккаунт Tenno Relay', '', details, [
          button(account.phone ? 'Изменить номер' : 'Привязать номер', () => show('linkPhone')),
          button('Сохранить ник из игры', () => busyAction(async () => {
            const gameName = getGameName();
            if (!gameName) throw new Error('Запустите Warframe и дождитесь появления ника в приложении.');
            updateAccount(await request('linkGame', { gameName }), 'Игровой ник сохранён в профиле.');
          })),
          button('Выйти', () => busyAction(async () => {
            await request('logout');
            updateAccount(null);
          })),
        ]);
        break;
      }
      case 'linkPhone':
        content('Телефон для восстановления', 'Мы пришлём код подтверждения на новый номер.', form([
          { ...phoneField, value: phone },
        ], 'Отправить SMS', async values => {
          phone = values.phone;
          await request('linkPhone', { phone });
          show('verifyPhone');
        }), [button('К аккаунту', () => show('profile'))]);
        break;
      case 'verifyPhone':
        content('Подтвердить номер', `Введите код из SMS для ${phone}.`, form([codeField], 'Подтвердить', async values => {
          updateAccount(await request('verifyPhone', values), 'Телефон подтверждён.');
        }), [button('Изменить номер или запросить ещё раз', () => show('linkPhone'))]);
        break;
      case 'recoverPhone':
        content('Восстановить пароль', 'Укажите номер, который вы подтвердили в аккаунте Tenno Relay.', form([
          { ...phoneField, value: phone },
        ], 'Отправить SMS', async values => {
          phone = values.phone;
          await request('sendRecovery', { phone });
          show('recoverVerify', 'Если номер привязан, на него придёт SMS.');
        }), [button('Вернуться ко входу', openLogin)]);
        break;
      case 'recoverVerify':
        content('Код восстановления', 'Введите код, полученный в SMS.', form([codeField], 'Проверить код', async values => {
          await request('verifyRecovery', values);
          show('recoverPassword');
        }), [button('Запросить новый SMS', () => show('recoverPhone')), button('Вернуться ко входу', openLogin)]);
        break;
      case 'recoverPassword':
        content('Новый пароль', 'Задайте новый пароль для входа в аккаунт.', form([
          newPasswordField, repeatPasswordField,
        ], 'Сохранить пароль', async values => {
          ensurePasswordConfirmation(values);
          await request('resetPassword', { password: values.password });
          phone = '';
          show('login', 'Пароль изменён. Войдите с новым паролем.');
        }), [button('Отмена', openLogin)]);
        break;
    }
  }

  render();
  void refreshStatus();
}
