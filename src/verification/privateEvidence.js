const multer = require('multer');
const path = require('node:path');
const fs = require('node:fs/promises');

const FILE_LIMIT = 5 * 1024 * 1024;
const FILE_COUNT = 5;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.pdf': 'application/pdf' };
const starts = (bytes, hex) => bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
function validContent({ buffer, mimetype }) {
  switch (mimetype) {
    case 'image/jpeg': return starts(buffer, 'ffd8ff');
    case 'image/png': return starts(buffer, '89504e470d0a1a0a');
    case 'image/webp': return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    case 'application/pdf': return starts(buffer, '255044462d');
    default: return false;
  }
}

const parse = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: FILE_LIMIT, files: FILE_COUNT, fields: 50, parts: 56, fieldSize: 128 * 1024 },
  fileFilter(req, file, done) {
    file.originalname = path.posix.basename(file.originalname.replace(/\\/g, '/'))
      .replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
    const ext = path.extname(file.originalname).toLowerCase();
    if (!Object.hasOwn(MIME, ext) || MIME[ext] !== file.mimetype) {
      return done(Object.assign(new Error('Unsupported evidence type'), { code: 'EVIDENCE_FILE_TYPE' }));
    }
    done(null, true);
  }
}).any();

function uploadEvidence(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  if (!req.user?.id) return res.status(401).json({ code: 'AUTH_REQUIRED' });
  if (String(req.user.status).toUpperCase() !== 'ACTIVE') return res.status(403).json({ code: 'EVIDENCE_ACCESS_DENIED' });
  parse(req, res, error => {
    if (error) return res.status(error.code?.startsWith('LIMIT_') ? 413 : error.code === 'EVIDENCE_FILE_TYPE' ? 415 : 400)
      .json({ code: error instanceof multer.MulterError ? error.code : error.code === 'EVIDENCE_FILE_TYPE' ? error.code : 'INVALID_MULTIPART' });
    if (req.files?.some(file => !validContent(file))) return res.status(415).json({ code: 'EVIDENCE_FILE_TYPE' });
    next();
  });
}

const bundleIdPattern = /^bdl-[a-f0-9-]{36}$/i;
const keyPattern = /^v1\/bdl-[a-f0-9-]{36}\/(?:[0-4]\.enc|manifest\.enc)$/i;
const storageError = (code, status) => Object.assign(new Error('Private evidence unavailable'), { code, status });
async function request(method, key, body, env = process.env) {
  if (!keyPattern.test(key)) throw storageError('EVIDENCE_NOT_FOUND', 404);
  const { EVIDENCE_STORAGE_URL, EVIDENCE_STORAGE_BUCKET, EVIDENCE_STORAGE_KEY } = env;
  if (!EVIDENCE_STORAGE_URL || !EVIDENCE_STORAGE_KEY || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(EVIDENCE_STORAGE_BUCKET || '')) {
    throw storageError('EVIDENCE_STORAGE_NOT_CONFIGURED', 503);
  }
  const base = new URL(EVIDENCE_STORAGE_URL);
  const localMock = env.NODE_ENV === 'test' && env.EVIDENCE_STORAGE_LOCAL_MOCK === 'true' && base.hostname === '127.0.0.1';
  if ((!localMock && base.protocol !== 'https:') || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
    throw storageError('EVIDENCE_STORAGE_NOT_CONFIGURED', 503);
  }
  const endpoint = method === 'GET' ? 'object/authenticated' : 'object';
  const url = new URL(`/storage/v1/${endpoint}/${EVIDENCE_STORAGE_BUCKET}/${key}`, base);
  try {
    const response = await fetch(url, { method, body, redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { apikey: EVIDENCE_STORAGE_KEY,
        ...(EVIDENCE_STORAGE_KEY.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${EVIDENCE_STORAGE_KEY}` }),
        ...(body ? { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'x-upsert': 'false' } : {}) } });
    if (!response.ok || method !== 'GET') {
      await response.body?.cancel();
      if (response.ok) return;
      if (method === 'GET' && response.status === 404) throw storageError('EVIDENCE_NOT_FOUND', 404);
      throw storageError('EVIDENCE_STORAGE_UNAVAILABLE', 503);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > FILE_LIMIT + 28) throw storageError('EVIDENCE_STORAGE_UNAVAILABLE', 503);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (error) {
    if (error.code?.startsWith('EVIDENCE_')) throw error;
    throw storageError('EVIDENCE_STORAGE_UNAVAILABLE', 503);
  }
}

async function deleteObjects(keys) {
  if (!keys.length) return;
  // Supabase's batch delete endpoint accepts object keys relative to the bucket.
  const { EVIDENCE_STORAGE_URL, EVIDENCE_STORAGE_BUCKET, EVIDENCE_STORAGE_KEY } = process.env;
  try {
    const base = new URL(EVIDENCE_STORAGE_URL);
    const response = await fetch(new URL(`/storage/v1/object/${EVIDENCE_STORAGE_BUCKET}`, base), {
      method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { apikey: EVIDENCE_STORAGE_KEY, 'Content-Type': 'application/json',
        ...(EVIDENCE_STORAGE_KEY.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${EVIDENCE_STORAGE_KEY}` }) },
      body: JSON.stringify({ prefixes: keys })
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error();
  } catch { console.error('[Evidence] Partial upload cleanup failed; review private bucket for orphan objects'); }
}

async function readStoredFile(file) {
  if (file.objectKey) return request('GET', file.objectKey);
  // Legacy metadata remains readable only inside an explicitly permitted private root.
  const root = process.env.EVIDENCE_LEGACY_DIR || (process.env.VERCEL ? '/tmp/uploads' : path.resolve(__dirname, '../../uploads'));
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(root), fs.realpath(file.path)]);
    const relative = path.relative(realRoot, realFile);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error();
    const stat = await fs.stat(realFile);
    if (!stat.isFile() || stat.size > FILE_LIMIT + 28) throw new Error();
    return await fs.readFile(realFile);
  } catch { throw storageError('EVIDENCE_NOT_FOUND', 404); }
}

module.exports = { uploadEvidence, request, deleteObjects, readStoredFile, bundleIdPattern, FILE_LIMIT, MIME };