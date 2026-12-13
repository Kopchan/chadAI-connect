'use strict';

const path = require('node:path');
const {
  parseDocument,
  stringify,
  isSeq,
  isMap,
} = require('yaml');
const {
  readFileIfExists,
  writeFileWithBackup,
  displayPath,
} = require('./util');
const { buildDshModel } = require('./models');

const CUSTOM_TAGS = [
  {
    // DeepSeek Harness allows `!!js` expressions in profile patches. Keep the
    // source value as a string while parsing; files that contain them are
    // never re-serialized (see mergeDshPatchText).
    tag: 'tag:yaml.org,2002:js',
    resolve: (value) => value,
  },
];

const PROVIDER_ID = 'chadai';
const CREDENTIAL_REF = 'CHADAI_API_KEY';
const ENTRY_ID = 'llm-pi-ai';
const ENTRY_NAME = '@deepseek-ai/dsh-llm-pi-ai';
const FLOW_KEYS = new Set(['input', 'reasoningEfforts', 'compat', 'cost', 'limit', 'headers']);

function parseYamlDocument(text, filePath) {
  const doc = parseDocument(String(text || ''), {
    customTags: CUSTOM_TAGS,
    prettyErrors: true,
    uniqueKeys: true,
  });
  if (doc.errors && doc.errors.length) {
    const message = doc.errors.map((error) => error.message).join('; ');
    throw new Error(`Не удалось разобрать YAML ${displayPath(filePath)}: ${message}`);
  }
  return doc;
}

function hasJsTag(text) {
  return /(^|[\s[{,])!!js(?=\s|$)/m.test(String(text || ''));
}

function documentHasJsTag(doc) {
  const seen = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return false;
    if (node.tag === 'tag:yaml.org,2002:js') return true;
    if (seen.has(node)) return false;
    seen.add(node);
    if (isSeq(node)) return node.items.some(visit);
    if (isMap(node)) {
      return node.items.some((pair) => visit(pair.key) || visit(pair.value));
    }
    return false;
  };
  return visit(doc.contents);
}

function ensureSequence(doc, filePath) {
  if (doc.contents == null) {
    doc.contents = doc.createNode([]);
  }
  if (!isSeq(doc.contents)) {
    throw new Error(
      `${displayPath(filePath)} должен содержать YAML-массив верхнего уровня.`,
    );
  }
  return doc.contents;
}

function findEntry(doc) {
  if (!isSeq(doc.contents)) return null;
  for (const item of doc.contents.items) {
    if (!isMap(item)) continue;
    const id = item.get('id');
    if (id === ENTRY_ID) return item;
  }
  return null;
}

function ensureChildMap(parent, key, doc, filePath) {
  let child = parent.get(key, true);
  if (child == null) {
    parent.set(key, doc.createNode({}));
    child = parent.get(key, true);
  }
  if (!isMap(child)) {
    throw new Error(
      `Поле "${key}" в ${displayPath(filePath)} должно быть YAML-объектом.`,
    );
  }
  return child;
}

function buildDshProviderConfig(models, endpoint) {
  return {
    apiKeyEnv: CREDENTIAL_REF,
    displayName: 'chad AI',
    api: 'openai-completions',
    baseURL: endpoint,
    compat: {
      supportsDeveloperRole: false,
      maxTokensField: 'max_tokens',
    },
    models: models.map(buildDshModel),
  };
}

function buildDshEntry(providerConfig) {
  return {
    id: ENTRY_ID,
    name: ENTRY_NAME,
    config: {
      providers: {
        [PROVIDER_ID]: providerConfig,
      },
    },
  };
}

function flowify(node, key) {
  if (!node || typeof node !== 'object') return;
  if (FLOW_KEYS.has(key) && (isSeq(node) || isMap(node))) {
    node.flow = true;
  }
  if (isMap(node)) {
    for (const pair of node.items) {
      const childKey = pair.key && pair.key.value;
      flowify(pair.value, childKey);
    }
  } else if (isSeq(node)) {
    for (const item of node.items) flowify(item, null);
  }
}

function renderFreshEntry(entry) {
  const doc = parseDocument(stringify([entry], { lineWidth: 0, flowCollectionPadding: false }));
  flowify(doc.contents, null);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/**
 * Merge the chad AI route into a profile patch file.
 *
 * When the file already contains `llm-pi-ai`, the YAML AST is edited in place
 * so comments and every other provider survive. When it does not, a new entry
 * is appended. Files containing `!!js` expressions are only ever appended to,
 * because re-serializing a custom tag would lose its expression syntax.
 */
function mergeDshPatchText(text, providerConfig, filePath = 'cordis.patch.yml') {
  const source = String(text || '');
  const entry = buildDshEntry(providerConfig);

  if (!source.trim()) {
    return renderFreshEntry(entry);
  }

  const doc = parseYamlDocument(source, filePath);
  ensureSequence(doc, filePath);
  const existing = findEntry(doc);
  const containsJs = documentHasJsTag(doc);

  if (!existing) {
    if (containsJs) {
      const addition = renderFreshEntry(entry);
      return `${source.replace(/\s*$/, '')}\n${addition}`;
    }
    const node = doc.createNode(entry);
    doc.contents.add(node);
    flowify(node, null);
    return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  }

  if (containsJs) {
    throw new Error(
      `${displayPath(filePath)} уже содержит llm-pi-ai и выражения !!js. ` +
      'Чтобы не повредить выражения, добавьте провайдера chadai вручную: ' +
      'секция llm-pi-ai → config.providers.chadai. ' +
      'Либо уберите !!js из этого файла и запустите утилиту снова.',
    );
  }

  if (!isMap(existing)) {
    throw new Error(`Запись llm-pi-ai в ${displayPath(filePath)} должна быть объектом.`);
  }
  const config = ensureChildMap(existing, 'config', doc, filePath);
  const providers = ensureChildMap(config, 'providers', doc, filePath);
  providers.set(PROVIDER_ID, doc.createNode(providerConfig));
  flowify(providers.get(PROVIDER_ID, true), PROVIDER_ID);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

function inspectDshPatch(text, filePath) {
  if (text == null || !String(text).trim()) {
    return { hasEntry: false, hasJs: false, parseError: null };
  }
  try {
    const doc = parseYamlDocument(text, filePath);
    return {
      hasEntry: Boolean(findEntry(doc)),
      hasJs: documentHasJsTag(doc),
      parseError: null,
    };
  } catch (error) {
    return { hasEntry: false, hasJs: hasJsTag(text), parseError: error };
  }
}

function readDshModelIds(text, filePath) {
  if (text == null || !String(text).trim()) return new Set();
  try {
    const doc = parseYamlDocument(text, filePath);
    const data = doc.toJS();
    if (!Array.isArray(data)) return new Set();
    const entry = data.find((item) => item && item.id === ENTRY_ID);
    const provider = entry && entry.config && entry.config.providers
      ? entry.config.providers[PROVIDER_ID]
      : null;
    if (!provider || !provider.models) return new Set();
    if (Array.isArray(provider.models)) {
      return new Set(provider.models.map((model) => String(model && model.id ? model.id : '')).filter(Boolean));
    }
    if (typeof provider.models === 'object') {
      return new Set(Object.keys(provider.models));
    }
    return new Set();
  } catch {
    return new Set();
  }
}

function readExistingDshModelIds(home, profiles = []) {
  const ids = new Set();
  const files = [];
  const homePatch = path.join(home, 'cordis.patch.yml');
  const homeText = readFileIfExists(homePatch);
  if (homeText != null) {
    files.push(homePatch);
    for (const id of readDshModelIds(homeText, homePatch)) ids.add(id);
  }
  for (const profile of profiles) {
    const patchPath = profile.patchPath || path.join(profile.dir, 'cordis.patch.yml');
    const text = readFileIfExists(patchPath);
    if (text == null) continue;
    files.push(patchPath);
    for (const id of readDshModelIds(text, patchPath)) ids.add(id);
  }
  return { ids, files };
}

function getDshApiKey(home, profiles = []) {
  const credentialsPath = path.join(home, '.credentials.yaml');
  const text = readFileIfExists(credentialsPath);
  if (text == null) return '';

  let document;
  try {
    document = parseYamlDocument(text, credentialsPath).toJS() || {};
  } catch {
    return '';
  }

  const refs = document.refs && typeof document.refs === 'object'
    ? document.refs
    : (document.version === undefined ? document : {});

  const candidates = [CREDENTIAL_REF];
  const normalizedProfiles = normalizeProfiles(profiles);
  const patchFiles = [
    path.join(home, 'cordis.patch.yml'),
    ...normalizedProfiles.map((profile) => profile.patchPath),
  ];

  for (const file of patchFiles) {
    const patchText = readFileIfExists(file);
    if (patchText == null) continue;
    try {
      const data = parseYamlDocument(patchText, file).toJS();
      if (!Array.isArray(data)) continue;
      for (const entry of data) {
        if (!entry || entry.id !== ENTRY_ID) continue;
        const provider = entry.config && entry.config.providers
          ? entry.config.providers[PROVIDER_ID]
          : null;
        const env = provider && provider.apiKeyEnv;
        if (typeof env === 'string' && env) candidates.push(env);
      }
    } catch {
      // A broken patch is reported by the main preflight, not here.
    }
  }

  for (const ref of [...new Set(candidates)]) {
    const value = refs[ref];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function mergeCredentialsText(text, token) {
  if (text == null || !String(text).trim()) {
    return `${stringify({
      version: 1,
      refs: { [CREDENTIAL_REF]: token },
    }, { lineWidth: 0, flowCollectionPadding: false })}`;
  }

  const doc = parseYamlDocument(text, '.credentials.yaml');
  if (!isMap(doc.contents)) {
    throw new Error('Файл .credentials.yaml должен содержать YAML-объект.');
  }

  const data = doc.toJS() || {};
  if (data.version === undefined) {
    const entries = Object.entries(data);
    const flat = entries.length > 0 && entries.every(([, value]) => typeof value === 'string');
    if (!flat) {
      throw new Error(
        'Файл .credentials.yaml использует старый формат без version: 1. ' +
        'Запустите DeepSeek Harness один раз, чтобы он мигрировал файл, затем повторите.',
      );
    }
    return `${stringify({
      version: 1,
      refs: { ...data, [CREDENTIAL_REF]: token },
    }, { lineWidth: 0, flowCollectionPadding: false })}`;
  }
  if (data.version !== 1) {
    throw new Error(
      `Файл .credentials.yaml объявляет version ${JSON.stringify(data.version)}; эта утилита поддерживает version 1.`,
    );
  }

  if (doc.get('refs') == null) {
    doc.set('refs', doc.createNode({}));
  }
  const refs = doc.get('refs');
  if (!isMap(refs)) {
    throw new Error('Поле refs в .credentials.yaml должно быть YAML-объектом.');
  }
  refs.set(CREDENTIAL_REF, token);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

function normalizeProfiles(profiles) {
  return (profiles || []).map((profile) => {
    if (typeof profile === 'string') {
      return {
        name: path.basename(profile),
        dir: profile,
        patchPath: path.join(profile, 'cordis.patch.yml'),
      };
    }
    return {
      ...profile,
      patchPath: profile.patchPath || path.join(profile.dir, 'cordis.patch.yml'),
    };
  });
}

function applyDsh(options) {
  const {
    home,
    profiles = [],
    token,
    models,
    endpoint,
    dryRun = false,
    backup = true,
  } = options;

  if (!home) throw new Error('Не задан DSH_HOME.');
  const normalizedProfiles = normalizeProfiles(profiles);
  const homePatchPath = path.join(home, 'cordis.patch.yml');
  const credentialsPath = path.join(home, '.credentials.yaml');
  const providerConfig = buildDshProviderConfig(models, endpoint);

  const homeText = readFileIfExists(homePatchPath);
  const homeInfo = inspectDshPatch(homeText, homePatchPath);
  if (homeInfo.parseError) throw homeInfo.parseError;

  const targetPaths = [];
  const addTarget = (file) => {
    if (!targetPaths.includes(file)) targetPaths.push(file);
  };

  if (normalizedProfiles.length === 0) {
    addTarget(homePatchPath);
  } else {
    if (homeInfo.hasEntry) addTarget(homePatchPath);
    for (const profile of normalizedProfiles) {
      const text = readFileIfExists(profile.patchPath);
      const info = inspectDshPatch(text, profile.patchPath);
      if (info.parseError) throw info.parseError;
      if (homeInfo.hasEntry) {
        // The home-level override wins at boot. Only mirror the change into a
        // profile that already owns its own llm-pi-ai entry, so removing the
        // home override later does not lose the provider.
        if (info.hasEntry) addTarget(profile.patchPath);
      } else {
        addTarget(profile.patchPath);
      }
    }
    if (targetPaths.length === 0) addTarget(homePatchPath);
  }

  const patches = [];
  for (const file of targetPaths) {
    const text = readFileIfExists(file);
    const merged = mergeDshPatchText(text, providerConfig, file);
    if (merged === text) continue;
    patches.push({ path: file, text: merged });
  }

  const credentialsText = readFileIfExists(credentialsPath);
  const mergedCredentials = mergeCredentialsText(credentialsText, token);
  const credentialsChanged = mergedCredentials !== credentialsText;

  if (dryRun) {
    return {
      dryRun: true,
      credentialsPath,
      credentialsChanged,
      provider: {
        id: PROVIDER_ID,
        displayName: providerConfig.displayName,
        baseURL: providerConfig.baseURL,
        models: models.length,
      },
      patches: patches.map((patch) => ({ path: patch.path, action: 'update' })),
    };
  }

  const writtenPatches = patches.map((patch) => {
    const result = writeFileWithBackup(patch.path, patch.text, { backup });
    return { path: patch.path, backupPath: result.backupPath, action: 'update' };
  });
  let credentialsBackupPath = null;
  if (credentialsChanged) {
    const credentialResult = writeFileWithBackup(credentialsPath, mergedCredentials, { backup });
    credentialsBackupPath = credentialResult.backupPath;
  }

  return {
    dryRun: false,
    credentialsPath,
    credentialsBackupPath,
    patches: writtenPatches,
  };
}

function removeDshProvider(home, profiles = [], { dryRun = false, backup = true } = {}) {
  if (!home) throw new Error('Не задан DSH_HOME.');
  const normalizedProfiles = normalizeProfiles(profiles);
  const files = [
    path.join(home, 'cordis.patch.yml'),
    ...normalizedProfiles.map((profile) => profile.patchPath),
  ];
  const patches = [];

  for (const file of [...new Set(files)]) {
    const text = readFileIfExists(file);
    if (text == null) continue;
    const doc = parseYamlDocument(text, file);
    if (!isSeq(doc.contents)) continue;
    let changed = false;
    for (const item of doc.contents.items) {
      if (!isMap(item) || String(item.get('id')) !== ENTRY_ID) continue;
      const config = item.get('config');
      const providers = isMap(config) ? config.get('providers') : undefined;
      if (isMap(providers) && providers.has(PROVIDER_ID)) {
        providers.delete(PROVIDER_ID);
        changed = true;
      }
    }
    if (!changed) continue;
    const next = `${doc.toString({ lineWidth: 0 }).trimEnd()}\n`;
    if (!dryRun) writeFileWithBackup(file, next, { backup, kind: 'uninstall' });
    patches.push({ path: file, action: 'remove' });
  }

  return { dryRun, patches };
}

function hasDshSetupPlugin(home, profiles = []) {
  const normalizedProfiles = normalizeProfiles(profiles);
  for (const profile of normalizedProfiles) {
    const packagePath = path.join(profile.dir, 'package.json');
    const text = readFileIfExists(packagePath);
    if (text != null) {
      try {
        const pkg = JSON.parse(text);
        const deps = pkg && pkg.dependencies ? pkg.dependencies : {};
        const bundles = pkg && pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles)
          ? pkg.dsh.profile.bundles
          : [];
        if (deps['dsh-chadai'] || bundles.includes('dsh-chadai')) return true;
      } catch {
        // ignore broken profile manifests here
      }
    }
    const patchText = readFileIfExists(profile.patchPath);
    if (patchText && /(^|\n)\s*-\s*id:\s*chadai\b/.test(patchText)) return true;
  }
  const homePatch = path.join(home, 'cordis.patch.yml');
  const homeText = readFileIfExists(homePatch);
  return Boolean(homeText && /(^|\n)\s*-\s*id:\s*chadai\b/.test(homeText));
}

function removeDshSetupPlugin(home, profiles = [], { backup = true } = {}) {
  const normalizedProfiles = normalizeProfiles(profiles);
  const messages = [];

  for (const profile of normalizedProfiles) {
    const packagePath = path.join(profile.dir, 'package.json');
    const text = readFileIfExists(packagePath);
    if (text != null) {
      try {
        const pkg = JSON.parse(text);
        let changed = false;
        if (pkg.dependencies && pkg.dependencies['dsh-chadai']) {
          delete pkg.dependencies['dsh-chadai'];
          changed = true;
        }
        if (pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles)) {
          const next = pkg.dsh.profile.bundles.filter((bundle) => bundle !== 'dsh-chadai');
          if (next.length !== pkg.dsh.profile.bundles.length) {
            pkg.dsh.profile.bundles = next;
            changed = true;
          }
        }
        if (changed) {
          writeFileWithBackup(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, { backup });
          messages.push(`Плагин удалён из ${packagePath}`);
        }
      } catch {
        // ignore broken manifest
      }
    }
  }

  const patchFiles = [
    path.join(home, 'cordis.patch.yml'),
    ...normalizedProfiles.map((profile) => profile.patchPath),
  ];
  for (const file of [...new Set(patchFiles)]) {
    const text = readFileIfExists(file);
    if (text == null) continue;
    try {
      const doc = parseYamlDocument(text, file);
      if (!isSeq(doc.contents)) continue;
      let changed = false;
      for (let index = doc.contents.items.length - 1; index >= 0; index -= 1) {
        const item = doc.contents.items[index];
        if (isMap(item) && String(item.get('id')) === 'chadai') {
          doc.contents.items.splice(index, 1);
          changed = true;
        }
      }
      if (!changed) continue;
      writeFileWithBackup(file, `${doc.toString({ lineWidth: 0 }).trimEnd()}\n`, { backup });
      messages.push(`Удалён блок chadai из ${file}`);
    } catch {
      // ignore broken patch
    }
  }

  return messages;
}

module.exports = {
  CREDENTIAL_REF,
  ENTRY_ID,
  ENTRY_NAME,
  PROVIDER_ID,
  parseYamlDocument,
  hasJsTag,
  findEntry,
  buildDshProviderConfig,
  buildDshEntry,
  mergeDshPatchText,
  inspectDshPatch,
  readDshModelIds,
  readExistingDshModelIds,
  getDshApiKey,
  mergeCredentialsText,
  removeDshProvider,
  hasDshSetupPlugin,
  removeDshSetupPlugin,
  applyDsh,
};