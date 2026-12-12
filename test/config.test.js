'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseDocument } = require('yaml');

const {
  mergeOpenCodeConfig,
  getOpenCodeChadaiModelIds,
  hasOpenCodeChadai,
  getOpenCodeChadaiApiKey,
  loadOpenCodeConfig,
  stringifyOpenCodeConfig,
  writeOpenCodeConfig,
} = require('../src/opencode');
const {
  mergeDshPatchText,
  mergeCredentialsText,
  applyDsh,
  readExistingDshModelIds,
  getDshApiKey,
  buildDshProviderConfig,
} = require('../src/dsh');
const { groupModels, toModelMap } = require('../src/models');

function sampleModels() {
  const groups = groupModels([
    {
      id: 'deepseek-v4.1-flash',
      owned_by: 'deepseek',
      is_old_model: false,
      input_cost_per_million_tokens: '16.32',
      output_cost_per_million_tokens: '65.28',
      cached_cost_per_million_tokens: '0.33',
    },
    { id: 'gpt-6.2-astra', owned_by: 'openai', is_old_model: false },
    { id: 'gpt-4.1', owned_by: 'openai', is_old_model: true },
  ]);
  return [...toModelMap(groups, new Set(['deepseek-v4.1-flash', 'gpt-6.2-astra'])).values()];
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chadai-connect-'));
}

test('merges a v2 OpenCode provider without dropping other providers', () => {
  const config = {
    $schema: 'https://opencode.ai/config.json',
    providers: {
      other: { name: 'Other', package: '@ai-sdk/openai-compatible', settings: { baseURL: 'http://x' }, models: {} },
      chadai: {
        name: 'Chad AI',
        package: '@ai-sdk/openai-compatible',
        settings: { apiKey: 'old', baseURL: 'old' },
        models: {
          'gpt-6.2-astra': { cost: { input: 1 }, custom: true },
        },
      },
    },
  };

  const merged = mergeOpenCodeConfig(config, {
    token: 'chad-new',
    models: sampleModels(),
    endpoint: 'https://chadgpt.ru/api/v1',
  });

  assert.equal(merged.kind, 'v2');
  assert.ok(merged.config.providers.other);
  assert.equal(merged.config.providers.chadai.settings.apiKey, 'chad-new');
  assert.equal(merged.config.providers.chadai.settings.baseURL, 'https://chadgpt.ru/api/v1');
  assert.deepEqual(Object.keys(merged.config.providers.chadai.models).sort(), ['deepseek-v4.1-flash', 'gpt-6.2-astra']);
  assert.deepEqual(merged.config.providers.chadai.models['gpt-6.2-astra'].cost, { input: 1 });
  assert.equal(merged.config.providers.chadai.models['gpt-6.2-astra'].custom, true);
  assert.equal(merged.config.providers.chadai.models['deepseek-v4.1-flash'].capabilities.reasoning.supported, true);
  assert.deepEqual(merged.config.providers.chadai.models['deepseek-v4.1-flash'].capabilities.input, ['text', 'image']);
  assert.deepEqual(merged.config.providers.chadai.models['deepseek-v4.1-flash'].compatibility, { reasoningField: 'reasoning_content' });
  assert.deepEqual(merged.config.providers.chadai.models['deepseek-v4.1-flash'].cost, {
    input: 16.32,
    output: 65.28,
    cache_read: 0.33,
  });
  assert.equal(hasOpenCodeChadai(merged.config), true);
  assert.equal(getOpenCodeChadaiModelIds(merged.config).size, 2);
});

test('merges a v1 OpenCode provider with npm/options fields', () => {
  const config = {
    provider: {
      other: { npm: '@ai-sdk/openai-compatible', options: {}, models: {} },
    },
  };
  const merged = mergeOpenCodeConfig(config, {
    token: 'chad-new',
    models: sampleModels(),
    endpoint: 'https://chadgpt.ru/api/v1',
  });
  assert.equal(merged.kind, 'v1');
  assert.ok(merged.config.provider.other);
  assert.equal(merged.config.provider.chadai.npm, '@ai-sdk/openai-compatible');
  assert.equal(merged.config.provider.chadai.options.apiKey, 'chad-new');
  assert.equal(merged.config.provider.chadai.models['gpt-6.2-astra'].attachment, true);
  assert.deepEqual(merged.config.provider.chadai.models['deepseek-v4.1-flash'].modalities, {
    input: ['text', 'image'],
    output: ['text'],
  });
  assert.deepEqual(merged.config.provider.chadai.models['deepseek-v4.1-flash'].cost, {
    input: 16.32,
    output: 65.28,
    cache_read: 0.33,
  });
});

test('keeps cost, limit, reasoning and input inline in OpenCode JSON', () => {
  const merged = mergeOpenCodeConfig({ providers: {} }, {
    token: 'chad-new',
    models: sampleModels(),
    endpoint: 'https://chadgpt.ru/api/v1',
  });
  const text = stringifyOpenCodeConfig(merged.config);
  assert.match(text, /"limit": \{ "context": 1000000, "output": 384000 \}/);
  assert.match(text, /"input": \["text", "image"\]/);
  assert.match(text, /"reasoning": \{ "supported": true, "effort": \["minimal", "low", "medium", "high", "xhigh"\], "toggle": true \}/);
  assert.match(text, /"cost": \{ "input": 16\.32, "output": 65\.28, "cache_read": 0\.33 \}/);
  assert.match(text, /"compatibility": \{ "reasoningField": "reasoning_content" \}/);
  assert.doesNotMatch(text, /"input": \[\n/);
});

test('writes OpenCode JSON and keeps a backup', () => {
  const dir = tempDir();
  const file = path.join(dir, 'opencode.json');
  fs.writeFileSync(file, '{"providers":{}}\n');
  const loaded = loadOpenCodeConfig(file);
  const merged = mergeOpenCodeConfig(loaded.config, {
    token: 'chad-new',
    models: sampleModels(),
    endpoint: 'https://chadgpt.ru/api/v1',
  });
  const written = writeOpenCodeConfig(file, merged.config);
  assert.ok(fs.existsSync(file));
  assert.ok(fs.existsSync(written.backupPath));
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(parsed.providers.chadai);
});

test('merges into an existing llm-pi-ai entry and preserves comments/other providers', () => {
  const provider = buildDshProviderConfig(sampleModels(), 'https://chadgpt.ru/api/v1');
  const source = `# profile header
- id: llm-pi-ai # adapter
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      openai:
        apiKeyEnv: OPENAI_API_KEY # keep me
        api: openai-completions
- id: other
  config:
    x: 1
`;
  const output = mergeDshPatchText(source, provider, 'cordis.patch.yml');
  assert.match(output, /# profile header/);
  assert.match(output, /# keep me/);
  assert.match(output, /chadai:/);
  assert.match(output, /input: \[text, image\]/);
  assert.match(output, /reasoningEfforts: \{off: null, minimal: minimal, low: low, medium: medium, high: high, xhigh: xhigh\}/);
  assert.match(output, /compat: \{thinkingFormat: deepseek\}/);
  const doc = parseDocument(output);
  assert.equal(doc.errors.length, 0);
  const data = doc.toJS();
  const entry = data.find((item) => item.id === 'llm-pi-ai');
  assert.ok(entry.config.providers.openai);
  assert.equal(entry.config.providers.chadai.apiKeyEnv, 'CHADAI_API_KEY');
  assert.equal(entry.config.providers.chadai.models.length, 2);
});

test('appends a new entry to a patch that only has insert', () => {
  const provider = buildDshProviderConfig(sampleModels(), 'https://chadgpt.ru/api/v1');
  const source = `- insert:\n    - id: browse\n      name: '@deepseek-ai/dsh-mcp-client'\n`;
  const output = mergeDshPatchText(source, provider, 'cordis.patch.yml');
  const data = parseDocument(output).toJS();
  assert.equal(data.length, 2);
  assert.ok(data[0].insert);
  assert.equal(data[1].id, 'llm-pi-ai');
});

test('does not reserialize !!js files when appending', () => {
  const provider = buildDshProviderConfig(sampleModels(), 'https://chadgpt.ru/api/v1');
  const source = `- id: other\n  config:\n    x: !!js process.env.FOO ?? 'fallback'\n`;
  const output = mergeDshPatchText(source, provider, 'cordis.patch.yml');
  assert.match(output, /!!js process\.env\.FOO \?\? 'fallback'/);
  assert.match(output, /llm-pi-ai/);
});

test('refuses to merge an existing llm-pi-ai in a !!js file', () => {
  const provider = buildDshProviderConfig(sampleModels(), 'https://chadgpt.ru/api/v1');
  const source = `- id: llm-pi-ai\n  config:\n    providers: {}\n- id: other\n  config:\n    x: !!js process.env.FOO\n`;
  assert.throws(() => mergeDshPatchText(source, provider, 'cordis.patch.yml'), /!!js/);
});

test('adds the ref to a version 1 credentials document and keeps records', () => {
  const source = `version: 1\nrecords:\n  deepseek-account-platform/default:\n    kind: grant\n    payload:\n      token: abc\n`;
  const output = mergeCredentialsText(source, 'chad-new');
  const data = parseDocument(output).toJS();
  assert.equal(data.version, 1);
  assert.equal(data.refs.CHADAI_API_KEY, 'chad-new');
  assert.equal(data.records['deepseek-account-platform/default'].payload.token, 'abc');
});

test('reads the saved OpenCode token from V2 and V1 configs', () => {
  assert.equal(
    getOpenCodeChadaiApiKey({ providers: { chadai: { settings: { apiKey: 'v2-token' } } } }),
    'v2-token',
  );
  assert.equal(
    getOpenCodeChadaiApiKey({ provider: { chadai: { options: { apiKey: 'v1-token' } } } }),
    'v1-token',
  );
  assert.equal(getOpenCodeChadaiApiKey({ providers: {} }), '');
});

test('reads the DSH token from credentials refs, including apiKeyEnv', () => {
  const home = tempDir();
  const profileDir = path.join(home, 'profiles', 'desktop');
  fs.mkdirSync(profileDir, { recursive: true });
  const patchPath = path.join(profileDir, 'cordis.patch.yml');
  fs.writeFileSync(patchPath, [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      chadai:',
    '        apiKeyEnv: MY_CHAD_KEY',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(home, '.credentials.yaml'), [
    'version: 1',
    'refs:',
    '  CHADAI_API_KEY: default-token',
    '  MY_CHAD_KEY: custom-token',
    '',
  ].join('\n'));

  const profile = { name: 'desktop', dir: profileDir, patchPath };
  assert.equal(getDshApiKey(home, [profile]), 'default-token');

  fs.writeFileSync(path.join(home, '.credentials.yaml'), [
    'version: 1',
    'refs:',
    '  MY_CHAD_KEY: custom-token',
    '',
  ].join('\n'));
  assert.equal(getDshApiKey(home, [profile]), 'custom-token');
  assert.equal(getDshApiKey(path.join(home, 'missing'), []), '');
});

test('applies DSH config to a profile and writes credentials', () => {
  const home = tempDir();
  const profileDir = path.join(home, 'profiles', 'desktop');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, 'cordis.yml'), '[]\n');
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), '# user patch\n- id: other\n  config:\n    x: 1\n');
  fs.writeFileSync(path.join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  EXISTING: value\n');

  const result = applyDsh({
    home,
    profiles: [{ name: 'desktop', dir: profileDir, patchPath: path.join(profileDir, 'cordis.patch.yml') }],
    token: 'chad-new',
    models: sampleModels(),
    endpoint: 'https://chadgpt.ru/api/v1',
  });

  assert.equal(result.patches.length, 1);
  const patchText = fs.readFileSync(path.join(profileDir, 'cordis.patch.yml'), 'utf8');
  const patch = parseDocument(patchText).toJS();
  const entry = patch.find((item) => item.id === 'llm-pi-ai');
  assert.ok(entry);
  assert.equal(entry.config.providers.chadai.models.length, 2);
  const deepseek = entry.config.providers.chadai.models.find((model) => model.id === 'deepseek-v4.1-flash');
  assert.deepEqual(deepseek.compat, { thinkingFormat: 'deepseek' });
  assert.match(patchText, /# user patch/);

  const credentials = parseDocument(fs.readFileSync(path.join(home, '.credentials.yaml'), 'utf8')).toJS();
  assert.equal(credentials.refs.CHADAI_API_KEY, 'chad-new');
  assert.equal(credentials.refs.EXISTING, 'value');

  const existing = readExistingDshModelIds(home, [{ dir: profileDir, patchPath: path.join(profileDir, 'cordis.patch.yml') }]);
  assert.deepEqual([...existing.ids].sort(), ['deepseek-v4.1-flash', 'gpt-6.2-astra']);
});