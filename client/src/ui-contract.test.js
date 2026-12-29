import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadEnv } from 'vite';
import { resolvePorts } from '../../vite.config.js';

const source = await readFile(new URL('./main.jsx', import.meta.url), 'utf8');
const css = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
const viteConfig = await readFile(new URL('../../vite.config.js', import.meta.url), 'utf8');
const packageConfig = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

test('review page retains the key loading, paste, refresh, status, and reset safeguards', () => {
  assert.match(source, /loading \? <div className="empty-inbox">Loading applications/);
  assert.match(source, /disabled=\{busy\}/);
  assert.match(source, /onPaste=\{pasteText\}/);
  assert.match(source, /aria-label="Refresh applications"/);
  assert.match(source, /className="text-button" disabled=\{busy\} onClick=\{\(\) => setRawText\(''\)\}>Clear/);
  assert.match(source, /disabled=\{decisionBusy\}/);
  assert.match(source, /onClick=\{\(\) => decide\(null\)\}>Reset/);
  assert.match(source, /new Date\(active\.createdAt\)\.toLocaleString\(\)/);
  assert.match(source, /fetch\('\/api\/health'\)/);
  assert.match(source, /AI summary, verify/);
  assert.match(source, /Check with Groq/);
  assert.match(source, /AI suggested · verify/);
  assert.match(source, /pattern-based and may miss other wording/);
  assert.match(source, /x-data-warning/);
  assert.doesNotMatch(css, /font(?:-size)?\s*:\s*(?:\d+\s+)?[89]px/);
  assert.match(viteConfig, /loadEnv\(mode, process\.cwd\(\), ''\)/);
  assert.equal(packageConfig.scripts['dev:lan'], 'node scripts/dev-lan.js');
  assert.match(packageConfig.scripts['dev:api'], /--env-file-if-exists=\.env/);
  assert.match(packageConfig.scripts.start, /--env-file-if-exists=\.env/);
});

test('Vite loads API and page ports from dotenv values', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'sortwise-vite-env-'));
  try {
    await writeFile(path.join(folder, '.env'), 'PORT=3999\nVITE_PORT=5188\n');
    const loaded = loadEnv('development', folder, '');
    assert.deepEqual(resolvePorts(loaded), { apiPort: 3999, webPort: 5188 });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
