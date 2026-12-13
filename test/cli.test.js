'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('../src/cli');

test('parses --base-url and -v/--version', () => {
  const spaced = parseArgs(['--base-url', 'https://proxy.example/v1']);
  assert.equal(spaced.baseUrl, 'https://proxy.example/v1');

  const inline = parseArgs(['--base-url=https://proxy.example/v2']);
  assert.equal(inline.baseUrl, 'https://proxy.example/v2');

  assert.equal(parseArgs(['-v']).version, true);
  assert.equal(parseArgs(['--version']).version, true);

  assert.throws(() => parseArgs(['--endpoint', 'https://x']), /Неизвестный аргумент/);
  assert.throws(() => parseArgs(['--base-url', 'not a url']), /Некорректный base URL/);
  assert.throws(() => parseArgs(['--base-url', 'ftp://x/v1']), /http:\/\/ или https:\/\//);
});

test('uses CHADAI_BASE_URL from the environment', () => {
  const previous = process.env.CHADAI_BASE_URL;
  process.env.CHADAI_BASE_URL = 'https://env.example/v1';
  try {
    assert.equal(parseArgs([]).baseUrl, 'https://env.example/v1');
  } finally {
    if (previous === undefined) delete process.env.CHADAI_BASE_URL;
    else process.env.CHADAI_BASE_URL = previous;
  }
});

test('distinguishes an explicit empty token from no token', () => {
  const savedKey = process.env.CHADAI_API_KEY;
  delete process.env.CHADAI_API_KEY;

  try {
    const longEmpty = parseArgs(['--token=']);
    assert.equal(longEmpty.token, '');
    assert.equal(longEmpty.tokenSource, 'cli');
    assert.equal(longEmpty.tokenExplicit, true);

    const shortEmpty = parseArgs(['-t=']);
    assert.equal(shortEmpty.token, '');
    assert.equal(shortEmpty.tokenSource, 'cli');
    assert.equal(shortEmpty.tokenExplicit, true);

    const valueEmpty = parseArgs(['-t', '']);
    assert.equal(valueEmpty.token, '');
    assert.equal(valueEmpty.tokenSource, 'cli');
    assert.equal(valueEmpty.tokenExplicit, true);

    const bareShort = parseArgs(['-t']);
    assert.equal(bareShort.token, '');
    assert.equal(bareShort.tokenSource, 'cli');
    assert.equal(bareShort.tokenExplicit, true);

    const bareLong = parseArgs(['--token']);
    assert.equal(bareLong.token, '');
    assert.equal(bareLong.tokenSource, 'cli');
    assert.equal(bareLong.tokenExplicit, true);

    const bareBeforeFlag = parseArgs(['-t', '--dry-run']);
    assert.equal(bareBeforeFlag.token, '');
    assert.equal(bareBeforeFlag.tokenSource, 'cli');
    assert.equal(bareBeforeFlag.tokenExplicit, true);
    assert.equal(bareBeforeFlag.dryRun, true);

    const noToken = parseArgs([]);
    assert.equal(noToken.token, '');
    assert.equal(noToken.tokenSource, null);
    assert.equal(noToken.tokenExplicit, false);

    const cliToken = parseArgs(['--token', 'chad-test']);
    assert.equal(cliToken.token, 'chad-test');
    assert.equal(cliToken.tokenSource, 'cli');
    assert.equal(cliToken.tokenExplicit, true);
  } finally {
    if (savedKey === undefined) delete process.env.CHADAI_API_KEY;
    else process.env.CHADAI_API_KEY = savedKey;
  }
});