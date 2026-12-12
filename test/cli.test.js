'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('../src/cli');

test('distinguishes an explicit empty token from no token', () => {
  const savedKey = process.env.CHADAI_API_KEY;
  const savedToken = process.env.CHAD_TOKEN;
  delete process.env.CHADAI_API_KEY;
  delete process.env.CHAD_TOKEN;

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
    if (savedToken === undefined) delete process.env.CHAD_TOKEN;
    else process.env.CHAD_TOKEN = savedToken;
  }
});