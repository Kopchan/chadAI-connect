# chadai-connect

Кроссплатформенная утилита для `npx`, которая подключает модели агрегатора
[ChadAI](https://chadgpt.ru) к конфигам популярных harness:

- **OpenCode** — глобальный `opencode.json` (поддерживаются схемы V2 `providers` и V1 `provider`);
- **DeepSeek Harness** (`dsh`) — профили из `$DSH_HOME/profiles/*/cordis.patch.yml`
  и общий файл credentials.

Утилита запрашивает токен (если он не передан), получает список моделей с
`https://chadgpt.ru/api/v1/models`, показывает их колонками по `owned_by` и
позволяет выбрать нужные модели в терминале.

![ChadAI Connect: выбор моделей по колонкам](assets/chadai-connect.png)

## Установка

После публикации в npm:

```bash
npx chadai-connect
# или
npm install -g chadai-connect
```

Репозиторий: <https://github.com/Kopchan/chadAI-connect>

## Быстрый старт

```bash
npx chadai-connect
```

С токеном:

```bash
npx chadai-connect -t chad-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Или через переменную окружения:

```bash
CHADAI_API_KEY=chad-... npx chadai-connect
```

Пример с явным выбором harness (без интерактивного вопроса):

```bash
npx chadai-connect --programs opencode,dsh -t chad-...
```

Показать план изменений, ничего не записывая:

```bash
npx chadai-connect --dry-run -t chad-...
```

Локальный запуск из репозитория (пока пакет не опубликован):

```bash
npm install
node bin/chadai-connect.js
# или связать команду глобально:
npm link
chadai-connect
```

## Токен

Получить токен: <https://chadgpt.ru/profile/public-api>

На странице нажмите «Создать ключ», введите любое имя (например, `Harness`) и
сразу скопируйте ключ. Посмотреть сохранённый ключ в аккаунте снова не
получится — при потере придётся создавать новый.

Порядок получения токена:

1. Если передан `--token`, он пробуется первым. Если он не подошёл, утилита
   переходит к сохранённым токенам.
2. Если `--token` не передан, сначала ищется токен в конфигах:
   - OpenCode: `providers.chadai.settings.apiKey` (V2) или
     `provider.chadai.options.apiKey` (V1);
   - DeepSeek Harness: `$DSH_HOME/.credentials.yaml`, ref `CHADAI_API_KEY`
     (или ref, указанный в `apiKeyEnv` маршрута `chadai`).
3. Если сохранённый токен не подошёл (HTTP 401/403), запрашивается новый.
4. Введённый токен проверяется сразу; при ошибке запрос повторяется, а не
   завершает работу.

Если запустить с `--token=` (пустое значение), сохранённые токены из конфигов
и переменные окружения игнорируются — утилита сразу запросит новый токен.
Если нажать Enter с пустым вводом, откроется страница с ключами.

Переменная окружения `CHADAI_API_KEY` используется после токенов из конфигов,
если не передан явный `--token`.

## Управление

При запуске вкладка терминала переименовывается в **ChadAI Connect**.

Сначала утилита показывает найденные программы (OpenCode и/или DeepSeek
Harness) и спрашивает, какие конфиги менять. Затем берёт токен из конфигов или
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
- `old` — `is_old_model: true` в ответе API.

После применения и вывода итога утилита завершает процесс и выходит из
терминала, не оставляя запущенных handles.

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
      "name": "ChadAI",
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

Поля `cost`, `limit`, `reasoning` и `input` пишутся одной строкой, без
переносов. `cost` берётся из ответа API ChadAI (`input_cost_per_million_tokens`,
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
        displayName: ChadAI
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

Здесь `input`, `reasoningEfforts` и `compat` также пишутся одной строкой.

Токен хранится не в patch-файле, а в `$DSH_HOME/.credentials.yaml` в виде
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

API ChadAI отдаёт `id`, `owned_by`, цены и `is_old_model`, но не отдаёт
контекст, лимит вывода, vision и reasoning. Утилита использует консервативные
эвристики по семействам:

| Семейство | Контекст | Вывод | Vision | Reasoning |
| --- | ---: | ---: | --- | --- |
| OpenAI GPT-4.1 | 1 047 576 | 32 768 | да | нет |
| OpenAI GPT-5.x | 400 000 | 128 000 | да | по названию (`thinking`, `codex`, `astra`, `sol`, `terra`, `pro`) |
| OpenAI GPT-6.x | 1 000 000 | 128 000 | да | по названию |
| Anthropic Claude 4.x | 200 000 | 128 000 | да | да, кроме `haiku` |
| Anthropic Claude 5.x | 1 000 000 | 128 000 | да | да, кроме `haiku` |
| Google Gemini | 1 000 000 | 65 536 | да | `pro`/`argon`/`carbon`/`hydrogen`/`neon`, не `flash`/`lite` |
| DeepSeek V4 | 1 000 000 | 384 000 | `v4.1-flash` — да, остальные — нет | `pro`, `v4.1`, `thinking`, `r1` |
| Zhipu GLM | 1 000 000 | 128 000 | нет | всё, кроме `flash` |
| Moonshot Kimi | 1 000 000 | 128 000 | нет | да |
| Alibaba Qwen | 1 000 000 | 64 000 | `vl`/`vision` | `max`/`thinking`/`pro` |
| MiniMax | 1 000 000 | 128 000 | нет | да |
| Amazon | 1 000 000 | 128 000 | да | по названию |
| xAI Grok | 500 000 / 2 000 000 (`fast`) | 128 000 / 32 000 (`fast`) | да | только `thinking` |
| Неизвестное | 128 000 | 32 000 | нет | нет |

Это именно предположения: если ваш шлюз или модель ведут себя иначе, значения
можно поправить в сгенерированном конфиге. Утилита не выполняет пробные
запросы к моделям.

Отдельно проверено вживую: `deepseek-v4.1-flash` принимает изображения
(в ответе есть `image_tokens`, модель определяет цвет картинки), а
`deepseek-v4-flash` и `deepseek-v4-pro` изображение игнорируют. Поэтому vision
включён только для `deepseek-v4.1-flash`.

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
нет. У Qwen доступен только переключатель `off`, потому что остальные
значения upstream отклоняет.

Модели, которые не являются чат-моделями (`embedding`, `transcribe`,
`whisper`, `tts`, генерация изображений и т.п.), в список не попадают.

## Флаги

```
-t, --token <token>    Токен ChadAI. Если не задан, сначала пробуются токены из конфигов,
                       затем запрос нового. Пустое значение (--token=) отключает
                       сохранённые токены.
--programs <list>      opencode,dsh — без интерактивного выбора программ
--endpoint <url>       API endpoint (по умолчанию https://chadgpt.ru/api/v1)
--dry-run              Показать план, ничего не записывать
--no-backup            Не создавать .bak
-h, --help             Справка
-v, --version          Версия
```

Переменные окружения: `CHADAI_API_KEY`, `CHAD_TOKEN`, `DSH_HOME`,
`OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR`, `NO_COLOR`.

## Безопасность

- Токен записывается в `opencode.json` (поле `apiKey`) и в
  `$DSH_HOME/.credentials.yaml` (ref `CHADAI_API_KEY`). Это обычные файлы
  конфигурации; не публикуйте их.
- Резервные копии `.bak` могут содержать предыдущий токен. Удалите их, если
  они больше не нужны.
- Утилита не отправляет токен никуда, кроме выбранного `--endpoint`
  (по умолчанию `https://chadgpt.ru/api/v1`).

## Требования и разработка

- Node.js **18+** (нужен встроенный `fetch`).
- Windows, macOS, Linux. TUI использует ANSI и `readline`; в Windows
  рекомендуется Windows Terminal.
- В неинтерактивном терминале (CI, перенаправленный ввод) утилита выбирает
  все обнаруженные программы и модели по умолчанию; токен тогда нужно передать
  через `--token` или переменную окружения.

```bash
npm install
npm test
node bin/chadai-connect.js --help
```

## Известные ограничения

- Возможности моделей — эвристики, а не данные API (см. таблицу выше).
- При редактировании JSONC-конфига OpenCode комментарии не сохраняются:
  файл перезаписывается обычным JSON.
- Если в `cordis.patch.yml` уже есть `llm-pi-ai` **и** выражения `!!js`,
  утилита откажется перезаписывать файл, чтобы не потерять выражения. В этом
  случае добавьте маршрут `chadai` вручную или уберите `!!js` из файла.
- Модели, которые были в конфиге, но исчезли из API, не сохраняются: список
  синхронизируется с ответом `/models`.

## Публикация в npm

Пакет называется `chadai-connect`, он unscoped, поэтому публикуется публично.
Публикация настроена через **npm Trusted Publisher (OIDC)** — долгоживущий
`NPM_TOKEN` не нужен.

Для новой версии:

```bash
npm version patch   # или minor / major
git push --follow-tags
```

Workflow `.github/workflows/publish.yml` запускается на тег `v*`, прогоняет
тесты и выполняет `npm publish` через OIDC. npm автоматически добавляет
provenance.

Проверка после публикации:

```bash
npm view chadai-connect version
npx chadai-connect --version
```

Ручная публикация тоже возможна:

```bash
npm login
npm test
npm publish
```

Если Trusted Publisher ещё не настроен: npmjs.com → пакет `chadai-connect` →
**Settings → Trusted Publisher** → GitHub Actions:

- Organization or user: `Kopchan`
- Repository: `chadAI-connect`
- Workflow filename: `publish.yml`
- Environment name: оставить пустым
- Allowed actions: `Allow npm publish`

Секрет `NPM_TOKEN` после перехода на OIDC не используется, его можно удалить.
`prepublishOnly` запускает тесты перед публикацией, а `files` в
`package.json` ограничивает содержимое пакета.

## Лицензия

MIT