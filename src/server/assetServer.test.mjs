import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startAssetServer} from './assetServer.mjs';

test('assetServer serves dist static files, config JSON, allowlisted assets with Range, and blocks traversal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-srv-test-'));
  const distDir = join(dir, 'dist');
  mkdirSync(join(distDir, 'assets'), {recursive: true});
  writeFileSync(join(distDir, 'index.html'), '<h1>Mutv</h1>');
  writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log(1);');
  const secret = join(dir, 'secret.txt');
  writeFileSync(secret, 'nope');
  const media = join(dir, 'sample.bin');
  writeFileSync(media, '0123456789');

  const server = await startAssetServer({
    distDir,
    allowlist: [{id: 'media-0', path: media}],
    config: {hello: 'world'},
  });

  try {
    assert.ok(server.url.startsWith('http://127.0.0.1:'));

    const indexRes = await fetch(`${server.url}/`);
    assert.equal(indexRes.status, 200);
    assert.equal(await indexRes.text(), '<h1>Mutv</h1>');

    const cfgRes = await fetch(`${server.url}/__mutv/config.json`);
    assert.equal(cfgRes.status, 200);
    assert.deepEqual(await cfgRes.json(), {hello: 'world'});

    const fullRes = await fetch(`${server.url}${server.assetUrls['media-0']}`);
    assert.equal(fullRes.status, 200);
    assert.equal(await fullRes.text(), '0123456789');

    const rangeRes = await fetch(`${server.url}${server.assetUrls['media-0']}`, {
      headers: {Range: 'bytes=2-5'},
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal(await rangeRes.text(), '2345');

    const missingAsset = await fetch(`${server.url}/__mutv/asset/unknown`);
    assert.equal(missingAsset.status, 404);

    const traversal = await fetch(`${server.url}/../secret.txt`);
    assert.ok(traversal.status === 403 || traversal.status === 404);
  } finally {
    await server.close();
    rmSync(dir, {recursive: true, force: true});
  }
});
