'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer } = require('./helpers/test-context');

test('write API rejects cross-site origins and non-JSON bodies', async (t) => {
  const { baseUrl: base } = await startTestServer(t, { stockStrengthJob: { rerun: () => ({}) } });

  const crossSite = await fetch(`${base}/api/stock-strength/job/run`, {
    method: 'POST',
    headers: { Origin: 'http://evil.example' },
  });
  assert.equal(crossSite.status, 403);

  const sameSite = await fetch(`${base}/api/stock-strength/job/run`, {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(sameSite.status, 202);

  const plainText = await fetch(`${base}/api/stock-strength/job/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: '{}',
  });
  assert.equal(plainText.status, 415);
});

test('static responses set cache, compression and HEAD headers', async (t) => {
  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
  const assetsDir = path.join(__dirname, '..', 'dist', 'assets');
  if (!fs.existsSync(distIndex) || !fs.existsSync(assetsDir)) {
    t.skip('需要先执行 npm run build');
    return;
  }
  const { baseUrl: base } = await startTestServer(t, { stockStrengthJob: { rerun: () => ({}) } });

  const page = await fetch(`${base}/investment/research`, {
    headers: { 'Accept-Encoding': 'gzip' },
  });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal(page.headers.get('content-encoding'), 'gzip');
  assert.match(page.headers.get('vary') || '', /Accept-Encoding/);

  const assetName = fs.readdirSync(assetsDir).find((name) => name.endsWith('.js'));
  const asset = await fetch(`${base}/assets/${assetName}`, { method: 'HEAD' });
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control') || '', /immutable/);
  assert.equal(await asset.text(), '');

  const mediaRoot = path.join(__dirname, '..', 'dist', 'research', 'media');
  if (fs.existsSync(mediaRoot)) {
    const folder = fs.readdirSync(mediaRoot).find((name) => {
      const full = path.join(mediaRoot, name);
      return fs.statSync(full).isDirectory() && fs.readdirSync(full).length > 0;
    });
    if (folder) {
      const image = fs.readdirSync(path.join(mediaRoot, folder))[0];
      const media = await fetch(
        `${base}/research/media/${encodeURIComponent(folder)}/${encodeURIComponent(image)}`,
        { method: 'HEAD' },
      );
      assert.equal(media.status, 200);
      assert.match(media.headers.get('content-type') || '', /^image\//);
      assert.match(media.headers.get('cache-control') || '', /immutable/);
    }
  }
});
