'use strict';

const COMPANY_ORDER = [
  'openai',
  'claude',
  'gemini',
  'deepseek',
  'grok',
  'qwen',
  'glm',
  'moonshot',
  'minimax',
  'amazon',
];

const COMPANIES = {
  openai: { name: 'OpenAI GPT', color: '#19C37D' },
  claude: { name: 'Anthropic Claude', color: '#D97757' },
  gemini: { name: 'Google Gemini', color: '#4C8DFF' },
  deepseek: { name: 'DeepSeek', color: '#5B7CFA' },
  grok: { name: 'xAI Grok', color: '#9CA3AF' },
  qwen: { name: 'Alibaba Qwen', color: '#FF6A00' },
  glm: { name: 'Zhipu GLM', color: '#22A7F0' },
  moonshot: { name: 'Moonshot Kimi', color: '#FF7A59' },
  minimax: { name: 'MiniMax', color: '#FF4D8D' },
  amazon: { name: 'Amazon Ergo', color: '#FFB000' },
};

const UNKNOWN_COLORS = ['#A78BFA', '#34D399', '#F472B6', '#FBBF24', '#38BDF8', '#FB7185'];

const OWNER_ALIASES = {
  google: 'gemini',
  anthropic: 'claude',
  xai: 'grok',
  zhipu: 'glm',
  alibaba: 'qwen',
  meta: 'llama',
};

const NON_CHAT_RE =
  /(embedding|transcribe|whisper|text-to-speech|\btts\b|dall-e|imagen|stable-diffusion|\bflux\b|rerank|moderation|audio|speech)/i;

const WORD_NAMES = {
  gpt: 'GPT',
  glm: 'GLM',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  kimi: 'Kimi',
  qwen: 'Qwen',
  minimax: 'MiniMax',
  amazon: 'Amazon',
  grok: 'Grok',
  ergo: 'Ergo',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  flash: 'Flash',
  lite: 'Lite',
  pro: 'Pro',
  max: 'Max',
  mini: 'Mini',
  nano: 'Nano',
  preview: 'Preview',
  thinking: 'Thinking',
  codex: 'Codex',
  astra: 'Astra',
  sol: 'Sol',
  terra: 'Terra',
  luna: 'Luna',
  argon: 'Argon',
  carbon: 'Carbon',
  hydrogen: 'Hydrogen',
  neon: 'Neon',
  latest: 'Latest',
  web: 'Web',
  search: 'Search',
  vision: 'Vision',
  with: 'with',
  of: 'of',
  and: 'and',
};

/**
 * The API publishes ids, ownership, prices and an `is_old_model` flag, but no
 * capability metadata. These fallbacks are deliberately conservative and
 * family based; they can be corrected by editing the generated config.
 */
const VENDOR_FALLBACKS = {
  openai: { context: 400000, output: 128000, vision: true, reasoning: false },
  gemini: { context: 1000000, output: 65536, vision: true, reasoning: false },
  claude: { context: 1000000, output: 128000, vision: true, reasoning: true },
  deepseek: { context: 1000000, output: 384000, vision: false, reasoning: false },
  glm: { context: 1000000, output: 128000, vision: false, reasoning: true },
  moonshot: { context: 1000000, output: 128000, vision: false, reasoning: true },
  qwen: { context: 1000000, output: 64000, vision: false, reasoning: false },
  minimax: { context: 1000000, output: 128000, vision: false, reasoning: true },
  amazon: { context: 1000000, output: 128000, vision: true, reasoning: false },
  grok: { context: 500000, output: 128000, vision: true, reasoning: false },
};

const DEFAULT_FALLBACK = {
  context: 128000,
  output: 32000,
  vision: false,
  reasoning: false,
};

// Confirmed against the live chad AI gateway (image tokens in the usage block).
// Keep this table explicit: a family-wide guess would be wrong for the other
// DeepSeek V4 routes, which ignore images.
const MODEL_OVERRIDES = {
  'deepseek-v4.1-flash': { vision: true },
};

// Checked against the live gateway. Its accepted wire values are:
// minimal, low, medium, high, xhigh, none. `max` is rejected.
// The sets below are per family because the upstream models differ: for
// example Claude accepts only low/medium, Grok cannot be turned off, and
// Qwen rejects every level except `none`.
const EFFORT_PROFILES = {
  openai: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: false },
  claude: { levels: ['low', 'medium'], off: false },
  gemini: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: true },
  deepseek: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: true },
  glm: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: true },
  moonshot: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: true },
  qwen: { levels: [], off: true },
  minimax: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: true },
  grok: { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], off: false },
  amazon: { levels: [], off: false },
  default: { levels: ['low', 'medium', 'high'], off: false },
};

function getEffortProfile(owner) {
  return EFFORT_PROFILES[canonicalOwner(owner)] || EFFORT_PROFILES.default;
}

function hasAny(value, needles) {
  return needles.some((needle) => value.includes(needle));
}

function isChatModel(model) {
  const id = String(model && model.id ? model.id : '');
  if (!id) return false;
  if (NON_CHAT_RE.test(id)) return false;
  const type = String(model.type || model.object || '').toLowerCase();
  if (type === 'embedding' || type === 'audio' || type === 'image') return false;
  return true;
}

function inferModelMeta(model) {
  const id = String(model && model.id ? model.id : '').toLowerCase();
  const owner = String(model && model.owned_by ? model.owned_by : '').toLowerCase();
  const fallback = VENDOR_FALLBACKS[owner] || DEFAULT_FALLBACK;
  const meta = { ...fallback };

  switch (owner) {
    case 'openai': {
      if (id.includes('gpt-4.1')) {
        meta.context = 1047576;
        meta.output = 32768;
      } else if (id.startsWith('gpt-6')) {
        meta.context = 1000000;
        meta.output = 128000;
      } else if (id.startsWith('gpt-5')) {
        meta.context = 400000;
        meta.output = 128000;
      }
      if (id.includes('mini') || id.includes('nano')) {
        meta.output = Math.min(meta.output, 128000);
      }
      meta.vision = true;
      meta.reasoning = hasAny(id, [
        'thinking',
        'codex',
        'astra',
        'sol',
        'terra',
        'pro',
      ]);
      break;
    }
    case 'gemini': {
      meta.context = 1000000;
      meta.output = 65536;
      meta.vision = true;
      meta.reasoning =
        hasAny(id, ['pro', 'argon', 'carbon', 'hydrogen', 'neon', 'thinking']) &&
        !id.includes('lite');
      break;
    }
    case 'claude': {
      meta.context = id.includes('claude-4') ? 200000 : 1000000;
      meta.output = 128000;
      meta.vision = true;
      meta.reasoning = !id.includes('haiku');
      break;
    }
    case 'deepseek': {
      meta.context = 1000000;
      meta.output = 384000;
      meta.vision = false;
      meta.reasoning = hasAny(id, ['pro', 'v4.1', 'thinking', 'reasoner', '-r1']);
      break;
    }
    case 'glm': {
      meta.context = 1000000;
      meta.output = 128000;
      meta.vision = id.includes('vision') || /(?:^|[-_])v\d/.test(id);
      meta.reasoning = !id.includes('flash');
      break;
    }
    case 'moonshot': {
      meta.context = 1000000;
      meta.output = 128000;
      meta.vision = id.includes('vision');
      meta.reasoning = true;
      break;
    }
    case 'qwen': {
      meta.context = 1000000;
      meta.output = 64000;
      meta.vision = id.includes('vl') || id.includes('vision');
      meta.reasoning = hasAny(id, ['max', 'thinking', 'pro']);
      break;
    }
    case 'minimax': {
      meta.context = 1000000;
      meta.output = 128000;
      meta.vision = id.includes('vision');
      meta.reasoning = true;
      break;
    }
    case 'amazon': {
      meta.context = 1000000;
      meta.output = 128000;
      meta.vision = true;
      meta.reasoning = hasAny(id, ['thinking', 'reason']);
      break;
    }
    case 'grok': {
      const fast = id.includes('fast');
      meta.context = fast ? 2000000 : 500000;
      meta.output = fast ? 32000 : 128000;
      meta.vision = true;
      meta.reasoning = id.includes('thinking');
      break;
    }
    default:
      break;
  }

  const override = MODEL_OVERRIDES[id];
  if (override) Object.assign(meta, override);
  return meta;
}

function titleCaseToken(token) {
  if (!token) return token;
  if (Object.prototype.hasOwnProperty.call(WORD_NAMES, token)) return WORD_NAMES[token];
  return token.charAt(0).toUpperCase() + token.slice(1);
}

function displayModelName(id) {
  const value = String(id || '');
  const tokens = value
    .split(/[-_]+/)
    .filter(Boolean)
    .flatMap((token) => {
      // qwen3.8 -> qwen 3.8, but keep k3.1 and m4 intact.
      const match = token.match(/^([a-z]{2,})(\d.*)$/i);
      return match ? [match[1], match[2]] : [token];
    })
    .map(titleCaseToken);
  return tokens.join(' ').replace(/\s+/g, ' ').trim();
}

function canonicalOwner(owner) {
  const key = String(owner || 'unknown').toLowerCase();
  return OWNER_ALIASES[key] || key;
}

function formatOwnerName(owner) {
  const value = String(owner || 'unknown');
  const known = COMPANIES[canonicalOwner(value)];
  if (known) return known.name;
  return value
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function colorForOwner(owner) {
  const key = canonicalOwner(owner);
  if (COMPANIES[key]) return COMPANIES[key].color;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return UNKNOWN_COLORS[hash % UNKNOWN_COLORS.length];
}

function companyInfo(owner) {
  return {
    name: formatOwnerName(owner),
    color: colorForOwner(owner),
  };
}

function groupModels(models) {
  const groups = new Map();
  const source = Array.isArray(models) ? models : [];

  source.forEach((model, index) => {
    if (!isChatModel(model)) return;
    const owner = String(model.owned_by || 'unknown');
    const key = owner.toLowerCase();
    if (!groups.has(key)) {
      const canonical = canonicalOwner(owner);
      groups.set(key, {
        owner,
        key,
        ...companyInfo(owner),
        order: COMPANY_ORDER.includes(canonical) ? COMPANY_ORDER.indexOf(canonical) : 999,
        models: [],
      });
    }
    groups.get(key).models.push({
      id: String(model.id),
      raw: model,
      name: displayModelName(model.id),
      isOld: model.is_old_model === true,
      meta: inferModelMeta(model),
      effort: getEffortProfile(owner),
      index,
    });
  });

  const result = [...groups.values()];
  result.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  for (const group of result) {
    group.models.sort((a, b) => {
      if (a.isOld !== b.isOld) return a.isOld ? 1 : -1;
      return a.index - b.index;
    });
    group.selected = group.models.filter((model) => !model.isOld).length;
  }
  return result;
}

function toModelMap(groups, selectedIds) {
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const map = new Map();
  for (const group of groups) {
    for (const model of group.models) {
      if (selected.has(model.id)) {
        map.set(model.id, { ...model, owner: group.owner });
      }
    }
  }
  return map;
}

function modelOwner(model) {
  return String(model.owner || (model.raw && model.raw.owned_by) || '').toLowerCase();
}

function parseCostNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function buildCost(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = parseCostNumber(raw.input_cost_per_million_tokens);
  const output = parseCostNumber(raw.output_cost_per_million_tokens);
  const cacheRead = parseCostNumber(raw.cached_cost_per_million_tokens);
  if (input === null && output === null && cacheRead === null) return null;
  const cost = {};
  if (input !== null) cost.input = input;
  if (output !== null) cost.output = output;
  if (cacheRead !== null) cost.cache_read = cacheRead;
  return cost;
}

function formatCost(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '?';
  if (Number.isInteger(number)) return String(number);
  return number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function buildOpenCodeV2Model(model, existing) {
  const old = existing && typeof existing === 'object' ? existing : {};
  const generated = {
    name: model.name,
    type: 'chat',
    capabilities: {
      tools: true,
      input: model.meta.vision ? ['text', 'image'] : ['text'],
    },
    limit: {
      context: model.meta.context,
      output: model.meta.output,
    },
  };
  if (model.meta.reasoning) {
    const profile = model.effort || getEffortProfile(modelOwner(model));
    const reasoning = { supported: true };
    if (profile.levels.length > 0) reasoning.effort = [...profile.levels];
    if (profile.off) reasoning.toggle = true;
    generated.capabilities.reasoning = reasoning;
  }
  if (model.meta.reasoning && modelOwner(model) === 'deepseek') {
    generated.compatibility = { reasoningField: 'reasoning_content' };
  }
  const cost = buildCost(model.raw);
  if (cost) generated.cost = cost;
  const merged = {
    ...old,
    ...generated,
    limit: { ...(old.limit || {}), ...generated.limit },
    capabilities: { ...(old.capabilities || {}), ...generated.capabilities },
    ...(generated.compatibility || old.compatibility
      ? { compatibility: { ...(old.compatibility || {}), ...(generated.compatibility || {}) } }
      : {}),
  };
  // Keep user-provided pricing or other advanced fields, but drop stale
  // capability objects that contradict the generated values.
  if (!model.meta.reasoning && merged.capabilities) {
    delete merged.capabilities.reasoning;
  }
  return merged;
}

function buildOpenCodeV1Model(model, existing) {
  const old = existing && typeof existing === 'object' ? existing : {};
  const generated = {
    name: model.name,
    limit: {
      context: model.meta.context,
      output: model.meta.output,
    },
    tool_call: true,
    attachment: Boolean(model.meta.vision),
    modalities: {
      input: model.meta.vision ? ['text', 'image'] : ['text'],
      output: ['text'],
    },
  };
  if (model.meta.reasoning) generated.reasoning = true;
  const cost = buildCost(model.raw);
  if (cost) generated.cost = cost;
  const merged = {
    ...old,
    ...generated,
    limit: { ...(old.limit || {}), ...generated.limit },
  };
  if (!model.meta.reasoning) delete merged.reasoning;
  return merged;
}

function buildDshModel(model) {
  const result = {
    id: model.id,
    name: model.name,
    contextWindow: model.meta.context,
    maxTokens: model.meta.output,
    input: model.meta.vision ? ['text', 'image'] : ['text'],
  };
  if (model.meta.reasoning) {
    const profile = model.effort || getEffortProfile(modelOwner(model));
    const efforts = {};
    if (profile.off) efforts.off = null;
    for (const level of profile.levels) efforts[level] = level;
    if (Object.keys(efforts).length > 0) result.reasoningEfforts = efforts;
    if (modelOwner(model) === 'deepseek') {
      result.compat = { thinkingFormat: 'deepseek' };
    }
  }
  return result;
}

function modelTags(model) {
  const tags = [];
  if (model.meta.reasoning) tags.push('R');
  if (model.meta.vision) tags.push('V');
  if (model.isOld) tags.push('old');
  return tags;
}

function compactNumber(value) {
  const n = Number(value) || 0;
  if (n >= 1000000) {
    const v = n / 1000000;
    return `${Number.isInteger(v) ? v : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}M`;
  }
  if (n >= 1000) {
    const v = n / 1000;
    return `${Number.isInteger(v) ? v : v.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

module.exports = {
  COMPANY_ORDER,
  COMPANIES,
  NON_CHAT_RE,
  VENDOR_FALLBACKS,
  DEFAULT_FALLBACK,
  EFFORT_PROFILES,
  getEffortProfile,
  isChatModel,
  inferModelMeta,
  displayModelName,
  canonicalOwner,
  formatOwnerName,
  colorForOwner,
  companyInfo,
  groupModels,
  toModelMap,
  buildOpenCodeV2Model,
  buildOpenCodeV1Model,
  buildDshModel,
  buildCost,
  formatCost,
  modelTags,
  compactNumber,
};