'use strict';

const path = require('node:path');
const readline = require('node:readline/promises');
const {
  detectHarnesses,
} = require('./detect');
const {
  fetchModels,
  DEFAULT_ENDPOINT,
} = require('./api');
const {
  groupModels,
  toModelMap,
} = require('./models');
const {
  loadOpenCodeConfig,
  getOpenCodeChadaiModelIds,
  hasOpenCodeChadai,
  getOpenCodeChadaiApiKey,
  hasOpenCodeSetupPlugin,
  removeOpenCodeSetupPlugin,
  removeOpenCodeChadai,
  mergeOpenCodeConfig,
  writeOpenCodeConfig,
} = require('./opencode');
const {
  applyDsh,
  readExistingDshModelIds,
  getDshApiKey,
  removeDshProvider,
  hasDshSetupPlugin,
  removeDshSetupPlugin,
} = require('./dsh');
const {
  runProgramSelect,
  runModelSelect,
  promptToken,
  forceLeave,
} = require('./tui');
const {
  style,
  displayPath,
  isInteractive,
  setTerminalTitle,
  TOKEN_URL,
} = require('./util');
const pkg = require('../package.json');

const HELP = `chadAI Connect ${pkg.version}
Подключает модели агрегатора chad AI к OpenCode и DeepSeek Harness.

Использование:
  npx chadai-connect [опции]
  pnpx chadai-connect [опции]
  yarn dlx chadai-connect [опции]
  bunx chadai-connect [опции]
  node bin/chadai-connect.js [опции]

Опции:
  -t, --token <token>    API ключ chad AI. Если не задан, сначала пробуются API ключи из конфигов,
                         затем будет запрошен новый. Пустое значение (--token=) отключает
                         использование сохранённых API ключей.
  --programs <list>      Harness через запятую: opencode,dsh (по умолчанию — выбор в TUI)
  --base-url <url>       Base URL API (по умолчанию ${DEFAULT_ENDPOINT})
  --dry-run              Показать план изменений, ничего не записывать
  --uninstall            Удалить провайдера chad AI из конфигов
  --no-backup            Не создавать резервные копии
  -h, --help             Показать справку
  -v, --version          Показать версию

Примеры:
  npx chadai-connect
  npx chadai-connect -t=chad-…
  npx chadai-connect --programs=opencode,dsh -t=chad-…
  npx chadai-connect --dry-run --programs=opencode -t=chad-…
  npx chadai-connect --uninstall --programs=opencode,dsh
  pnpx chadai-connect -t=chad-…
  yarn dlx chadai-connect -t=chad-…
  bunx chadai-connect -t=chad-…
  node bin/chadai-connect.js -h

API ключ:
  Получить: ${TOKEN_URL}
  Нажмите «Создать ключ», введите любое имя (например, Harness) и сразу скопируйте ключ.
  Посмотреть ключ снова не получится — при потере придётся создать новый.

Переменные окружения:
  CHADAI_API_KEY         API ключ, если не передан через --token
  CHADAI_BASE_URL        Base URL API (по умолчанию https://chadgpt.ru/api/v1)
  DSH_HOME               Каталог DeepSeek Harness (по умолчанию ~/.dsh)
  OPENCODE_CONFIG        Путь к opencode.json
  OPENCODE_CONFIG_DIR    Каталог конфигурации OpenCode
  XDG_CONFIG_HOME        Базовый XDG-каталог конфигурации

Управление в TUI:
  ←/→       переключение колонок (owned_by)
  ↑/↓       перемещение по моделям
  space     выбрать/снять модель
  a         выбрать/снять все модели в колонке
  o         показать/скрыть старые модели
  enter     применить
  q/esc     выход
`;

function parseBaseUrl(value) {
  const trimmed = String(value || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Для --base-url требуется значение.');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Некорректный base URL: ${value}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Base URL должен начинаться с http:// или https://: ${value}`);
  }
  return trimmed;
}

function parseArgs(argv) {
  const result = {
    token: '',
    tokenSource: null,
    tokenExplicit: false,
    programs: null,
    baseUrl: parseBaseUrl(process.env.CHADAI_BASE_URL || DEFAULT_ENDPOINT),
    dryRun: false,
    uninstall: false,
    backup: true,
    help: false,
    version: false,
  };

  if (process.env.CHADAI_API_KEY) {
    result.token = process.env.CHADAI_API_KEY;
    result.tokenSource = 'env';
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      result.help = true;
    } else if (arg === '-v' || arg === '--version') {
      result.version = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg === '--uninstall') {
      result.uninstall = true;
    } else if (arg === '--no-backup') {
      result.backup = false;
    } else if (arg === '-t' || arg === '--token') {
      const next = i + 1 < argv.length ? argv[i + 1] : null;
      if (next !== null && (next === '' || !next.startsWith('-'))) {
        result.token = next;
        i += 1;
      } else {
        // `-t` without a value still means "ask me", not a parse error.
        result.token = '';
      }
      result.tokenSource = 'cli';
      result.tokenExplicit = true;
    } else if (arg.startsWith('--token=')) {
      result.token = arg.slice('--token='.length);
      result.tokenSource = 'cli';
      result.tokenExplicit = true;
    } else if (arg.startsWith('-t=')) {
      result.token = arg.slice(3);
      result.tokenSource = 'cli';
      result.tokenExplicit = true;
    } else if (arg === '--programs') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) throw new Error('Для --programs требуется значение.');
      result.programs = value.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
      i += 1;
    } else if (arg.startsWith('--programs=')) {
      result.programs = arg.slice('--programs='.length).split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
    } else if (arg === '--base-url') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) throw new Error('Для --base-url требуется значение.');
      result.baseUrl = parseBaseUrl(value);
      i += 1;
    } else if (arg.startsWith('--base-url=')) {
      result.baseUrl = parseBaseUrl(arg.slice('--base-url='.length));
    } else {
      throw new Error(`Неизвестный аргумент: ${arg}. Используйте --help.`);
    }
  }

  return result;
}

function startSpinner(text) {
  if (!isInteractive()) {
    process.stdout.write(`${text}\n`);
    return { stop() {} };
  }
  const frames = ['|', '/', '-', '\\'];
  let index = 0;
  const timer = setInterval(() => {
    process.stdout.write(`\r\x1b[2K${style.cyan(frames[index % frames.length])} ${text}`);
    index += 1;
  }, 90);
  return {
    stop() {
      clearInterval(timer);
      process.stdout.write('\r\x1b[2K');
    },
  };
}

function findExistingSelection(programs) {
  const existing = new Set();
  let anyExisting = false;

  for (const program of programs) {
    if (program.id === 'opencode') {
      const { config } = loadOpenCodeConfig(program.configPath);
      if (hasOpenCodeChadai(config)) {
        anyExisting = true;
        for (const id of getOpenCodeChadaiModelIds(config)) existing.add(id);
      }
    } else if (program.id === 'dsh') {
      const result = readExistingDshModelIds(program.home, program.profiles);
      if (result.ids.size > 0) {
        anyExisting = true;
        for (const id of result.ids) existing.add(id);
      }
    }
  }

  return { anyExisting, existing };
}

function collectConfigTokens(programs, allPrograms = []) {
  const entries = [];
  const seen = new Set();

  const add = (token, source) => {
    const value = String(token || '').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    entries.push({ token: value, source });
  };

  const inspect = (program) => {
    try {
      if (program.id === 'opencode') {
        const { config } = loadOpenCodeConfig(program.configPath);
        add(
          getOpenCodeChadaiApiKey(config),
          `OpenCode (${displayPath(program.configPath)})`,
        );
      } else if (program.id === 'dsh') {
        const credentialsPath = program.credentialsPath || path.join(program.home, '.credentials.yaml');
        add(
          getDshApiKey(program.home, program.profiles),
          `DeepSeek Harness (${displayPath(credentialsPath)})`,
        );
      }
    } catch {
      // The config may be broken; the preflight will report it later. A token
      // we cannot read simply does not become a candidate.
    }
  };

  for (const program of programs) inspect(program);
  for (const program of allPrograms) {
    if (!programs.includes(program)) inspect(program);
  }
  return entries;
}

async function resolveToken(args, programs, allPrograms) {
  const explicit = String(args.token || '').trim();
  const explicitCli = args.tokenSource === 'cli';
  const explicitEmpty = explicitCli && !explicit;
  const configTokens = explicitEmpty
    ? []
    : collectConfigTokens(programs, allPrograms);
  const candidates = [];

  if (explicit && explicitCli) {
    candidates.push({ token: explicit, source: 'аргумент --token' });
  }
  if (!explicitEmpty) {
    for (const entry of configTokens) candidates.push(entry);
    if (explicit && !explicitCli) {
      candidates.push({ token: explicit, source: 'переменная окружения' });
    }
  }

  const seen = new Set();
  const unique = candidates.filter((candidate) => {
    if (!candidate.token || seen.has(candidate.token)) return false;
    seen.add(candidate.token);
    return true;
  });

  let rawModels = null;
  let chosen = null;

  if (unique.length > 0) {
    const checkingSaved = unique.some((candidate) => candidate.source !== 'аргумент --token');
    const spinner = startSpinner(
      checkingSaved
        ? 'Проверяю сохранённый API ключ и загружаю модели chad AI...'
        : 'Загружаю модели chad AI...',
    );
    try {
      for (const candidate of unique) {
        try {
          rawModels = await fetchModels(candidate.token, { endpoint: args.baseUrl });
          chosen = candidate;
          break;
        } catch (error) {
          if (error.code === 'UNAUTHORIZED') continue;
          throw error;
        }
      }
    } finally {
      spinner.stop();
    }
  }

  if (chosen) {
    if (chosen.source !== 'аргумент --token') {
      console.log(style.dim(`Использую API ключ из ${chosen.source}.`));
    }
    return { token: chosen.token, rawModels };
  }

  if (explicitEmpty) {
    console.log(style.dim('--token передан пустым: сохранённые API ключи не используются.'));
  } else if (unique.length > 0) {
    console.log(style.yellow('Сохранённый API ключ не подошёл. Введите новый API ключ chad AI.'));
  }

  for (;;) {
    const entered = await promptToken();
    if (entered === null) return { cancelled: true };
    const token = String(entered).trim();
    if (!token) continue;

    const spinner = startSpinner('Проверяю API ключ...');
    try {
      rawModels = await fetchModels(token, { endpoint: args.baseUrl });
      return { token, rawModels };
    } catch (error) {
      if (error.code === 'UNAUTHORIZED') {
        console.log(style.red('API ключ не подошёл. Попробуйте ещё раз.'));
        continue;
      }
      throw error;
    } finally {
      spinner.stop();
    }
  }
}

function buildInitialSelection(groups, programs) {
  const { anyExisting, existing } = findExistingSelection(programs);
  const available = new Set();
  const nonOld = new Set();
  const all = new Set();
  for (const group of groups) {
    for (const model of group.models) {
      available.add(model.id);
      all.add(model.id);
      if (!model.isOld) nonOld.add(model.id);
    }
  }

  const missing = anyExisting
    ? [...existing].filter((id) => !available.has(id))
    : [];

  if (anyExisting) {
    const fromConfig = new Set([...existing].filter((id) => available.has(id)));
    if (fromConfig.size > 0) return { selected: fromConfig, missing };
  }
  return { selected: nonOld.size > 0 ? nonOld : all, missing };
}

function printSummary(results, errors, options) {
  const { selected, dryRun, missing = [] } = options;
  const title = errors.length > 0
    ? (results.length > 0 ? 'Изменения применены частично' : 'Изменения не применены')
    : dryRun
      ? 'План изменений (dry-run)'
      : 'Готово';
  console.log('');
  console.log(style.bold(title));
  console.log(style.dim(`Моделей выбрано: ${selected}`));
  console.log('');

  for (const result of results) {
    if (result.kind === 'opencode') {
      console.log(`${style.green('●')} ${style.bold('OpenCode')} ${style.dim(`(${result.kindVersion})`)}`);
      console.log(`  конфиг: ${displayPath(result.path)}`);
      if (result.backupPath) console.log(`  резервная копия: ${displayPath(result.backupPath)}`);
      if (dryRun) {
        console.log('  provider: chadai');
        if (result.baseUrl) console.log(`  baseURL: ${result.baseUrl}`);
        const ids = result.modelIds || [];
        const preview = ids.slice(0, 6).join(', ');
        const more = ids.length > 6 ? ` … +${ids.length - 6}` : '';
        console.log(`  models: ${result.models}${preview ? ` (${preview}${more})` : ''}`);
      }
      if (result.jsonc) {
        console.log(`  ${style.yellow('!')} JSONC прочитан, но записан как обычный JSON: комментарии не сохраняются.`);
      }
      if (dryRun) console.log(style.dim('  изменения не записаны'));
    } else if (result.kind === 'dsh') {
      console.log(`${style.green('●')} ${style.bold('DeepSeek Harness')}`);
      if (dryRun && result.provider) {
        console.log(`  provider: ${result.provider.id} («${result.provider.displayName}»)`);
        console.log(`  baseURL: ${result.provider.baseURL}`);
      }
      if (dryRun) {
        const ids = result.modelIds || [];
        const preview = ids.slice(0, 6).join(', ');
        const more = ids.length > 6 ? ` … +${ids.length - 6}` : '';
        console.log(`  models: ${result.models}${preview ? ` (${preview}${more})` : ''}`);
      }
      console.log(
        `  credentials: ${displayPath(result.credentialsPath)}${dryRun && result.credentialsChanged === false ? ' (без изменений)' : ''}`,
      );
      for (const patch of result.patches) {
        console.log(`  patch: ${displayPath(patch.path)}`);
        if (patch.backupPath) console.log(`    резервная копия: ${displayPath(patch.backupPath)}`);
      }
      if (dryRun) console.log(style.dim('  изменения не записаны'));
    }
  }

  if (missing.length > 0) {
    console.log('');
    console.log(`${style.yellow('!')} ${style.dim('Модели из старого конфига, которых нет в API:')}`);
    console.log(style.dim(`  ${missing.join(', ')}`));
  }

  if (errors.length > 0) {
    console.log('');
    console.log(style.red(style.bold('Ошибки:')));
    for (const item of errors) {
      console.log(`${style.red('●')} ${item.program.name}: ${item.error.message}`);
    }
  }

  if (!dryRun && results.length > 0) {
    console.log('');
    console.log(style.dim('Дальше:'));
    if (results.some((result) => result.kind === 'opencode')) {
      console.log(style.dim('  OpenCode — перезапустите приложение и выберите модель chad AI в списке.'));
    }
    if (results.some((result) => result.kind === 'dsh')) {
      console.log(style.dim('  DeepSeek Harness — Settings → Models → выберите модель chad AI.'));
      console.log(style.dim('  Изменения подхватываются со следующего запроса, перезапуск не нужен.'));
    }
  }
}

function printHelp() {
  console.log(HELP.trimEnd());
}

async function resolvePluginConflicts(programs, args) {
  const kept = [];
  for (const program of programs) {
    const label = program.id === 'opencode' ? 'OpenCode' : 'DeepSeek Harness';
    let installed = false;
    let openCodeConfig = null;
    if (program.id === 'opencode') {
      openCodeConfig = loadOpenCodeConfig(program.configPath).config;
      installed = hasOpenCodeSetupPlugin(openCodeConfig);
    } else {
      installed = hasDshSetupPlugin(program.home, program.profiles);
    }

    if (!installed) {
      kept.push(program);
      continue;
    }

    if (args.dryRun) {
      console.log(style.yellow(`${label}: найден плагин chadAI Setup; при обычном запуске будет предложено его удаление.`));
      kept.push(program);
      continue;
    }

    if (!isInteractive()) {
      console.log(style.yellow(`${label}: найден плагин chadAI Setup; пропускаю, чтобы не дублировать каталог.`));
      continue;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let answer = 'y';
    try {
      answer = (await rl.question(
        `${label}: найден плагин chadAI Setup. Удалить его и продолжить со статическим конфигом? [Y/n] `,
      )).trim().toLowerCase();
    } finally {
      rl.close();
    }

    if (answer === '' || ['y', 'yes', 'д', 'да'].includes(answer)) {
      if (program.id === 'opencode') {
        if (removeOpenCodeSetupPlugin(openCodeConfig)) {
          writeOpenCodeConfig(program.configPath, openCodeConfig, { backup: args.backup });
        }
      } else {
        removeDshSetupPlugin(program.home, program.profiles, { backup: args.backup });
      }
      kept.push(program);
    } else {
      console.log(style.dim(`${label}: пропущено, плагин оставлен.`));
    }
  }
  return kept;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  if (args.version) {
    console.log(pkg.version);
    return;
  }

  setTerminalTitle('chadAI Connect');

  const detected = detectHarnesses();
  if (detected.length === 0) {
    throw new Error(
      'Не найдены OpenCode или DeepSeek Harness. ' +
      'Установите один из них или задайте OPENCODE_CONFIG / DSH_HOME.',
    );
  }

  let programs = detected;
  if (args.programs && args.programs.length > 0) {
    const wanted = new Set(args.programs);
    programs = detected.filter((program) => wanted.has(program.id));
    if (programs.length === 0) {
      throw new Error(
        `Указанные harness не обнаружены: ${args.programs.join(', ')}. ` +
        `Доступны: ${detected.map((program) => program.id).join(', ')}.`,
      );
    }
  } else {
    const selectedIds = await runProgramSelect(detected);
    if (selectedIds === null) {
      console.log(style.dim('Отменено.'));
      return;
    }
    programs = detected.filter((program) => selectedIds.includes(program.id));
  }

  if (programs.length === 0) throw new Error('Не выбрано ни одной программы.');

  if (args.uninstall) {
    const results = [];
    for (const program of programs) {
      if (program.id === 'opencode') {
        const { config } = loadOpenCodeConfig(program.configPath);
        const outcome = removeOpenCodeChadai(config);
        if (outcome.changed && !args.dryRun) {
          writeOpenCodeConfig(program.configPath, config, { backup: args.backup, kind: 'uninstall' });
        }
        results.push({
          kind: 'opencode',
          path: program.configPath,
          kindVersion: outcome.kind,
          changed: outcome.changed,
        });
      } else if (program.id === 'dsh') {
        const result = removeDshProvider(program.home, program.profiles, {
          dryRun: args.dryRun,
          backup: args.backup,
        });
        results.push({
          kind: 'dsh',
          patches: result.patches,
          changed: result.patches.length > 0,
        });
      }
    }

    console.log('');
    console.log(style.bold(args.dryRun ? 'План удаления (dry-run)' : 'Готово'));
    for (const result of results) {
      if (result.kind === 'opencode') {
        console.log(`${style.green('●')} ${style.bold('OpenCode')} ${style.dim(`(${result.kindVersion})`)}`);
        console.log(`  конфиг: ${displayPath(result.path)}`);
        console.log(`  провайдер chadai: ${result.changed ? (args.dryRun ? 'будет удалён' : 'удалён') : 'не найден'}`);
      } else {
        console.log(`${style.green('●')} ${style.bold('DeepSeek Harness')}`);
        if (result.patches.length === 0) {
          console.log('  провайдер chadai: не найден');
        } else {
          for (const patch of result.patches) {
            console.log(`  patch: ${displayPath(patch.path)}`);
          }
        }
      }
    }
    if (args.dryRun) console.log(style.dim('  изменения не записаны'));
    return;
  }

  programs = await resolvePluginConflicts(programs, args);
  if (programs.length === 0) {
    console.log(style.dim('Не осталось программ для настройки.'));
    return;
  }

  const resolved = await resolveToken(args, programs, detected);
  if (resolved.cancelled) {
    console.log(style.dim('Отменено.'));
    return;
  }
  const { token, rawModels } = resolved;
  if (!token || !rawModels) throw new Error('Не удалось получить API ключ chad AI.');

  const groups = groupModels(rawModels);
  if (groups.length === 0) {
    throw new Error('chad AI не вернул ни одной chat-модели.');
  }

  const initialSelection = buildInitialSelection(groups, programs);
  const selectedIds = await runModelSelect(groups, initialSelection.selected);
  if (selectedIds === null) {
    console.log(style.dim('Отменено.'));
    return;
  }
  if (selectedIds.size === 0) throw new Error('Не выбрано ни одной модели.');

  const selectedModels = [...toModelMap(groups, selectedIds).values()];
  const plans = [];
  const errors = [];

  // Preflight every target before writing anything, so a broken YAML/JSON
  // file cannot leave the other harness half-configured.
  for (const program of programs) {
    try {
      if (program.id === 'opencode') {
        const { config, jsonc } = loadOpenCodeConfig(program.configPath);
        const merged = mergeOpenCodeConfig(config, {
          token,
          models: selectedModels,
          endpoint: args.baseUrl,
        });
        plans.push({
          program,
          kind: 'opencode',
          config: merged.config,
          kindVersion: merged.kind,
          jsonc,
        });
      } else if (program.id === 'dsh') {
        const dshPlan = applyDsh({
          home: program.home,
          profiles: program.profiles,
          token,
          models: selectedModels,
          endpoint: args.baseUrl,
          dryRun: true,
          backup: args.backup,
        });
        plans.push({ program, kind: 'dsh', dshPlan });
      }
    } catch (error) {
      errors.push({ program, error });
    }
  }

  if (errors.length > 0) {
    printSummary([], errors, {
      selected: selectedModels.length,
      dryRun: args.dryRun,
      missing: initialSelection.missing,
    });
    process.exitCode = 1;
    return;
  }

  const results = [];
  const modelIds = selectedModels.map((model) => model.id);
  for (const plan of plans) {
    if (plan.kind === 'opencode') {
      if (args.dryRun) {
        results.push({
          kind: 'opencode',
          path: plan.program.configPath,
          models: selectedModels.length,
          modelIds,
          baseUrl: args.baseUrl,
          kindVersion: plan.kindVersion,
          jsonc: plan.jsonc,
        });
      } else {
        const written = writeOpenCodeConfig(plan.program.configPath, plan.config, {
          backup: args.backup,
        });
        results.push({
          kind: 'opencode',
          path: written.path,
          backupPath: written.backupPath,
          models: selectedModels.length,
          kindVersion: plan.kindVersion,
          jsonc: plan.jsonc,
        });
      }
    } else if (plan.kind === 'dsh') {
      if (args.dryRun) {
        results.push({
          kind: 'dsh',
          ...plan.dshPlan,
          models: selectedModels.length,
          modelIds,
          baseUrl: args.baseUrl,
        });
      } else {
        const result = applyDsh({
          home: plan.program.home,
          profiles: plan.program.profiles,
          token,
          models: selectedModels,
          endpoint: args.baseUrl,
          dryRun: false,
          backup: args.backup,
        });
        results.push({
          kind: 'dsh',
          ...result,
          models: selectedModels.length,
        });
      }
    }
  }

  printSummary(results, errors, {
    selected: selectedModels.length,
    dryRun: args.dryRun,
    missing: initialSelection.missing,
  });
}

function handleFatal(error) {
  forceLeave();
  console.error('');
  console.error(`${style.red('Ошибка:')} ${error && error.message ? error.message : String(error)}`);
  if (process.env.CHADAI_CONNECT_DEBUG && error && error.stack) {
    console.error(error.stack);
  }
  process.exitCode = 1;
}

async function runCli() {
  try {
    await main();
  } catch (error) {
    handleFatal(error);
  }
  // A resumed stdin and undici keep-alive sockets can otherwise keep the
  // process alive after the summary has been printed.
  forceLeave();
  try {
    process.stdin.pause();
  } catch {
    // stdin may already be closed
  }
  process.exitCode = process.exitCode || 0;
  // Give the terminal one short turn to drain the final summary, then leave.
  // Without this the process can hang on a resumed stdin, and an immediate
  // process.exit() can drop the last lines on ConPTY.
  setTimeout(() => process.exit(process.exitCode || 0), 100);
}

process.on('SIGINT', () => {
  forceLeave();
  process.exit(130);
});
process.on('SIGTERM', () => {
  forceLeave();
  process.exit(143);
});

if (require.main === module) {
  runCli();
}

module.exports = {
  main,
  runCli,
  parseArgs,
  printHelp,
  startSpinner,
  collectConfigTokens,
  resolveToken,
  buildInitialSelection,
};