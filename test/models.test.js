'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  displayModelName,
  inferModelMeta,
  groupModels,
  isChatModel,
  companyInfo,
  getEffortProfile,
  buildOpenCodeV2Model,
  buildDshModel,
} = require('../src/models');

test('formats model ids for the UI', () => {
  assert.equal(displayModelName('qwen3.8-max'), 'Qwen 3.8 Max');
  assert.equal(displayModelName('deepseek-v4.1-flash'), 'DeepSeek V4.1 Flash');
  assert.equal(displayModelName('claude-5.2-fable'), 'Claude 5.2 Fable');
  assert.equal(displayModelName('kimi-k3.1-pro'), 'Kimi K3.1 Pro');
  assert.equal(displayModelName('minimax-m4'), 'MiniMax M4');
  assert.equal(displayModelName('grok-4.1-fast-with-web-search'), 'Grok 4.1 Fast with Web Search');
});

test('infers the important capabilities', () => {
  assert.deepEqual(
    (({ context, output, vision, reasoning }) => ({ context, output, vision, reasoning }))(
      inferModelMeta({ id: 'deepseek-v4.1-flash', owned_by: 'deepseek' }),
    ),
    { context: 1000000, output: 384000, vision: true, reasoning: true },
  );
  assert.equal(inferModelMeta({ id: 'deepseek-v4-flash', owned_by: 'deepseek' }).reasoning, false);
  assert.equal(inferModelMeta({ id: 'deepseek-v4-flash', owned_by: 'deepseek' }).vision, false);
  assert.equal(inferModelMeta({ id: 'deepseek-v4-pro', owned_by: 'deepseek' }).vision, false);
  assert.equal(inferModelMeta({ id: 'claude-4.5-haiku', owned_by: 'claude' }).reasoning, false);
  assert.equal(inferModelMeta({ id: 'claude-5.2-fable', owned_by: 'claude' }).vision, true);
  assert.equal(inferModelMeta({ id: 'gemini-4-argon', owned_by: 'gemini' }).reasoning, true);
  assert.equal(inferModelMeta({ id: 'grok-4.7', owned_by: 'grok' }).reasoning, false);
  assert.equal(inferModelMeta({ id: 'grok-4.7-thinking', owned_by: 'grok' }).reasoning, true);
  assert.equal(inferModelMeta({ id: 'gpt-5.3-codex', owned_by: 'openai' }).context, 400000);
  assert.equal(inferModelMeta({ id: 'gpt-6.2-astra', owned_by: 'openai' }).context, 1000000);
});

test('filters non-chat models and groups by owner', () => {
  assert.equal(isChatModel({ id: 'text-embedding-3-small' }), false);
  assert.equal(isChatModel({ id: 'gpt-4o-mini-transcribe' }), false);
  assert.equal(isChatModel({ id: 'gpt-6.2-astra' }), true);

  const groups = groupModels([
    { id: 'gpt-4.1', owned_by: 'openai', is_old_model: true },
    { id: 'gpt-6.2-astra', owned_by: 'openai', is_old_model: false },
    { id: 'deepseek-v4.1-flash', owned_by: 'deepseek', is_old_model: false },
    { id: 'text-embedding-3-small', owned_by: 'openai' },
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].owner, 'openai');
  assert.equal(groups[0].name, 'OpenAI GPT');
  assert.equal(groups[0].models.length, 2);
  assert.equal(groups[0].models[0].id, 'gpt-6.2-astra');
  assert.equal(groups[0].models[1].id, 'gpt-4.1');
  assert.equal(groups[1].name, 'DeepSeek');
});

test('formats unknown owners and gives them a colour', () => {
  const info = companyInfo('some-new-vendor');
  assert.equal(info.name, 'Some New Vendor');
  assert.match(info.color, /^#[0-9A-F]{6}$/);
});

test('uses the configured company display names', () => {
  assert.equal(companyInfo('openai').name, 'OpenAI GPT');
  assert.equal(companyInfo('amazon').name, 'Amazon Ergo');
});

test('uses per-family effort profiles', () => {
  const allLevels = ['minimal', 'low', 'medium', 'high', 'xhigh'];
  assert.deepEqual(getEffortProfile('openai').levels, allLevels);
  assert.equal(getEffortProfile('openai').off, false);
  assert.deepEqual(getEffortProfile('claude').levels, ['low', 'medium']);
  assert.equal(getEffortProfile('claude').off, false);
  assert.deepEqual(getEffortProfile('qwen').levels, []);
  assert.equal(getEffortProfile('qwen').off, true);
  assert.equal(getEffortProfile('grok').off, false);
  assert.equal(getEffortProfile('gemini').off, true);

  const modelOf = (id, owner) => groupModels([{ id, owned_by: owner, is_old_model: false }])[0].models[0];

  const openai = modelOf('gpt-6.2-astra', 'openai');
  assert.deepEqual(buildOpenCodeV2Model(openai).capabilities.reasoning, {
    supported: true,
    effort: allLevels,
  });
  assert.deepEqual(buildDshModel(openai).reasoningEfforts, {
    minimal: 'minimal',
    low: 'low',
    medium: 'medium',
    high: 'high',
    xhigh: 'xhigh',
  });

  const claude = modelOf('claude-5.2-fable', 'claude');
  assert.deepEqual(buildOpenCodeV2Model(claude).capabilities.reasoning, {
    supported: true,
    effort: ['low', 'medium'],
  });
  assert.deepEqual(buildDshModel(claude).reasoningEfforts, {
    low: 'low',
    medium: 'medium',
  });

  const qwen = modelOf('qwen3.8-max', 'qwen');
  assert.deepEqual(buildOpenCodeV2Model(qwen).capabilities.reasoning, { supported: true, toggle: true });
  assert.deepEqual(buildDshModel(qwen).reasoningEfforts, { off: null });

  const gemini = modelOf('gemini-4-argon', 'gemini');
  assert.equal(buildOpenCodeV2Model(gemini).capabilities.reasoning.toggle, true);
  assert.equal(buildDshModel(gemini).reasoningEfforts.off, null);

  const grok = modelOf('grok-4.7-thinking', 'grok');
  assert.equal(buildOpenCodeV2Model(grok).capabilities.reasoning.toggle, undefined);
  assert.equal(buildDshModel(grok).reasoningEfforts.off, undefined);
});