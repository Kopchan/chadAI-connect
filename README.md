# chadAI Connect

Кроссплатформенная TUI-утилита, которая подключает модели агрегатора
[chad AI](https://chadgpt.ru) и генерирует статические конфиги для
**OpenCode** и **DeepSeek Harness** (DSH).

```bash
npx chadai-connect
```

![chadAI Connect: выбор моделей по колонкам](assets/chadai-connect.png)

## Чем отличается от [chadAI Setup](https://npmjs.com/package/chadai-setup)

Обе утилиты подключают chad AI, но делают это по-разному.

**`npx chadai-connect`** — разовый генератор статического конфига:

- забирает `/v1/models` один раз и показывает модели колонками;
- записывает выбранные модели прямо в конфиг;
- переиспользует API ключ из конфигов для опроса списка;
- контекст, vision и reasoning берёт из эвристик по семейству модели
  ([таблица](#fallback-таблица-возможностей));
- новые модели и цены появятся только после повторного запуска.

**`npx chadai-setup`** — установщик плагинов:

- ставит плагины (`opencode-chadai`, `dsh-chadai`) в harness;
- каталог моделей загружает сам плагин из `/v1/models` при запуске harness;
- пополняет недостающую информацию о моделях из [models.dev](https://models.dev);
- лимиты, цены, vision и reasoning обновляются без повторного запуска установщика;
- делит каталог на `chad AI` (активные) и `chad AI (Legacy)`.

Итого: `chadai-connect` — если нужен статический снимок каталога на выбранные
модели. `chadai-setup` — если нужен плагин с живым каталогом и отдельной
legacy-группой.

## API ключ

API ключ chad AI можно получить здесь: <https://chadgpt.ru/profile/public-api>.
Нажмите «Создать ключ», введите любое имя (например, Harness) и сразу
скопируйте ключ. Посмотреть его снова не получится.

Порядок поиска:

1. `-t` / `--token` (явно переданный).
2. Ключи, сохранённые в конфигах OpenCode и DSH (в TUI-режиме).
3. `CHADAI_API_KEY`.
4. Запрос в TUI; пустой `Enter` открывает страницу ключей.

Найденный или введённый ключ проверяется запросами к `https://chadgpt.ru` и
`{baseURL}/models`.

Пустой `-t` / `--token` (без значения) заставляет запросить ключ заново и не
использовать сохранённые ключи и переменные окружения.

## Опции запуска

| Опция | Описание |
| --- | --- |
| `-t`, `--token <token>` | API ключ chad AI. Если не задан, сначала пробуются API ключи из конфигов, затем будет запрошен новый. Пустое значение (`--token=`) отключает использование сохранённых API ключей |
| `--programs <list>` | Harness через запятую: `opencode,dsh` (по умолчанию — выбор в TUI) |
| `--base-url <url>` | Base URL API (по умолчанию `https://chadgpt.ru/api/v1`) |
| `--dry-run` | Показать план изменений, ничего не записывать |
| `--uninstall` | Удалить провайдера chad AI из конфигов |
| `--no-backup` | Не создавать резервные копии |
| `-h`, `--help` | Показать справку |
| `-v`, `--version` | Показать версию |

### Переменные окружения:

| Переменная | Описание |
| --- | --- |
| `CHADAI_API_KEY` | API ключ, если не передан `-t/--token` |
| `CHADAI_BASE_URL` | Base URL API, если не передан `--base-url` |
| `DSH_HOME` | альтернативный home DeepSeek Harness |
| `OPENCODE_CONFIG` | точный путь к `opencode.json`/`opencode.jsonc` |
| `OPENCODE_CONFIG_DIR` | каталог конфигурации OpenCode |
| `XDG_CONFIG_HOME` | базовый XDG-каталог конфигурации |
| `NO_COLOR` | отключить цвета |

Приоритет пути конфига OpenCode: `OPENCODE_CONFIG` → `OPENCODE_CONFIG_DIR` →
`XDG_CONFIG_HOME/opencode` → `~/.config/opencode`.

## Что происходит

1. Утилита определяет установленные OpenCode и DeepSeek Harness.
2. В TUI спрашивает, какие конфиги менять.
3. Ищет API ключ в конфигах, затем в env, затем запрашивает скрытым вводом.
4. Загружает `/v1/models` и показывает модели колонками по `owned_by`.
5. Если установлен плагин `opencode-chadai` или `dsh-chadai`, предупреждает и
   предлагает удалить его перед записью статического провайдера.
6. Записывает выбранные модели; в `--dry-run` выводит только план.

## Что записывается

### OpenCode

Для OpenCode V2 создаётся/обновляется провайдер:

```json
{
  "providers": {
    "chadai": {
      "name": "chad AI",
      "package": "@ai-sdk/openai-compatible",
      "settings": {
        "baseURL": "https://chadgpt.ru/api/v1",
        "apiKey": "chad-..."
      },
      "models": {
        "deepseek-v4.1-flash": {
          "name": "DeepSeek V4.1 Flash",
          "type": "chat",
          "capabilities": {
            "tools": true,
            "input": ["text", "image"],
            "reasoning": { "supported": true, "effort": ["minimal", "low", "medium", "high", "xhigh"], "toggle": true }
          },
          "limit": { "context": 1000000, "output": 384000 },
          "cost": { "input": 16.32, "output": 65.28, "cache_read": 0.33 }
        }
      }
    }
  }
}
```

`cost` берётся из ответа API chad AI (`input_cost_per_million_tokens`,
`output_cost_per_million_tokens`, `cached_cost_per_million_tokens`) в рублях за
1 млн токенов. Другие провайдеры и поля конфига сохраняются. Для V1
используется `provider` с полями `npm`/`options`.

### DeepSeek Harness

Утилита добавляет в `cordis.patch.yml` профиля маршрут `chadai` для
`@deepseek-ai/dsh-llm-pi-ai`:

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      chadai:
        apiKeyEnv: CHADAI_API_KEY
        displayName: chad AI
        api: openai-completions
        baseURL: https://chadgpt.ru/api/v1
        models:
          - id: deepseek-v4.1-flash
            name: DeepSeek V4.1 Flash
            contextWindow: 1000000
            maxTokens: 384000
```

API ключ хранится не в patch-файле, а в `$DSH_HOME/.credentials.yaml`:

```yaml
version: 1
refs:
  CHADAI_API_KEY: chad-...
```

Остальные записи `refs`/`records` и комментарии сохраняются.

## Fallback-таблица возможностей

API chad AI отдаёт `id`, `owned_by`, цены и `is_old_model`, но не отдаёт
контекст, лимит вывода, vision и reasoning. Утилита использует консервативные
эвристики по семействам:

| Семейство | Контекст | Вывод | Vision | Reasoning |
| --- | ---: | ---: | --- | --- |
| OpenAI GPT-4.1 | 1 047 576 | 32 768 | да | нет |
| OpenAI GPT-5.x | 400 000 | 128 000 | да | `thinking`, `codex`, `astra`, `sol`, `terra`, `pro` |
| OpenAI GPT-6.x | 1 000 000 | 128 000 | да | кроме `luna` |
| Anthropic Claude 4.x | 200 000 | 128 000 | да | кроме `haiku` |
| Anthropic Claude 5.x | 1 000 000 | 128 000 | да | кроме `haiku` |
| Google Gemini | 1 000 000 | 65 536 | да | `pro`,`argon`,`carbon`,`hydrogen`,`neon` |
| DeepSeek V4 | 1 000 000 | 384 000 | `v4.1-flash` | `pro`, `v4.1`, `thinking`, `r1` |
| Zhipu GLM | 1 000 000 | 128 000 | нет | кроме `flash` |
| Moonshot Kimi | 1 000 000 | 128 000 | нет | да |
| Alibaba Qwen | 1 000 000 | 64 000 | `vl`, `vision` | `max`, `thinking`, `pro` |
| MiniMax | 1 000 000 | 128 000 | нет | да |
| Amazon | 1 000 000 | 128 000 | да | по названию |
| xAI Grok | 500 000 / 2 000 000 (`fast`) | 128 000 / 32 000 (`fast`) | да | `thinking` |
| Неизвестное | 128 000 | 32 000 | нет | нет |

Это именно предположения: если ваш шлюз или модель ведут себя иначе, значения
можно поправить в сгенерированном конфиге. Утилита не выполняет пробные
запросы к моделям.

### Effort-профили

У моделей не одинаковый набор режимов. Шлюз принимает значения
`minimal`, `low`, `medium`, `high`, `xhigh`, `none`; значение `max`
отклоняется. По результатам живых запросов:

| Семейство | Уровни effort | Отключение (`off` / `none`) |
| --- | --- | --- |
| OpenAI | `minimal`, `low`, `medium`, `high`, `xhigh` | нет |
| Anthropic Claude | `low`, `medium` | нет |
| Google Gemini | `minimal`, `low`, `medium`, `high`, `xhigh` | да |
| DeepSeek | `minimal`, `low`, `medium`, `high`, `xhigh` | да, через `compat.thinkingFormat: deepseek` |
| Zhipu GLM | `minimal`, `low`, `medium`, `high`, `xhigh` | да |
| Moonshot Kimi | `minimal`, `low`, `medium`, `high`, `xhigh` | да |
| Alibaba Qwen | уровней нет | да, только `off` |
| MiniMax | `minimal`, `low`, `medium`, `high`, `xhigh` | да |
| xAI Grok | `minimal`, `low`, `medium`, `high`, `xhigh` | нет |
| Amazon | — | — |

В OpenCode при поддержке отключения добавляется `"toggle": true`, а в DSH —
ключ `off` в `reasoningEfforts`. Если модель не принимает `none`, ключа `off`
нет.

Модели, которые не являются чат-моделями (`embedding`, `transcribe`,
`whisper`, `tts`, генерация изображений и т.п.), в список не попадают.

## Удаление

```bash
npx chadai-connect --uninstall --programs=opencode,dsh
npx chadai-connect --uninstall --dry-run --programs=opencode,dsh
```

Удаляет провайдер `chadai` из OpenCode и `providers.chadai` из маршрута
`llm-pi-ai` в DSH. API ключ в credentials остаётся; копии
`<файл>.before-chadai-uninstall.bak` создаются, если не передан `--no-backup`.

## Безопасность

- В TUI API ключ вводится скрыто; на экране остаётся только префикс `chad-`.
- Ключ записывается в `opencode.json` и в `$DSH_HOME/.credentials.yaml`.
- Резервные копии `.before-chadai.bak` могут содержать предыдущий ключ.
- Ключ не отправляется никуда, кроме выбранного `--base-url`.

## Известные ограничения

- Если список моделей агрегатора дополнился/изменился, то нужно вручную снова
  запускать утилиту. 
  (используйте [chadAI Setup](https://npmjs.com/package/chadai-setup) 
  для получение свежего списка моделей просто запустив harness).
- Возможности моделей — эвристики по семейству
  ([таблица](#fallback-таблица-возможностей)), а не данные API.
- JSONC-конфиг OpenCode перезаписывается как обычный JSON: комментарии не
  сохраняются.
- Если в `cordis.patch.yml` уже есть `llm-pi-ai` и выражения `!!js`, утилита
  откажется перезаписывать файл.
- Если установлен плагин `opencode-chadai`/`dsh-chadai`, в неинтерактивном
  режиме соответствующая программа пропускается, чтобы не дублировать каталог;
  в TUI предлагается удалить плагин.