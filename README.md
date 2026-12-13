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
- переиспользует API ключ из конфигов для опроса списка, а не запрашивает новый;
- контекст, vision и reasoning берёт из эвристик по семейству модели
  (указано в [таблице](#fallback-таблица-возможностей));
- новые модели и цены появятся только после повторного запуска.

**`npx chadai-setup`** — установщик плагинов:

- ставит плагины (`opencode-chadai`, `dsh-chadai`) в harness;
- каталог моделей загружает сам плагин из `/v1/models` при запуске harness;
- пополняет недостающую информацию о моделях из [models.dev](https://models.dev);
- лимиты, цены, vision и reasoning обновляются без повторного запуска установщика;
- делит каталог на `chad AI` (активные) и `chad AI (Legacy)`.

Итого: `chadai-connect` — если нужен статический снимок каталога на выбранные модели.
`chadai-setup` — если нужен плагин с живым каталогом и отдельной legacy-группой.

## Опции запуска

| Опция | Описание |
| --- | --- |
| `-t`, `--token <token>` | API ключ chad AI |
| `--programs <list>` | `opencode,dsh` — без интерактивного выбора программ |
| `--base-url <url>` | Base URL API, по умолчанию `https://chadgpt.ru/api/v1` |
| `--dry-run` | Показать план, ничего не записывать |
| `--no-backup` | Не создавать .bak |
| `-h`, `--help` | Справка |
| `-v`, `--version` | Версия |

Если `-t|--token` не задан: сначала пробуются API ключи из конфигов, затем запрос нового.

Если `-t|--token` задан как флаг без значения: отключает сохранённые API ключи.

Переменные окружения:

| Переменная | Описание |
| --- | --- |
| `CHADAI_API_KEY`, `CHAD_TOKEN` | API ключ, если не передан аргументом |
| `DSH_HOME` | альтернативный home DSH |
| `OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR` | альтернативный путь до конфига OpenCode |
| `NO_COLOR` | отключение цветов и форматирования (если терминал не поддерживает) |

Локальный запуск из репозитория:

```bash
npm install
node bin/chadai-connect.js
# или связать команду глобально:
npm link
chadai-connect
```

## Управление

Сначала утилита показывает найденные программы (OpenCode и/или DeepSeek
Harness) и спрашивает, какие конфиги менять. Затем берёт API ключ из конфигов или
запрашивает его скрытым вводом. После загрузки моделей открывается выбор:

| Клавиша | Действие |
| --- | --- |
| `←` / `→` | переключение между колонками (`owned_by`) |
| `↑` / `↓` | перемещение по моделям в колонке |
| `Space` | выбрать / снять модель |
| `a` | выбрать / снять все модели в текущей колонке |
| `o` | показать / скрыть старые модели (`is_old_model: true`) |
| `Home` / `End` | в начало / в конец списка |
| `PageUp` / `PageDown` | на страницу вверх / вниз |
| `Enter` | применить |
| `q` / `Esc` | выход без изменений |

Колонки окрашены в цвета компаний; у каждой модели показываются метки:

- `R` — предполагается поддержка reasoning / thinking;
- `V` — предполагается поддержка изображений (vision);
- `old` — модель более не новая в своём семействе (`is_old_model: true` в ответе API).

После применения и вывода итога утилита выходит, не оставляя запущенных handles.

## Что считается выбранным по умолчанию

- Если в выбранных конфигах **ещё нет** провайдера `chadai`, по умолчанию
  отмечаются все модели с `is_old_model: false`.
- Если провайдер `chadai` уже есть, по умолчанию отмечаются модели, которые уже
  настроены в конфиге (пересечение с актуальным списком API).
- Старые модели по умолчанию скрыты. Нажмите `o`, чтобы показать их и при
  необходимости включить. Если в текущем конфиге уже выбрана старая модель,
  список откроется с показанными старыми моделями.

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

Поля `cost` берётся из ответа API chad AI (`input_cost_per_million_tokens`,
`output_cost_per_million_tokens`, `cached_cost_per_million_tokens`) и
записывается как есть — в рублях за 1 млн токенов.

Другие провайдеры и поля конфига сохраняются. Если в старом конфиге
используется ключ `provider` и поля `npm`/`options`, утилита обновит его в
формате V1. Пользовательские поля выбранных моделей (например `compatibility`)
сохраняются; `cost` обновляется из API, если API его вернул.

Перед записью создаётся резервная копия `opencode.json.bak`.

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
        compat: {supportsDeveloperRole: false, maxTokensField: max_tokens}
        models:
          - id: deepseek-v4.1-flash
            name: DeepSeek V4.1 Flash
            contextWindow: 1000000
            maxTokens: 384000
            input: [text, image]
            reasoningEfforts: {off: null, minimal: minimal, low: low, medium: medium, high: high, xhigh: xhigh}
            compat: {thinkingFormat: deepseek}
```

API ключ хранится не в patch-файле, а в `$DSH_HOME/.credentials.yaml` в виде
ссылки:

```yaml
version: 1
refs:
  CHADAI_API_KEY: chad-...
```

Другие записи `refs`/`records` и комментарии сохраняются. Если в профиле уже
есть запись `llm-pi-ai` (например, другие провайдеры), утилита добавляет
`chadai` внутрь неё, не затирая остальные маршруты.

Перед записью создаются резервные копии `.bak`.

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

## Безопасность

- API ключ записывается в `opencode.json` (поле `apiKey`) и в
  `$DSH_HOME/.credentials.yaml` (ref `CHADAI_API_KEY`). Это обычные файлы
  конфигурации; не публикуйте их.
- Резервные копии `.bak` могут содержать предыдущий API ключ. Удалите их, если
  они больше не нужны.
- Утилита не отправляет API ключ никуда, кроме выбранного `--base-url`
  (по умолчанию `https://chadgpt.ru/api/v1`).

## Известные ограничения

- Возможности моделей — эвристики, а не данные API
  (см. [таблицу](#fallback-таблица-возможностей) выше).
- При редактировании JSONC-конфига OpenCode комментарии не сохраняются:
  файл перезаписывается обычным JSON.
- Если в `cordis.patch.yml` уже есть `llm-pi-ai` **и** выражения `!!js`,
  утилита откажется перезаписывать файл, чтобы не потерять выражения. В этом
  случае добавьте маршрут `chadai` вручную или уберите `!!js` из файла.
- Модели, которые были в конфиге, но исчезли из API, не сохраняются: список
  синхронизируется с ответом `/models`.
- Не совместим с chadAI Setup, слепо добавляя провайдера и не удаляя результаты его работы.

