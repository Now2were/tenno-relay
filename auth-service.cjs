const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const { createClient } = require('@supabase/supabase-js');

const authErrors = {
  email_not_confirmed: 'Подтвердите email кодом из письма.',
  invalid_credentials: 'Проверьте email и пароль.',
  otp_expired: 'Код неверный или просрочен. Запросите новый.',
  over_email_send_rate_limit: 'Подождите перед повторной отправкой письма.',
  over_sms_send_rate_limit: 'Подождите перед повторной отправкой SMS.',
  over_request_rate_limit: 'Слишком много попыток. Попробуйте чуть позже.',
  email_provider_disabled: 'В проекте Supabase выключена авторизация по email.',
  email_address_not_authorized: 'Тестовый почтовый сервис Supabase отправляет письма только участникам проекта.',
  phone_provider_disabled: 'В проекте Supabase выключена авторизация по телефону.',
  sms_send_failed: 'Не удалось отправить SMS. Проверьте настройки SMS-провайдера.',
  phone_exists: 'Этот номер уже используется.',
  same_password: 'Выберите пароль, отличный от предыдущего.',
  weak_password: 'Пароль не соответствует требованиям проекта.',
  captcha_failed: 'Проект Supabase требует дополнительную проверку CAPTCHA.',
  session_not_found: 'Сессия истекла. Войдите снова.',
  reauthentication_needed: 'Для смены пароля требуется заново подтвердить SMS.',
};

class InputError extends Error {}

function requireText(value, pattern, message, trim = true) {
  const text = typeof value === 'string' ? (trim ? value.trim() : value) : '';
  if (!pattern.test(text)) throw new InputError(message);
  return text;
}

function getEmail(value) {
  return requireText(value, /^(?=.{3,254}$)[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Укажите действующий email.');
}

function getPhone(value) {
  return requireText(value, /^\+[1-9]\d{6,14}$/, 'Введите номер в международном формате, например +79991234567.');
}

function getCode(value) {
  return requireText(value, /^\d{6,10}$/, 'Введите числовой код из сообщения.');
}

function getPassword(value, isNew) {
  const password = requireText(value, isNew ? /^[^\r\n]{8,72}$/u : /^[^\r\n]{1,72}$/u,
    isNew ? 'Введите пароль длиной от 8 до 72 символов.' : 'Введите пароль.', false);
  if (Buffer.byteLength(password, 'utf8') > 72) throw new InputError('Сократите пароль до 72 байт.');
  return password;
}

function publicConfig(raw) {
  const url = requireText(raw?.url, /^https:\/\/[a-z\d-]+\.supabase\.co\/?$/i,
    'Укажите URL проекта в формате https://имя-проекта.supabase.co.');
  const key = requireText(raw?.key, /^(?:sb_publishable_[\w-]{15,200}|eyJ[\w.-]{30,2000})$/,
    'Укажите публичный ключ Supabase из раздела API Keys.');
  if (key.startsWith('eyJ')) {
    try {
      const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
      if (claims.role !== 'anon') throw new Error('restricted key');
    } catch {
      throw new InputError('Для старых JWT-ключей подходит только ключ с ролью anon.');
    }
  }
  return { url: new URL(url).origin, key };
}

function makeClient(config) {
  return createClient(config.url, config.key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(20000), redirect: 'error' }) },
  }).auth;
}

function verifiedProfile(user) {
  if (!user?.email_confirmed_at || !user.email) return null;
  const name = user.user_metadata?.game_name;
  return {
    id: user.id,
    email: user.email,
    phone: user.phone && user.phone_confirmed_at ? `+${user.phone.replace(/^\+/, '')}` : null,
    gameName: typeof name === 'string' ? name.slice(0, 40) : null,
  };
}

function safeNickname(value) {
  const nickname = typeof value === 'string' ? value.trim() : '';
  return /^[\p{L}\p{N}_. -]{1,40}$/u.test(nickname) ? nickname : null;
}

async function use(result) {
  const { data, error } = await result;
  if (error) throw error;
  return data;
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new InputError('Проверьте файл настроек сервиса аккаунтов.');
  }
}

function registerAuth(ipcMain, getWindow) {
  const localFile = path.join(app.getPath('userData'), 'auth-config.json');
  let configuration;
  let loginClient;
  let recovery;
  let phoneChange;
  let queue = Promise.resolve();

  async function loadConfiguration() {
    if (configuration !== undefined) return;
    const url = process.env.TENNO_RELAY_SUPABASE_URL;
    const key = process.env.TENNO_RELAY_SUPABASE_PUBLISHABLE_KEY;
    const managed = url || key ? { url, key } : await readJson(path.join(process.resourcesPath || __dirname, 'auth-config.json'));
    if (managed) {
      configuration = { ...publicConfig(managed), managed: true };
    } else {
      try {
        const raw = await readJson(localFile);
        configuration = raw ? { ...publicConfig(raw), managed: false } : null;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        configuration = null;
      }
    }
    if (configuration) loginClient = makeClient(configuration);
  }

  async function currentProfile() {
    if (!loginClient) return null;
    const { session } = await use(loginClient.getSession());
    return verifiedProfile(session?.user);
  }

  async function requireProfile() {
    const profile = await currentProfile();
    if (!profile) throw new InputError('Войдите в аккаунт приложения.');
    return profile;
  }

  async function closeRecovery() {
    const attempt = recovery;
    recovery = null;
    if (attempt?.verifiedAt) await attempt.client.signOut({ scope: 'local' }).catch(() => {});
  }

  async function request(action, payload) {
    await loadConfiguration();
    if (action === 'status') {
      return { configured: Boolean(configuration), managed: Boolean(configuration?.managed), profile: await currentProfile() };
    }
    if (action === 'configure') {
      if (configuration?.managed) throw new InputError('Этот параметр задан в установке приложения.');
      if (await currentProfile()) throw new InputError('Выйдите из аккаунта перед сменой проекта.');
      const next = publicConfig(payload);
      const client = makeClient(next);
      await fs.writeFile(`${localFile}.tmp`, JSON.stringify(next), { mode: 0o600 });
      await fs.rename(`${localFile}.tmp`, localFile);
      await closeRecovery();
      configuration = { ...next, managed: false };
      loginClient = client;
      return { configured: true, managed: false, profile: null };
    }
    if (!loginClient) throw new InputError('Сначала подключите сервис аккаунтов.');

    switch (action) {
      case 'signup': {
        const email = getEmail(payload.email);
        const password = getPassword(payload.password, true);
        const gameName = safeNickname(payload.gameName);
        const gameData = gameName ? { game_name: gameName } : {};
        const { session } = await use(loginClient.signUp({ email, password, options: { data: gameData } }));
        if (session) {
          await loginClient.signOut({ scope: 'local' });
          throw new InputError('Для регистрации включите подтверждение email в проекте Supabase.');
        }
        return null;
      }
      case 'verifyEmail': {
        const { user, session } = await use(loginClient.verifyOtp({ email: getEmail(payload.email), token: getCode(payload.code), type: 'email' }));
        const profile = verifiedProfile(user);
        if (!session || !profile) throw new InputError('Не удалось подтвердить email. Попробуйте войти в аккаунт.');
        await closeRecovery();
        phoneChange = null;
        return profile;
      }
      case 'resendEmail':
        await use(loginClient.resend({ email: getEmail(payload.email), type: 'signup' }));
        return null;
      case 'login': {
        const { user } = await use(loginClient.signInWithPassword({ email: getEmail(payload.email), password: getPassword(payload.password, false) }));
        const profile = verifiedProfile(user);
        if (!profile) {
          await loginClient.signOut({ scope: 'local' });
          throw new InputError('Подтвердите email перед входом.');
        }
        await closeRecovery();
        phoneChange = null;
        return profile;
      }
      case 'linkPhone': {
        const profile = await requireProfile();
        const phone = getPhone(payload.phone);
        if (profile.phone === phone) throw new InputError('Этот номер уже подтверждён.');
        await use(loginClient.updateUser({ phone }));
        phoneChange = { id: profile.id, phone };
        return null;
      }
      case 'linkGame': {
        await requireProfile();
        const gameName = safeNickname(payload.gameName);
        if (!gameName) throw new InputError('Запустите Warframe и дождитесь появления ника в приложении.');
        const { user } = await use(loginClient.updateUser({ data: { game_name: gameName } }));
        return verifiedProfile(user);
      }
      case 'verifyPhone': {
        const profile = await requireProfile();
        if (phoneChange?.id !== profile.id) throw new InputError('Сначала запросите код для нового номера.');
        await use(loginClient.verifyOtp({ phone: phoneChange.phone, token: getCode(payload.code), type: 'phone_change' }));
        const { user } = await use(loginClient.getUser());
        const updated = verifiedProfile(user);
        if (updated?.id !== profile.id || updated.phone !== phoneChange.phone) {
          throw new InputError('Не удалось подтвердить номер. Запросите новый код.');
        }
        phoneChange = null;
        return updated;
      }
      case 'sendRecovery': {
        const phone = getPhone(payload.phone);
        await closeRecovery();
        const client = makeClient(configuration);
        try {
          await use(client.signInWithOtp({ phone, options: { shouldCreateUser: false } }));
        } catch (error) {
          if (!['otp_disabled', 'user_not_found', 'signup_disabled', 'phone_not_confirmed'].includes(error.code)) throw error;
        }
        recovery = { client, phone, verifiedAt: 0 };
        return null;
      }
      case 'verifyRecovery': {
        if (!recovery || recovery.verifiedAt) throw new InputError('Сначала запросите код восстановления.');
        const { user, session } = await use(recovery.client.verifyOtp({ phone: recovery.phone, token: getCode(payload.code), type: 'sms' }));
        if (session) recovery.verifiedAt = Date.now();
        if (!session || verifiedProfile(user)?.phone !== recovery.phone) {
          await closeRecovery();
          throw new InputError('Аккаунт с подтверждённым номером и email не найден.');
        }
        return null;
      }
      case 'resetPassword': {
        if (!recovery?.verifiedAt) throw new InputError('Сначала подтвердите код восстановления.');
        if (Date.now() - recovery.verifiedAt > 10 * 60 * 1000) {
          await closeRecovery();
          throw new InputError('Срок восстановления истёк. Запросите SMS снова.');
        }
        await use(recovery.client.updateUser({ password: getPassword(payload.password, true) }));
        await closeRecovery();
        return null;
      }
      case 'cancelRecovery':
        await closeRecovery();
        return null;
      case 'logout':
        await loginClient.signOut({ scope: 'local' }).catch(() => {});
        loginClient = makeClient(configuration);
        phoneChange = null;
        await closeRecovery();
        return null;
      default:
        throw new InputError('Действие сервиса аккаунтов недоступно.');
    }
  }

  ipcMain.handle('auth:request', (event, action, payload = {}) => {
    const window = getWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      return { ok: false, message: 'Источник запроса недоступен.' };
    }
    const operation = queue.then(async () => {
      try {
        return { ok: true, data: await request(action, payload || {}) };
      } catch (error) {
        const message = error instanceof InputError ? error.message : Object.hasOwn(authErrors, error?.code) ? authErrors[error.code] : null;
        return { ok: false, message: message || 'Сервис аккаунтов не завершил запрос. Проверьте сеть и настройки Supabase.' };
      }
    });
    queue = operation.catch(() => {});
    return operation;
  });
}

module.exports = { registerAuth };
