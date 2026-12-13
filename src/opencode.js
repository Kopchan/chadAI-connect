'use strict';

const {
  readFileIfExists,
  parseJsonLenient,
  stripBom,
  writeFileWithBackup,
  displayPath,
} = require('./util');
const {
  buildOpenCodeV2Model,
  buildOpenCodeV1Model,
} = require('./models');

const OPENCODE_SCHEMA = 'https://opencode.ai/config.json';
const OPENAI_COMPATIBLE_PACKAGE = '@ai-sdk/openai-compatible';
const INLINE_KEYS = new Set(['cost', 'limit', 'input', 'reasoning', 'effort', 'compatibility', 'modalities']);

function inlineJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[${value.map((item) => inlineJson(item)).join(', ')}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return `{ ${entries.map(([key, item]) => `${JSON.stringify(key)}: ${inlineJson(item)}`).join(', ')} }`;
}

function formatJsonValue(value, indent, key) {
  const single = inlineJson(value);
  if (INLINE_KEYS.has(key) && single.length <= 200) return single;
  if (value === null || typeof value !== 'object') return single;

  const pad = '  '.repeat(indent);
  const nextPad = '  '.repeat(indent + 1);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => nextPad + formatJsonValue(item, indent + 1, '')).join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return `{\n${entries
    .map(([childKey, item]) => `${nextPad}${JSON.stringify(childKey)}: ${formatJsonValue(item, indent + 1, childKey)}`)
    .join(',\n')}\n${pad}}`;
}

function stringifyOpenCodeConfig(config) {
  return `${formatJsonValue(config, 0, '')}\n`;
}

function loadOpenCodeConfig(configPath) {
  const text = readFileIfExists(configPath);
  if (text === null) {
    return {
      config: { $schema: OPENCODE_SCHEMA },
      exists: false,
      jsonc: false,
      raw: null,
    };
  }

  let config;
  let jsonc = false;
  try {
    config = JSON.parse(stripBom(text));
  } catch {
    jsonc = true;
    try {
      config = parseJsonLenient(text);
    } catch (error) {
      throw new Error(
        `Не удалось разобрать ${displayPath(configPath)}: ${error.message}`,
      );
    }
  }

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${displayPath(configPath)} должен содержать JSON-объект.`);
  }

  return { config, exists: true, jsonc, raw: text };
}

function openCodeKind(config) {
  if (config && config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)) {
    return 'v2';
  }
  if (config && config.provider && typeof config.provider === 'object' && !Array.isArray(config.provider)) {
    return 'v1';
  }
  return 'v2';
}

function providerContainer(config, kind) {
  return kind === 'v1' ? config.provider : config.providers;
}

function getOpenCodeProvider(config, kind = openCodeKind(config)) {
  const container = providerContainer(config, kind);
  if (!container || typeof container !== 'object') return null;
  const provider = container.chadai;
  return provider && typeof provider === 'object' ? provider : null;
}

function getOpenCodeChadaiModelIds(config) {
  const provider = getOpenCodeProvider(config);
  if (!provider || !provider.models || typeof provider.models !== 'object') return new Set();
  return new Set(Object.keys(provider.models));
}

function hasOpenCodeChadai(config) {
  return Boolean(getOpenCodeProvider(config));
}

function getOpenCodeChadaiApiKey(config) {
  const kind = openCodeKind(config);
  const provider = getOpenCodeProvider(config, kind);
  if (!provider) return '';
  const settingsKey = provider.settings && provider.settings.apiKey;
  const optionsKey = provider.options && provider.options.apiKey;
  const value = kind === 'v1' ? optionsKey || settingsKey : settingsKey || optionsKey;
  return typeof value === 'string' ? value.trim() : '';
}

function mergeOpenCodeConfig(config, options) {
  const {
    token,
    models,
    endpoint,
    providerName = 'chad AI',
  } = options;
  const next = JSON.parse(JSON.stringify(config));
  const kind = openCodeKind(next);
  const containerKey = kind === 'v1' ? 'provider' : 'providers';
  if (!next[containerKey] || typeof next[containerKey] !== 'object' || Array.isArray(next[containerKey])) {
    next[containerKey] = {};
  }
  const previous = next[containerKey].chadai && typeof next[containerKey].chadai === 'object'
    ? next[containerKey].chadai
    : {};

  const provider = kind === 'v1'
    ? {
        ...previous,
        npm: previous.npm || OPENAI_COMPATIBLE_PACKAGE,
        name: providerName,
        options: {
          ...(previous.options || {}),
          baseURL: endpoint,
          apiKey: token,
        },
        models: {},
      }
    : {
        ...previous,
        name: providerName,
        package: previous.package || OPENAI_COMPATIBLE_PACKAGE,
        settings: {
          ...(previous.settings || {}),
          baseURL: endpoint,
          apiKey: token,
        },
        models: {},
      };

  for (const model of models) {
    const oldModel = previous.models && previous.models[model.id];
    provider.models[model.id] = kind === 'v1'
      ? buildOpenCodeV1Model(model, oldModel)
      : buildOpenCodeV2Model(model, oldModel);
  }

  next[containerKey].chadai = provider;
  return { config: next, kind, provider };
}

function writeOpenCodeConfig(configPath, config, { backup = true, kind = 'install' } = {}) {
  const text = stringifyOpenCodeConfig(config);
  const existing = readFileIfExists(configPath);
  if (existing === text) {
    return { path: configPath, backupPath: null, unchanged: true };
  }
  const result = writeFileWithBackup(configPath, text, { backup, kind });
  return { path: configPath, backupPath: result.backupPath, unchanged: false };
}

function removeOpenCodeChadai(config) {
  const kind = openCodeKind(config);
  const container = providerContainer(config, kind);
  if (!container || typeof container !== 'object' || !container.chadai) {
    return { changed: false, kind };
  }
  delete container.chadai;
  return { changed: true, kind };
}

function hasOpenCodeSetupPlugin(config) {
  const lists = [config.plugin, config.plugins];
  return lists.some((list) => Array.isArray(list) && list.some((entry) => (
    entry === 'opencode-chadai' ||
    (Array.isArray(entry) && entry[0] === 'opencode-chadai') ||
    (entry && typeof entry === 'object' && entry.package === 'opencode-chadai')
  )));
}

function removeOpenCodeSetupPlugin(config) {
  let changed = false;
  for (const key of ['plugin', 'plugins']) {
    const list = config[key];
    if (!Array.isArray(list)) continue;
    const next = list.filter((entry) => !(
      entry === 'opencode-chadai' ||
      (Array.isArray(entry) && entry[0] === 'opencode-chadai') ||
      (entry && typeof entry === 'object' && entry.package === 'opencode-chadai')
    ));
    if (next.length !== list.length) {
      config[key] = next;
      changed = true;
    }
  }
  return changed;
}

module.exports = {
  OPENCODE_SCHEMA,
  OPENAI_COMPATIBLE_PACKAGE,
  loadOpenCodeConfig,
  openCodeKind,
  getOpenCodeProvider,
  getOpenCodeChadaiModelIds,
  hasOpenCodeChadai,
  getOpenCodeChadaiApiKey,
  hasOpenCodeSetupPlugin,
  removeOpenCodeSetupPlugin,
  removeOpenCodeChadai,
  mergeOpenCodeConfig,
  stringifyOpenCodeConfig,
  writeOpenCodeConfig,
};