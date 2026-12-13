'use strict';

const DEFAULT_ENDPOINT = 'https://chadgpt.ru/api/v1';
const DEFAULT_TIMEOUT_MS = 60000;

class chadAIError extends Error {
  constructor(message, { code = 'CHADAI_ERROR', status = 0, body = '' } = {}) {
    super(message);
    this.name = 'chadAIError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

function normalizeEndpoint(endpoint) {
  let value = String(endpoint || DEFAULT_ENDPOINT).trim().replace(/\/+$/, '');
  if (/\/models$/i.test(value)) value = value.replace(/\/models$/i, '');
  return value;
}

async function fetchModels(token, options = {}) {
  const {
    endpoint = DEFAULT_ENDPOINT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  if (typeof fetch !== 'function') {
    throw new chadAIError(
      'Node.js 18+ требуется для встроенного fetch. Обновите Node.js.',
      { code: 'NODE_TOO_OLD' },
    );
  }
  if (!token || !String(token).trim()) {
    throw new chadAIError('Не задан API ключ chad AI.', { code: 'MISSING_TOKEN' });
  }

  const base = normalizeEndpoint(endpoint);
  const url = `${base}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'chadai-connect/0.1.0',
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new chadAIError(
        `Превышено время ожидания ответа ${url} (${Math.round(timeoutMs / 1000)} с).`,
        { code: 'TIMEOUT' },
      );
    }
    throw new chadAIError(
      `Не удалось подключиться к ${url}: ${error && error.message ? error.message : String(error)}`,
      { code: 'NETWORK' },
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  if (!response.ok) {
    const snippet = text.trim().slice(0, 400);
    if (response.status === 401 || response.status === 403) {
      throw new chadAIError(
        `chad AI отклонил API ключ (HTTP ${response.status}). Проверьте API ключ и повторите запуск.`,
        { code: 'UNAUTHORIZED', status: response.status, body: snippet },
      );
    }
    throw new chadAIError(
      `chad AI вернул HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`,
      { code: 'HTTP_ERROR', status: response.status, body: snippet },
    );
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new chadAIError(
      `Ответ ${url} не является JSON: ${text.slice(0, 200)}`,
      { code: 'BAD_JSON', status: response.status, body: text.slice(0, 1000) },
    );
  }

  const data = Array.isArray(payload)
    ? payload
    : Array.isArray(payload && payload.data)
      ? payload.data
      : Array.isArray(payload && payload.models)
        ? payload.models
        : null;
  if (!Array.isArray(data)) {
    throw new chadAIError(
      'В ответе chad AI нет массива моделей (ожидался объект с полем data).',
      { code: 'BAD_SHAPE', status: response.status, body: text.slice(0, 1000) },
    );
  }

  return data
    .filter((model) => model && typeof model === 'object' && model.id)
    .map((model) => ({
      ...model,
      id: String(model.id),
      owned_by: String(model.owned_by || 'unknown'),
      is_old_model: model.is_old_model === true,
    }));
}

module.exports = {
  DEFAULT_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  chadAIError,
  normalizeEndpoint,
  fetchModels,
};