'use strict';

const os = require('node:os');
const path = require('node:path');
const {
  fileExists,
  dirExists,
  displayPath,
  which,
} = require('./util');

function expandHome(value) {
  if (!value) return value;
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function configHome() {
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

function openCodeCandidates() {
  const home = os.homedir();
  const xdg = configHome();
  const candidates = [];
  if (process.env.OPENCODE_CONFIG) candidates.push(expandHome(process.env.OPENCODE_CONFIG));
  if (process.env.OPENCODE_CONFIG_DIR) {
    const dir = expandHome(process.env.OPENCODE_CONFIG_DIR);
    candidates.push(path.join(dir, 'opencode.json'));
    candidates.push(path.join(dir, 'opencode.jsonc'));
  }
  candidates.push(path.join(xdg, 'opencode', 'opencode.json'));
  candidates.push(path.join(xdg, 'opencode', 'opencode.jsonc'));
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'opencode', 'opencode.json'));
    candidates.push(path.join(process.env.APPDATA, 'opencode', 'opencode.jsonc'));
  }
  candidates.push(path.join(home, '.opencode', 'opencode.json'));
  candidates.push(path.join(home, '.opencode', 'opencode.jsonc'));
  candidates.push(path.join(process.cwd(), 'opencode.json'));
  candidates.push(path.join(process.cwd(), 'opencode.jsonc'));
  return [...new Set(candidates.map((value) => path.resolve(value)))];
}

function getOpenCodeInfo() {
  const explicitFile = process.env.OPENCODE_CONFIG
    ? path.resolve(expandHome(process.env.OPENCODE_CONFIG))
    : null;
  const explicitDir = process.env.OPENCODE_CONFIG_DIR
    ? path.resolve(expandHome(process.env.OPENCODE_CONFIG_DIR))
    : null;
  const candidates = openCodeCandidates();
  const existing = candidates.find((candidate) => fileExists(candidate));
  const fallback = path.join(configHome(), 'opencode', 'opencode.json');

  let configPath;
  if (explicitFile) {
    configPath = explicitFile;
  } else if (explicitDir) {
    const json = path.join(explicitDir, 'opencode.json');
    const jsonc = path.join(explicitDir, 'opencode.jsonc');
    configPath = fileExists(json) || !fileExists(jsonc) ? json : jsonc;
  } else {
    configPath = existing || path.resolve(fallback);
  }

  const configDir = path.dirname(configPath);
  const detected = Boolean(explicitFile) ||
    Boolean(explicitDir) ||
    Boolean(existing) ||
    dirExists(configDir) ||
    which('opencode');

  return {
    id: 'opencode',
    name: 'OpenCode',
    configPath,
    configDir,
    exists: fileExists(configPath),
    detected,
    detail: displayPath(configPath),
  };
}

function getDshProfiles(home) {
  const profilesDir = path.join(home, 'profiles');
  if (!dirExists(profilesDir)) return [];
  const result = [];
  let entries = [];
  try {
    entries = require('node:fs').readdirSync(profilesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(profilesDir, entry.name);
    const patchPath = path.join(dir, 'cordis.patch.yml');
    const rootPath = path.join(dir, 'cordis.yml');
    const packagePath = path.join(dir, 'package.json');
    if (!fileExists(patchPath) && !fileExists(rootPath) && !fileExists(packagePath)) continue;
    result.push({
      name: entry.name,
      dir,
      patchPath,
      rootPath,
      packagePath,
      hasPatch: fileExists(patchPath),
    });
  }
  result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

function getDshInfo() {
  const home = path.resolve(expandHome(process.env.DSH_HOME || path.join(os.homedir(), '.dsh')));
  const profiles = getDshProfiles(home);
  const homePatchPath = path.join(home, 'cordis.patch.yml');
  const credentialsPath = path.join(home, '.credentials.yaml');
  const desktopInstall = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness')
    : '';
  const detected = dirExists(home) ||
    which('dsh') ||
    Boolean(desktopInstall && dirExists(desktopInstall));

  return {
    id: 'dsh',
    name: 'DeepSeek Harness',
    home,
    profiles,
    homePatchPath,
    credentialsPath,
    exists: dirExists(home),
    detected,
    detail: profiles.length
      ? `${displayPath(home)} · профили: ${profiles.map((profile) => profile.name).join(', ')}`
      : displayPath(home),
  };
}

function detectHarnesses() {
  const result = [];
  const opencode = getOpenCodeInfo();
  if (opencode.detected) result.push(opencode);
  const dsh = getDshInfo();
  if (dsh.detected) result.push(dsh);
  return result;
}

module.exports = {
  configHome,
  openCodeCandidates,
  getOpenCodeInfo,
  getDshProfiles,
  getDshInfo,
  detectHarnesses,
};