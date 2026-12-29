import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { containsPromptInstructions } from '../shared/promptSafety.js';
import { compareRequirementsWithAI, extractApplication, extractAvailability, normalizeHttpLink, verifiedEmailFromText } from './sorter.js';

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
  });
  next();
});
const here = path.dirname(fileURLToPath(import.meta.url));
let storageQueue = Promise.resolve();
let storageWarning = null;

try {
  const envText = await readFile(path.resolve(here, '../.env'), 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const dataFile = path.resolve(process.env.APPLICATIONS_FILE || path.join(here, '../data/applications.json'));
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';

app.use(express.json({ limit: '100kb' }));

const rateBuckets = new Map();
app.use('/api', (req, res, next) => {
  const now = Date.now();
  const key = req.ip || 'unknown';
  const prior = rateBuckets.get(key);
  const bucket = prior && now - prior.startedAt < 60_000 ? prior : { startedAt: now, count: 0 };
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (bucket.count > 120) return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  if (rateBuckets.size > 500) for (const [ip, entry] of rateBuckets) if (now - entry.startedAt >= 60_000) rateBuckets.delete(ip);
  return next();
});

function withStorageLock(task) {
  const result = storageQueue.then(task, task);
  storageQueue = result.catch(() => {});
  return result;
}

async function writeApplications(items) {
  await mkdir(path.dirname(dataFile), { recursive: true });
  const tempFile = `${dataFile}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempFile, `${JSON.stringify(items, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(tempFile, dataFile);
  } catch (error) {
    await unlink(tempFile).catch(() => {});
    throw error;
  }
}

function applicationFingerprint(rawText) {
  const normalized = rawText.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(normalized).digest('hex');
}

async function readApplications() {
  let contents;
  try {
    contents = await readFile(dataFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  try {
    const items = JSON.parse(contents);
    if (!Array.isArray(items)) throw new SyntaxError('Application file must contain a JSON array.');
    if (items.some((item) => !item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim())) throw new SyntaxError('Application file contains an invalid record.');
    if (new Set(items.map((item) => item.id)).size !== items.length) throw new SyntaxError('Application file contains duplicate record IDs.');
    const cleanItems = items.map((item) => {
      const rawText = typeof item.rawText === 'string' ? item.rawText : '';
      const email = verifiedEmailFromText(rawText, item.email);
      return {
        ...item,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : null,
        rawText,
        skills: Array.isArray(item.skills) ? item.skills.filter((skill) => typeof skill === 'string').map((skill) => skill.trim()).filter(Boolean) : [],
        email,
        emailVerifiedFromText: Boolean(email),
        links: [...new Set((Array.isArray(item.links) ? item.links : []).map(normalizeHttpLink).filter(Boolean))],
        availability: extractAvailability(rawText) || (typeof item.availability === 'string' && item.availability.trim() ? item.availability.trim() : null),
        summary: typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim() : null,
        summarySource: ['ai', 'local'].includes(item.summarySource) ? item.summarySource : null,
        promptInjectionDetected: Boolean(item.promptInjectionDetected || containsPromptInstructions(rawText)),
        analysisStatus: ['complete', 'demo', 'failed'].includes(item.analysisStatus) ? item.analysisStatus : 'failed',
        analysisNotice: typeof item.analysisNotice === 'string' ? item.analysisNotice : null,
        decision: ['Take forward', 'Ask first', 'Hold'].includes(item.decision) ? item.decision : null
      };
    });
    const counts = new Map();
    for (const item of cleanItems) if (item.email) counts.set(item.email, (counts.get(item.email) || 0) + 1);
    const withEmailRepeats = cleanItems.map((item) => {
      const isRepeat = Boolean(item.email && counts.get(item.email) > 1);
      return { ...item, isRepeat, repeatStatus: item.email ? (isRepeat ? 'repeat' : 'unique') : 'unknown' };
    });
    const idsByText = new Map();
    for (const item of withEmailRepeats) {
      const fingerprint = applicationFingerprint(item.rawText);
      idsByText.set(fingerprint, [...(idsByText.get(fingerprint) || []), item.id]);
    }
    return withEmailRepeats.map((item) => {
      const ids = idsByText.get(applicationFingerprint(item.rawText)) || [];
      return { ...item, sameTextDuplicateOf: ids.length > 1 ? ids.find((id) => id !== item.id) : null };
    });
  } catch (error) {
    const backupFile = `${dataFile}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    await rename(dataFile, backupFile);
    await writeApplications([]);
    storageWarning = `Saved data was invalid. The original file was preserved as ${path.basename(backupFile)}; a new empty list was started.`;
    console.error(`Application data was invalid; preserved the original at ${backupFile}`);
    return [];
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true, aiConfigured: Boolean(process.env.GROQ_API_KEY) }));

app.get('/api/applications', async (_req, res) => {
  try {
    const items = await withStorageLock(readApplications);
    if (storageWarning) res.set('X-Data-Warning', storageWarning);
    return res.json(items);
  } catch (error) {
    console.error('Application load failed:', error.message);
    return res.status(500).json({ error: 'Could not load applications. Your data file was not changed.' });
  }
});

app.post('/api/applications', async (req, res) => {
  const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
  if (!rawText) return res.status(400).json({ error: 'Paste an application first.' });
  if (rawText.length > 30000) return res.status(413).json({ error: 'Application is too long (30,000 characters max).' });

  let analysis;
  try {
    analysis = await extractApplication(rawText);
  } catch (error) {
    console.error('Analysis failed; saving application for manual review:', error.message);
    analysis = {
      name: null,
      email: rawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null,
      skills: [], links: [], availability: null, summary: null,
      analysisStatus: 'failed',
      analysisNotice: 'Analysis failed. Original text is saved for manual review.'
    };
  }
  analysis.promptInjectionDetected = Boolean(analysis.promptInjectionDetected || containsPromptInstructions(rawText));

  try {
    const application = await withStorageLock(async () => {
      const applications = await readApplications();
      const email = verifiedEmailFromText(rawText, analysis.email);
      const prior = email ? applications.find((item) => item.email?.trim().toLowerCase() === email) : null;
      const identical = applications.find((item) => applicationFingerprint(item.rawText) === applicationFingerprint(rawText));
      const id = randomUUID();
      const duplicateOf = prior ? (prior.duplicateOf || prior.id) : null;
      const duplicateGroupOwner = prior ? (applications.find((item) => item.id === duplicateOf) || prior) : null;
      const item = {
        id,
        createdAt: new Date().toISOString(),
        rawText,
        ...analysis,
        email,
        emailVerifiedFromText: Boolean(email),
        links: [...new Set((Array.isArray(analysis.links) ? analysis.links : []).map(normalizeHttpLink).filter(Boolean))],
        duplicateOf,
        isRepeat: Boolean(prior),
        repeatStatus: email ? (prior ? 'repeat' : 'unique') : 'unknown',
        sameTextDuplicateOf: identical?.id || null,
        decision: null
      };
      if (duplicateGroupOwner) {
        duplicateGroupOwner.isRepeat = true;
        duplicateGroupOwner.repeatStatus = 'repeat';
        duplicateGroupOwner.repeatApplicationIds = [...new Set([...(duplicateGroupOwner.repeatApplicationIds || []), id])];
      }
      applications.unshift(item);
      await writeApplications(applications);
      storageWarning = null;
      return item;
    });
    return res.status(201).json(application);
  } catch (error) {
    console.error('Application save failed:', error.message);
    return res.status(500).json({ error: 'Could not save this application. The existing application file was left intact.' });
  }
});

app.post('/api/applications/:id/analyze', async (req, res) => {
  let existing;
  try {
    existing = await withStorageLock(async () => (await readApplications()).find((item) => item.id === req.params.id) || null);
  } catch {
    return res.status(500).json({ error: 'Could not load this application for analysis.' });
  }
  if (!existing) return res.status(404).json({ error: 'Application not found.' });
  let analysis;
  try {
    analysis = await extractApplication(existing.rawText);
  } catch (error) {
    return res.status(502).json({ error: `Analysis failed again: ${error.message}` });
  }
  try {
    const item = await withStorageLock(async () => {
      const applications = await readApplications();
      const index = applications.findIndex((entry) => entry.id === existing.id);
      if (index < 0) return null;
      applications[index] = {
        ...applications[index], ...analysis,
        email: verifiedEmailFromText(applications[index].rawText, analysis.email),
        emailVerifiedFromText: Boolean(verifiedEmailFromText(applications[index].rawText, analysis.email)),
        links: [...new Set((Array.isArray(analysis.links) ? analysis.links : []).map(normalizeHttpLink).filter(Boolean))]
      };
      await writeApplications(applications);
      return applications[index];
    });
    if (!item) return res.status(404).json({ error: 'Application was removed before analysis finished.' });
    return res.json(item);
  } catch (error) {
    console.error('Reanalysis save failed:', error.message);
    return res.status(500).json({ error: 'Analysis completed, but the updated result could not be saved.' });
  }
});

app.post('/api/applications/:id/compare', async (req, res) => {
  const rawRequirements = req.body?.requirements;
  if (typeof rawRequirements !== 'string' || rawRequirements.length > 5000) {
    return res.status(400).json({ error: 'Enter requirements of 5,000 characters or fewer.' });
  }
  const requirements = rawRequirements.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  if (!requirements.length || requirements.length > 40 || requirements.some((item) => item.length > 200)) {
    return res.status(400).json({ error: 'Enter 1–40 requirements, with each requirement 200 characters or fewer.' });
  }
  let existing;
  try {
    existing = await withStorageLock(async () => (await readApplications()).find((item) => item.id === req.params.id) || null);
  } catch {
    return res.status(500).json({ error: 'Could not load this application for comparison.' });
  }
  if (!existing) return res.status(404).json({ error: 'Application not found.' });
  try {
    const comparison = await compareRequirementsWithAI(existing.rawText, requirements.join('\n'));
    return res.json(comparison);
  } catch (error) {
    console.error('AI requirement comparison failed:', error.message);
    return res.status(502).json({ error: `AI comparison unavailable: ${error.message}` });
  }
});

app.patch('/api/applications/:id/decision', async (req, res) => {
  const allowed = ['Take forward', 'Ask first', 'Hold'];
  if (req.body?.decision !== null && !allowed.includes(req.body?.decision)) return res.status(400).json({ error: 'Choose a supported human review status or clear the current status.' });
  try {
    const item = await withStorageLock(async () => {
      const applications = await readApplications();
      const found = applications.find((entry) => entry.id === req.params.id);
      if (!found) return null;
      found.decision = req.body.decision;
      found.reviewedAt = req.body.decision === null ? null : new Date().toISOString();
      await writeApplications(applications);
      return found;
    });
    if (!item) return res.status(404).json({ error: 'Application not found.' });
    return res.json(item);
  } catch (error) {
    console.error('Review status save failed:', error.message);
    return res.status(500).json({ error: 'Could not save the review status. Please retry.' });
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use(express.static(path.resolve(here, '../client/dist')));
app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body must be valid JSON.' });
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
  console.error('Request failed:', error.message);
  return res.status(500).json({ error: 'Unexpected server error.' });
});

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) app.listen(port, host, () => console.log(`Application Sorter API listening on http://${host}:${port}`));

export { app };
