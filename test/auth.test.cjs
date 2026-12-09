const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const sourcePath = path.join(__dirname, '..', 'auth-service.cjs');
const project = { url: 'https://relay-test.supabase.co', key: 'sb_publishable_fake_project_key' };
const email = 'player@example.test';
const phone = '+79991234567';
const password = 'FirstPassword33';
const newPassword = 'SecondPassword83';
const code = '000721';

function mockAuthApi() {
  const users = new Map();
  const sessions = new Map();
  const requests = [];
  let serial = 0;

  const invalid = (code, status = 400) => Response.json({ code, message: code }, {
    status, headers: { 'x-supabase-api-version': '2024-01-01' },
  });
  function session(user) {
    const token = `access-${++serial}`;
    sessions.set(token, user);
    return Response.json({ access_token: token, refresh_token: `refresh-${serial}`, expires_in: 3600, token_type: 'bearer', user: user.profile });
  }

  async function fetch(input, options) {
    const url = new URL(input);
    const endpoint = url.pathname.replace('/auth/v1', '');
    const payload = JSON.parse(options.body || '{}');
    const token = new Headers(options.headers).get('authorization')?.replace(/^Bearer /i, '');
    const active = sessions.get(token);
    requests.push({ endpoint, payload });
    assert.equal(url.origin, project.url);
    assert.equal(options.redirect, 'error');
    switch (endpoint) {
      case '/signup': {
        const profile = { id: `account-${users.size + 1}`, email: payload.email, user_metadata: payload.data || {} };
        users.set(payload.email, { profile, password: payload.password });
        return Response.json(profile);
      }
      case '/resend':
        assert.equal(payload.type, 'signup');
        return Response.json({});
      case '/verify': {
        if (payload.token !== code) return invalid('otp_expired');
        if (payload.type === 'email') {
          const user = users.get(payload.email);
          if (!user) return invalid('otp_expired');
          user.profile.email_confirmed_at = new Date().toISOString();
          return session(user);
        }
        const user = [...users.values()].find(user => payload.type === 'phone_change'
          ? user.pendingPhone === payload.phone
          : user.recoverySent && user.profile.phone === payload.phone.slice(1));
        if (!user) return invalid('otp_expired');
        if (payload.type === 'phone_change') {
          user.profile.phone = payload.phone.slice(1);
          user.profile.phone_confirmed_at = new Date().toISOString();
          user.pendingPhone = null;
        } else {
          assert.equal(payload.type, 'sms');
          user.recoverySent = false;
        }
        return session(user);
      }
      case '/token': {
        const user = users.get(payload.email);
        if (!user || user.password !== payload.password) return invalid('invalid_credentials');
        if (!user.profile.email_confirmed_at) return invalid('email_not_confirmed');
        return session(user);
      }
      case '/user':
        if (!active) return invalid('session_not_found', 401);
        if (options.method === 'PUT') {
          if (payload.phone) active.pendingPhone = payload.phone;
          if (payload.password) active.password = payload.password;
          if (payload.data) Object.assign(active.profile.user_metadata, payload.data);
        }
        return Response.json(active.profile);
      case '/otp': {
        assert.equal(payload.create_user, false);
        const existing = [...users.values()].find(user => user.profile.phone === payload.phone.slice(1));
        if (!existing) return invalid('otp_disabled');
        existing.recoverySent = true;
        return Response.json({});
      }
      case '/logout':
        assert.equal(url.searchParams.get('scope'), 'local');
        sessions.delete(token);
        return new Response(null, { status: 204 });
      default:
        throw new Error(`Unexpected Supabase endpoint ${endpoint}`);
    }
  }

  return { fetch, requests };
}

async function fixture(t, api = mockAuthApi(), configured = true) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'tenno-relay-auth-'));
  t.after(() => fs.rm(folder, { force: true, recursive: true }));
  const module = { exports: {} };
  const fakeApp = { getPath: key => key === 'userData' ? folder : null };
  const globals = {
    require: name => name === 'electron' ? { app: fakeApp } : require(name),
    process: { env: {}, resourcesPath: folder },
    __dirname: path.dirname(sourcePath),
    module, Buffer, URL, AbortSignal, fetch: api.fetch,
  };
  vm.runInNewContext(await fs.readFile(sourcePath, 'utf8'), globals, { filename: sourcePath });
  let ipcHandler;
  const window = { webContents: { mainFrame: {} } };
  module.exports.registerAuth({ handle(channel, handler) {
    assert.equal(channel, 'auth:request');
    ipcHandler = handler;
  } }, () => window);
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  const invoke = (action, data) => ipcHandler(event, action, data);
  if (configured) assert.equal((await invoke('configure', project)).ok, true);
  return { invoke, api, unauthorized: () => ipcHandler({}, 'status') };
}

test('requires a public key and accepts IPC from the application frame only', async t => {
  const { invoke, unauthorized, api } = await fixture(t, mockAuthApi(), false);
  assert.equal((await invoke('status')).data.configured, false);
  assert.equal((await unauthorized()).ok, false);
  assert.equal((await invoke('configure', { ...project, url: 'https://example.test' })).ok, false);
  assert.equal((await invoke('configure', { ...project, key: 'sb_secret_forbidden_key' })).ok, false);
  const claims = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  assert.equal((await invoke('configure', { ...project, key: `eyJhbGciOiJIUzI1NiJ9.${claims}.fakesig` })).ok, false);
  assert.equal(api.requests.length, 0);
});

test('registers only after email verification and returns no auth tokens to the renderer', async t => {
  const { invoke } = await fixture(t);
  assert.equal((await invoke('signup', { email, password, gameName: 'Solo.Operator' })).ok, true);
  assert.equal((await invoke('status')).data.profile, null);
  assert.equal((await invoke('login', { email, password })).ok, false);
  assert.equal((await invoke('resendEmail', { email })).ok, true);
  assert.equal((await invoke('verifyEmail', { email, code: '555555' })).ok, false);
  const { ok, data } = await invoke('verifyEmail', { email, code });
  assert.equal(ok, true);
  assert.deepEqual(Object.keys(data).sort(), ['email', 'gameName', 'id', 'phone']);
  assert.equal(data.email, email);
  assert.equal(data.gameName, 'Solo.Operator');
  assert.equal(data.phone, null);
  assert.equal((await invoke('linkGame', { gameName: 'New.Operator' })).data.gameName, 'New.Operator');
  assert.equal((await invoke('configure', project)).ok, false);
  assert.equal((await invoke('logout')).ok, true);
  assert.equal((await invoke('status')).data.profile, null);
});

test('links a confirmed number and resets only the matching account after SMS verification', async t => {
  const api = mockAuthApi();
  const { invoke } = await fixture(t, api);
  const second = await fixture(t, api);
  const otherEmail = 'other@example.test';
  assert.equal((await second.invoke('signup', { email: otherEmail, password })).ok, true);
  assert.equal((await second.invoke('verifyEmail', { email: otherEmail, code })).ok, true);
  assert.equal((await invoke('signup', { email, password })).ok, true);
  assert.equal((await invoke('verifyEmail', { email, code })).ok, true);
  assert.equal((await invoke('linkPhone', { phone })).ok, true);
  assert.equal((await invoke('status')).data.profile.phone, null);
  assert.equal((await invoke('verifyPhone', { code: '111111' })).ok, false);
  const linked = await invoke('verifyPhone', { code });
  assert.equal(linked.ok, true);
  assert.equal(linked.data.phone, phone);
  assert.equal((await invoke('logout')).ok, true);

  assert.equal((await invoke('sendRecovery', { phone: '+79991234568' })).ok, true);
  assert.equal((await invoke('verifyRecovery', { code })).ok, false);
  assert.equal((await invoke('sendRecovery', { phone })).ok, true);
  assert.equal((await invoke('resetPassword', { password: newPassword })).ok, false);
  assert.equal((await invoke('verifyRecovery', { code })).ok, true);
  assert.equal((await invoke('status')).data.profile, null);
  assert.equal((await second.invoke('status')).data.profile.email, otherEmail);
  assert.equal((await invoke('resetPassword', { password: newPassword })).ok, true);
  assert.equal((await invoke('resetPassword', { password })).ok, false);
  assert.equal((await invoke('login', { email, password })).ok, false);
  assert.equal((await invoke('login', { email, password: newPassword })).data.email, email);
  assert.equal((await second.invoke('logout')).ok, true);
  assert.equal((await second.invoke('login', { email: otherEmail, password })).data.email, otherEmail);
});
