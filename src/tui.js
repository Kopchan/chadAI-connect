'use strict';

const readline = require('node:readline');
const {
  style,
  rgb,
  stripAnsi,
  visibleLength,
  truncate,
  padEndVisible,
  clamp,
  isInteractive,
  TOKEN_URL,
  openUrl,
} = require('./util');
const { modelTags, compactNumber, formatCost } = require('./models');

let keypressEventsInstalled = false;
let rawActive = false;
let alternateScreen = false;

function installKeypressEvents() {
  if (keypressEventsInstalled) return;
  readline.emitKeypressEvents(process.stdin);
  keypressEventsInstalled = true;
}

function fitLine(line, width) {
  if (visibleLength(line) <= width) return line;
  return truncate(stripAnsi(line), width);
}

function terminalSize() {
  return {
    columns: Number(process.stdout.columns) || 120,
    rows: Number(process.stdout.rows) || 30,
  };
}

function shortEffort(level) {
  if (level === 'minimal') return 'min';
  if (level === 'medium') return 'med';
  return level;
}

function effortLabel(model) {
  if (!model || !model.meta || !model.meta.reasoning) return '';
  const profile = model.effort || { levels: [], off: false };
  if (profile.levels.length === 0 && !profile.off) return ' · R: default';
  const parts = profile.levels.map(shortEffort);
  if (profile.off) parts.push('off');
  return ` · R: ${parts.join('/')}`;
}

function writeScreen(lines) {
  const { columns, rows } = terminalSize();
  const prepared = lines
    .slice(0, rows)
    .map((line) => fitLine(line, columns))
    .join('\n');
  process.stdout.write(`\x1b[H\x1b[2J${prepared}`);
}

function enterRaw({ alternate = false } = {}) {
  if (!isInteractive()) return false;
  installKeypressEvents();
  process.stdin.setRawMode(true);
  process.stdin.resume();
  rawActive = true;
  if (alternate) {
    alternateScreen = true;
    process.stdout.write('\x1b[?1049h');
  }
  process.stdout.write('\x1b[?25l');
  if (alternate) process.stdout.write('\x1b[H\x1b[2J');
  return true;
}

function leaveRaw() {
  if (!rawActive) return;
  rawActive = false;
  try {
    process.stdin.setRawMode(false);
  } catch {
    // stdin may already be closed
  }
  process.stdout.write('\x1b[?25h');
  if (alternateScreen) {
    alternateScreen = false;
    process.stdout.write('\x1b[?1049l');
  }
}

function isEnter(key) {
  return key && (key.name === 'return' || key.name === 'enter');
}

function isSpace(key) {
  return key && (key.name === 'space' || key.sequence === ' ');
}



function runProgramSelect(programs) {
  if (!programs.length) return [];
  if (!isInteractive()) return programs.map((program) => program.id);

  const selected = new Set(programs.map((program) => program.id));
  let cursor = 0;
  let error = '';

  enterRaw({ alternate: true });

  return new Promise((resolve) => {
    const render = () => {
      const width = terminalSize().columns;
      const lines = [
        `${style.bold('chadAI Connect')} ${style.dim('· подключение моделей агрегатора')}`,
        '',
        'Выберите harness, чьи конфиги изменить:',
        '',
      ];

      programs.forEach((program, index) => {
        const pointer = index === cursor ? style.cyan('>') : ' ';
        const box = selected.has(program.id) ? style.green('[x]') : style.dim('[ ]');
        const name = index === cursor ? style.bold(program.name) : program.name;
        const detailWidth = Math.max(8, width - 8 - visibleLength(program.name));
        const detail = style.dim(truncate(program.detail || '', detailWidth));
        lines.push(`${pointer} ${box} ${name}  ${detail}`);
      });

      lines.push('');
      lines.push(error ? style.red(error) : style.dim('Обнаруженные программы отмечены по умолчанию.'));
      lines.push('');
      lines.push(style.dim('space — выбрать · a — все · enter — продолжить · q — выход'));
      lines.push(style.dim('Стрелки ↑/↓ — перемещение по списку.'));
      writeScreen(lines);
    };

    const cleanup = () => {
      process.stdin.removeListener('keypress', onKey);
      leaveRaw();
    };

    const finish = (value) => {
      cleanup();
      resolve(value);
    };

    const onKey = (str, key) => {
      if (key && key.ctrl && key.name === 'c') {
        cleanup();
        process.exit(130);
      }
      if (key && (key.name === 'escape' || key.name === 'q')) {
        finish(null);
        return;
      }
      if (key && key.name === 'up') {
        cursor = (cursor - 1 + programs.length) % programs.length;
      } else if (key && key.name === 'down') {
        cursor = (cursor + 1) % programs.length;
      } else if (isSpace(key)) {
        const id = programs[cursor].id;
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        error = '';
      } else if (key && key.name === 'a') {
        if (selected.size === programs.length) selected.clear();
        else programs.forEach((program) => selected.add(program.id));
        error = '';
      } else if (isEnter(key)) {
        if (selected.size === 0) {
          error = 'Выберите хотя бы одну программу.';
        } else {
          finish([...selected]);
          return;
        }
      } else if (key && key.name === 'home') {
        cursor = 0;
      } else if (key && key.name === 'end') {
        cursor = programs.length - 1;
      }
      render();
    };

    process.stdin.on('keypress', onKey);
    render();
  });
}

function visibleModels(group, showOld) {
  return showOld ? group.models : group.models.filter((model) => !model.isOld);
}

function computeColumnWidth(groups, terminalWidth) {
  let maxName = 0;
  for (const group of groups) {
    for (const model of group.models) {
      if (model.name.length > maxName) maxName = model.name.length;
    }
  }
  const desired = maxName + 6 + 6;
  const twoColumnCap = Math.max(26, Math.floor((terminalWidth - 2) / 2));
  return clamp(desired, 26, Math.min(38, twoColumnCap));
}

function modelLine(model, selected, cursor, width) {
  const pointer = cursor ? style.cyan('>') : ' ';
  const box = selected ? style.green('[x]') : style.dim('[ ]');
  const tags = modelTags(model)
    .map((tag) => {
      if (tag === 'R') return style.yellow('R');
      if (tag === 'V') return style.cyan('V');
      return style.gray('old');
    })
    .join(' ');
  const tagsWidth = tags ? visibleLength(tags) : 0;
  const nameWidth = Math.max(4, width - 6 - (tags ? tagsWidth + 1 : 0));
  let name = truncate(model.name, nameWidth);
  if (model.isOld) name = style.dim(name);
  else if (selected) name = style.bold(name);
  let line = `${pointer} ${box} ${name}`;
  if (tags) {
    const padding = Math.max(1, width - visibleLength(line) - tagsWidth);
    line += `${' '.repeat(padding)}${tags}`;
  }
  return padEndVisible(fitLine(line, width), width);
}

function columnLines(group, columnIndex, state, width, bodyHeight) {
  const filtered = visibleModels(group, state.showOld);
  const maxCursor = Math.max(0, filtered.length - 1);
  let cursor = clamp(state.cursors[columnIndex], 0, maxCursor);
  let scroll = clamp(state.scrolls[columnIndex], 0, Math.max(0, filtered.length - bodyHeight));

  if (cursor < scroll) scroll = cursor;
  if (cursor >= scroll + bodyHeight) scroll = cursor - bodyHeight + 1;
  scroll = clamp(scroll, 0, Math.max(0, filtered.length - bodyHeight));
  state.cursors[columnIndex] = cursor;
  state.scrolls[columnIndex] = scroll;

  const selectedInGroup = group.models.filter((model) => state.selected.has(model.id)).length;
  const marker = columnIndex === state.focus ? '▌' : '│';
  const titleText = truncate(`${marker} ${group.name}`, Math.max(8, width - 10));
  const title = columnIndex === state.focus ? style.bold(titleText) : titleText;
  const count = ` ${selectedInGroup}/${group.models.length}`;
  const header = padEndVisible(
    `${rgb(group.color, title)}${style.dim(count)}`,
    width,
  );

  const lines = [header, rgb(group.color, '─'.repeat(width))];

  for (let offset = 0; offset < bodyHeight; offset += 1) {
    const model = filtered[scroll + offset];
    if (!model) {
      lines.push(' '.repeat(width));
      continue;
    }
    lines.push(modelLine(
      model,
      state.selected.has(model.id),
      columnIndex === state.focus && scroll + offset === cursor,
      width,
    ));
  }

  return lines;
}

function runModelSelect(groups, initialSelected) {
  if (!groups.length) return new Set();
  if (!isInteractive()) return new Set(initialSelected);

  const selected = new Set(initialSelected);
  const cursors = groups.map((group) => {
    const index = group.models.findIndex((model) => selected.has(model.id));
    return index >= 0 ? index : 0;
  });
  const scrolls = groups.map(() => 0);
  let focus = groups.findIndex((group) => group.models.some((model) => selected.has(model.id)));
  if (focus < 0) focus = 0;
  let colOffset = 0;
  // Keep old models out of the way unless the current config already uses one.
  let showOld = groups.some((group) =>
    group.models.some((model) => model.isOld && selected.has(model.id)));
  let error = '';

  const state = {
    selected,
    cursors,
    scrolls,
    get focus() {
      return focus;
    },
    get showOld() {
      return showOld;
    },
  };

  enterRaw({ alternate: true });

  return new Promise((resolve) => {
    const layout = () => {
      const { columns, rows } = terminalSize();
      const colWidth = computeColumnWidth(groups, columns);
      const gap = 2;
      const visibleCols = clamp(
        Math.floor((columns + gap) / (colWidth + gap)),
        1,
        groups.length,
      );
      const bodyHeight = Math.max(2, rows - 9);
      return { columns, rows, colWidth, gap, visibleCols, bodyHeight };
    };

    const ensureVisible = () => {
      const { visibleCols } = layout();
      const maxOffset = Math.max(0, groups.length - visibleCols);
      if (focus < colOffset) colOffset = focus;
      if (focus >= colOffset + visibleCols) colOffset = focus - visibleCols + 1;
      colOffset = clamp(colOffset, 0, maxOffset);
    };

    const render = () => {
      ensureVisible();
      const { colWidth, gap, visibleCols, bodyHeight } = layout();
      const totalModels = groups.reduce((sum, group) => sum + group.models.length, 0);
      const visibleGroups = groups.slice(colOffset, colOffset + visibleCols);
      const columnsData = visibleGroups.map((group, index) =>
        columnLines(group, colOffset + index, state, colWidth, bodyHeight));

      const lines = [
        `${style.bold('chadAI Connect')} ${style.dim(`· моделей: ${totalModels} · выбрано: ${selected.size}`)}`,
        `${style.dim('Колонки по owned_by')} ${style.dim(`· колонка ${focus + 1}/${groups.length}`)}`,
        '',
      ];

      for (let row = 0; row < bodyHeight + 2; row += 1) {
        const cells = columnsData.map((column) => column[row] || ' '.repeat(colWidth));
        lines.push(cells.join(' '.repeat(gap)));
      }

      lines.push('');

      const currentGroup = groups[focus];
      const currentList = visibleModels(currentGroup, showOld);
      const currentCursor = clamp(cursors[focus], 0, Math.max(0, currentList.length - 1));
      const currentModel = currentList[currentCursor];
      const rawCost = currentModel && currentModel.raw ? currentModel.raw : null;
      const costText = rawCost && rawCost.input_cost_per_million_tokens != null
        ? ` · ${formatCost(rawCost.input_cost_per_million_tokens)}/${formatCost(rawCost.output_cost_per_million_tokens)}₽`
        : '';
      const detail = currentModel
        ? `${currentModel.name} · ${compactNumber(currentModel.meta.context)} ctx · ${compactNumber(currentModel.meta.output)} out${costText}` +
          `${effortLabel(currentModel)}` +
          `${currentModel.meta.vision ? ' · V' : ''}` +
          `${currentModel.isOld ? ' · old' : ''}`
        : 'нет модели';
      lines.push(style.dim(`Модель: ${detail}`));
      lines.push(style.dim('←/→ колонки · ↑/↓ модели · space выбрать · a все · o старые · enter применить · q выход'));

      const visibleNote = showOld ? '' : ` (из ${currentGroup.models.length})`;
      const position = currentModel
        ? `${currentGroup.name}: ${currentCursor + 1}/${currentList.length}${visibleNote}`
        : `${currentGroup.name}: пусто`;
      const oldState = showOld ? 'показаны' : 'скрыты';
      let hiddenSelected = 0;
      if (!showOld) {
        for (const group of groups) {
          for (const model of group.models) {
            if (model.isOld && selected.has(model.id)) hiddenSelected += 1;
          }
        }
      }
      const hiddenNote = hiddenSelected > 0 ? ` · скрыто выбранных старых: ${hiddenSelected}` : '';
      const footer = `Выбрано: ${selected.size} · ${position} · старые: ${oldState}${hiddenNote}`;
      lines.push(`${style.dim(footer)}${error ? ` · ${style.red(error)}` : ''}`);

      writeScreen(lines);
    };

    const cleanup = () => {
      process.stdin.removeListener('keypress', onKey);
      process.stdout.removeListener('resize', render);
      leaveRaw();
    };

    const finish = (value) => {
      cleanup();
      resolve(value);
    };

    const clampCursor = (index, delta) => {
      const list = visibleModels(groups[index], showOld);
      if (!list.length) return;
      cursors[index] = clamp(cursors[index] + delta, 0, list.length - 1);
    };

    const onKey = (str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') {
        cleanup();
        process.exit(130);
      }
      if (key.name === 'escape' || key.name === 'q') {
        finish(null);
        return;
      }
      if (key.name === 'left') {
        focus = (focus - 1 + groups.length) % groups.length;
        error = '';
      } else if (key.name === 'right') {
        focus = (focus + 1) % groups.length;
        error = '';
      } else if (key.name === 'up') {
        clampCursor(focus, -1);
        error = '';
      } else if (key.name === 'down') {
        clampCursor(focus, 1);
        error = '';
      } else if (key.name === 'pageup') {
        clampCursor(focus, -layout().bodyHeight);
        error = '';
      } else if (key.name === 'pagedown') {
        clampCursor(focus, layout().bodyHeight);
        error = '';
      } else if (key.name === 'home') {
        cursors[focus] = 0;
        error = '';
      } else if (key.name === 'end') {
        const list = visibleModels(groups[focus], showOld);
        cursors[focus] = Math.max(0, list.length - 1);
        error = '';
      } else if (isSpace(key)) {
        const list = visibleModels(groups[focus], showOld);
        const model = list[cursors[focus]];
        if (model) {
          if (selected.has(model.id)) selected.delete(model.id);
          else selected.add(model.id);
          error = '';
        }
      } else if (key.name === 'a') {
        const list = visibleModels(groups[focus], showOld);
        const allSelected = list.length > 0 && list.every((model) => selected.has(model.id));
        for (const model of list) {
          if (allSelected) selected.delete(model.id);
          else selected.add(model.id);
        }
        error = '';
      } else if (key.name === 'o') {
        showOld = !showOld;
        for (let i = 0; i < groups.length; i += 1) {
          const list = visibleModels(groups[i], showOld);
          cursors[i] = clamp(cursors[i], 0, Math.max(0, list.length - 1));
          scrolls[i] = 0;
        }
        error = '';
      } else if (isEnter(key)) {
        if (selected.size === 0) {
          error = 'Выберите хотя бы одну модель.';
        } else {
          finish(new Set(selected));
          return;
        }
      }
      render();
    };

    process.stdin.on('keypress', onKey);
    process.stdout.on('resize', render);
    render();
  });
}

function promptToken() {
  if (!isInteractive()) {
    throw new Error(
      `API ключ не задан. Получите его здесь: ${TOKEN_URL} — затем передайте через --token или CHADAI_API_KEY.`,
    );
  }

  enterRaw();
  process.stdout.write('\x1b[?25h');
  const prompt = 'API ключ chad AI: ';
  const hintText = '[ Enter ] — открыть в браузере';
  let token = '';

  return new Promise((resolve) => {
    const render = () => {
      const { columns } = terminalSize();
      const hint = token.length === 0 ? style.dim(hintText) : '';
      const line = `${prompt}${'*'.repeat(token.length)}${hint}`;
      process.stdout.write(`\r\x1b[2K${truncate(line, columns)}`);
      if (token.length === 0) {
        const available = Math.max(0, columns - visibleLength(prompt));
        const back = Math.min(visibleLength(hint), available);
        if (back > 0) process.stdout.write(`\x1b[${back}D`);
      }
    };

    const cleanup = () => {
      process.stdin.removeListener('keypress', onKey);
      leaveRaw();
    };

    const finish = (value) => {
      cleanup();
      process.stdout.write('\n');
      resolve(value);
    };

    const onKey = (str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') {
        cleanup();
        process.stdout.write('\n');
        process.exit(130);
      }
      if (key.name === 'escape') {
        finish(null);
        return;
      }
      if (isEnter(key)) {
        if (!token.trim()) {
          process.stdout.write(
            `\r\x1b[2K${style.yellow('API ключ пустой. Открываю страницу с API ключом:')} ${style.cyan(TOKEN_URL)}\n`,
          );
          openUrl(TOKEN_URL);
          render();
          return;
        }
        finish(token.trim());
        return;
      }
      if (key.name === 'backspace') {
        token = token.slice(0, -1);
        render();
        return;
      }
      if (key.ctrl || key.meta) return;
      if (key.name === 'return' || key.name === 'enter' || key.name === 'tab') return;
      if (str && !/[\x00-\x1f\x7f]/.test(str)) {
        token += str.replace(/[\r\n]/g, '');
        render();
      }
    };

    process.stdin.on('keypress', onKey);
    process.stdout.write(`\nAPI ключ можно получить здесь: ${style.cyan(TOKEN_URL)}\n`);
    process.stdout.write(style.dim('Нажмите «Создать ключ», введите любое имя (например, Harness) и сразу скопируйте ключ.\n'));
    process.stdout.write(style.dim('Посмотреть ключ снова не получится — при потере придётся создать новый.\n'));
    process.stdout.write(`\n${prompt}`);
    render();
  });
}

module.exports = {
  runProgramSelect,
  runModelSelect,
  promptToken,
  terminalSize,
  fitLine,
  computeColumnWidth,
  modelLine,
  columnLines,
  forceLeave: leaveRaw,
};