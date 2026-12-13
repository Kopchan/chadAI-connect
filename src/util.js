'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

function setColorEnabled(value) {
  // Kept for tests and for explicitly disabling colour in a TTY.
  colorEnabled = Boolean(value);
}

let colorEnabled = useColor;

function colorEnabledNow() {
  return colorEnabled;
}

function wrap(code, text) {
  return colorEnabledNow() ? `\x1b[${code}m${text}\x1b[0m` : String(text);
}

function rgb(hex, text) {
  if (!colorEnabledNow()) return String(text);
  const value = String(hex).replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
}

const style = {
  bold: (text) => wrap('1', text),
  dim: (text) => wrap('2', text),
  red: (text) => wrap('31', text),
  green: (text) => wrap('32', text),
  yellow: (text) => wrap('33', text),
  blue: (text) => wrap('34', text),
  magenta: (text) => wrap('35', text),
  cyan: (text) => wrap('36', text),
  gray: (text) => wrap('90', text),
  inverse: (text) => wrap('7', text),
  rgb,
};

function stripAnsi(text) {
  return String(text).replace(ANSI_RE, '');
}

function visibleLength(text) {
  return stripAnsi(text).length;
}

function truncate(text, width) {
  const value = String(text);
  if (width <= 0) return '';
  if (visibleLength(value) <= width) return value;
  if (width <= 1) return '…';
  return value.slice(0, width - 1) + '…';
}

function padEndVisible(text, width) {
  const value = String(text);
  const missing = width - visibleLength(value);
  return missing > 0 ? value + ' '.repeat(missing) : value;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function dirExists(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function readFileIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeFileWithBackup(file, content, { backup = true, kind = 'install' } = {}) {
  ensureDir(path.dirname(file));
  let backupPath = null;
  if (backup && fileExists(file)) {
    const suffix = kind === 'uninstall' ? 'before-chadai-uninstall' : 'before-chadai';
    backupPath = `${file}.${suffix}.bak`;
    fs.copyFileSync(file, backupPath);
  }
  fs.writeFileSync(file, content, 'utf8');
  if (process.platform !== 'win32' && fileExists(file)) {
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // Best effort: permissions are not the point of this tool.
    }
  }
  return { backupPath };
}

function stripBom(text) {
  return String(text).replace(/^\uFEFF/, '');
}

/**
 * Remove `//` and `/* *\/` comments from JSON while preserving strings.
 * This is only used to read JSONC; the file is written back as plain JSON.
 */
function stripJsonComments(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  const value = String(text);
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const next = value[i + 1];
    if (lineComment) {
      if (ch === '\n') {
        lineComment = false;
        out += ch;
      }
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  const value = String(text);
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < value.length && /\s/.test(value[j])) j += 1;
      if (value[j] === '}' || value[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function parseJsonLenient(text) {
  const cleaned = stripTrailingCommas(stripJsonComments(stripBom(text)));
  return JSON.parse(cleaned);
}

function displayPath(file) {
  const home = os.homedir();
  const resolved = path.resolve(file);
  const homeResolved = path.resolve(home);
  if (resolved === homeResolved) return '~';
  if (resolved.startsWith(homeResolved + path.sep)) {
    return `~${path.sep}${path.relative(homeResolved, resolved)}`;
  }
  return resolved;
}

function which(command) {
  const isWin = process.platform === 'win32';
  const result = spawnSync(isWin ? 'where.exe' : 'which', [command], {
    stdio: 'ignore',
    windowsHide: true,
  });
  return result.status === 0;
}

function isInteractive() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) &&
    !process.env.CHADAI_CONNECT_NO_TUI &&
    process.env.TERM !== 'dumb';
}

function setTerminalTitle(title) {
  if (!process.stdout.isTTY || process.env.TERM === 'dumb') return;
  const safe = String(title).replace(/[\x00-\x1f\x7f]/g, '');
  process.stdout.write(`\x1b]0;${safe}\x07`);
}

const TOKEN_URL = 'https://chadgpt.ru/profile/public-api';

function isWsl() {
  if (process.platform !== 'linux') return false;
  try {
    return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

function spawnDetached(command, args) {
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function openUrl(url) {
  if (process.platform === 'win32') {
    return spawnDetached('cmd', ['/c', 'start', '', url]);
  }
  if (process.platform === 'darwin') {
    return spawnDetached('open', [url]);
  }
  if (isWsl()) {
    if (which('cmd.exe')) return spawnDetached('cmd.exe', ['/c', 'start', '', url]);
    if (which('wslview')) return spawnDetached('wslview', [url]);
  }
  if (which('xdg-open')) return spawnDetached('xdg-open', [url]);
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  style,
  rgb,
  stripAnsi,
  visibleLength,
  truncate,
  padEndVisible,
  clamp,
  fileExists,
  dirExists,
  readFileIfExists,
  ensureDir,
  writeFileWithBackup,
  stripBom,
  stripJsonComments,
  stripTrailingCommas,
  parseJsonLenient,
  displayPath,
  which,
  isInteractive,
  setTerminalTitle,
  TOKEN_URL,
  openUrl,
  sleep,
  setColorEnabled,
  colorEnabled: colorEnabledNow,
};