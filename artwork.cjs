const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOTS = {
  wfcd: 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/img/',
  market: 'https://warframe.market/static/assets/',
};
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const MAX_FILE = 2 * 1024 * 1024;
const MAX_CACHE = 96 * 1024 * 1024;

function artworkSource(url) {
  const parsed = new URL(url);
  const host = parsed.hostname;
  const file = parsed.pathname.slice(1);
  const mime = TYPES[path.extname(file).toLowerCase().slice(1)];
  if (parsed.protocol !== 'relay-art:' || !Object.hasOwn(ROOTS, host) || !mime ||
      parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash || file.length > 230) return null;
  if (host === 'wfcd' && !/^[\w.-]+$/.test(file)) return null;
  if (host === 'market' && !/^items\/images\/[a-z-]+\/(?:thumbs\/)?[\w.-]+$/.test(file)) return null;
  return { href: new URL(file, ROOTS[host]).href, mime };
}

async function download(source, clientVersion) {
  const response = await fetch(source.href, {
    redirect: 'error',
    signal: AbortSignal.timeout(12500),
    headers: { 'User-Agent': `TennoRelay/${clientVersion} (+https://github.com/Now2were/tenno-relay)` }
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== source.mime ||
      Number(response.headers.get('content-length')) > MAX_FILE || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > MAX_FILE) return null;
    chunks.push(chunk);
  }
  return length ? Buffer.concat(chunks, length) : null;
}

async function trimCache(directory) {
  const files = await fs.readdir(directory).catch(() => []);
  const entries = (await Promise.all(files.filter(name => /^[a-f\d]{64}$/.test(name)).map(async name => {
    const file = path.join(directory, name);
    const stat = await fs.stat(file).catch(() => null);
    return stat?.isFile() ? { file, size: stat.size, time: stat.mtimeMs } : null;
  }))).filter(Boolean).sort((a, b) => a.time - b.time);
  let size = entries.reduce((sum, entry) => sum + entry.size, 0);
  for (const entry of entries) {
    if (size <= MAX_CACHE) break;
    const removed = await fs.unlink(entry.file).then(() => true, () => false);
    if (removed) size -= entry.size;
  }
}

function registerArtwork(protocol, directory, clientVersion) {
  const running = new Map();
  const missing = new Map();
  let nextDownload = Promise.resolve();
  let writes = 0;

  function scheduleDownload(source) {
    const turn = nextDownload;
    nextDownload = turn.then(() => new Promise(resolve => setTimeout(resolve, 360)));
    return turn.then(() => download(source, clientVersion));
  }

  protocol.handle('relay-art', async request => {
    let source;
    try { source = artworkSource(request.url); }
    catch { return new Response(null, { status: 400 }); }
    if (!source || request.method !== 'GET') return new Response(null, { status: 400 });
    const key = createHash('sha256').update(source.href).digest('hex');
    const file = path.join(directory, key);
    let bytes = await fs.readFile(file).catch(() => null);
    if (!bytes) {
      if (missing.get(key) > Date.now()) return new Response(null, { status: 404 });
      if (!running.has(key)) {
        if (running.size >= 24) return new Response(null, { status: 503 });
        const job = scheduleDownload(source).then(async bytes => {
          if (!bytes) {
            if (missing.size >= 160) missing.delete(missing.keys().next().value);
            missing.set(key, Date.now() + 10 * 60 * 1000);
            return null;
          }
          try {
            await fs.mkdir(directory, { recursive: true });
            await fs.writeFile(file + '.tmp', bytes);
            await fs.rename(file + '.tmp', file);
            if (++writes % 20 === 0) void trimCache(directory).catch(() => {});
          } catch { /* The image is still available for this request. */ }
          return bytes;
        }).catch(() => null).finally(() => running.delete(key));
        running.set(key, job);
      }
      bytes = await running.get(key);
    }
    if (!bytes) return new Response(null, { status: 404 });
    return new Response(bytes, { headers: { 'Content-Type': source.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
  });
  void trimCache(directory).catch(() => {});
}

module.exports = { registerArtwork };
