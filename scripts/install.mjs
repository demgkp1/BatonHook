#!/usr/bin/env node
/** Copy only runtime files from the maintenance checkout; never write state. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR, runtimeEntries, readProjectFile, renderInstallReadme } from './runtime-files.mjs';
import { BRAND_NAME, PLUGIN_SLUG, LEGACY_PLUGIN_SLUG, readBatonEnv } from './env.mjs';

function sameFileContent(existing, next) {
  if (existing.equals(next)) return true;
  if (existing.includes(0) || next.includes(0)) return false;
  return existing.toString('utf8').replace(/\r\n/g, '\n') === next.toString('utf8').replace(/\r\n/g, '\n');
}

function lstatSafe(targetPath) {
  return fs.lstatSync(targetPath, { throwIfNoEntry: false });
}

function checkParents(target, file) {
  let current = target;
  for (const part of ['', ...file.split('/')]) {
    if (part) current = path.join(current, part);
    if (lstatSafe(current)?.isSymbolicLink()) {
      throw new Error(`Refusing to deploy through a symbolic link: ${current}`);
    }
  }
}

export function migrateLegacyAgyInstall(targetDir, { dryRun = false, pluginDataRoot } = {}) {
  const installDir = path.resolve(targetDir);
  const legacyDir = path.join(path.dirname(installDir), LEGACY_PLUGIN_SLUG);
  const base = {
    found: false,
    legacyDir,
    targetDir: installDir,
    migratedStateFiles: [],
    migratedPluginDataFiles: [],
    removed: false,
    dryRun,
  };
  if (path.relative(legacyDir, installDir) === '' || path.relative(path.resolve(ROOT_DIR), legacyDir) === '') {
    return { ...base, skippedReason: 'protected-path' };
  }
  const legacyStat = lstatSafe(legacyDir);
  if (!legacyStat) return base;
  if (legacyStat.isSymbolicLink() || !legacyStat.isDirectory()) {
    return { ...base, skippedReason: 'symlink-or-not-directory' };
  }
  if (lstatSafe(path.join(legacyDir, '.git'))) {
    return { ...base, skippedReason: 'git-checkout' };
  }
  const legacyManifestPath = path.join(legacyDir, 'plugin.json');
  const legacyManifestStat = lstatSafe(legacyManifestPath);
  if (!legacyManifestStat || legacyManifestStat.isSymbolicLink() || !legacyManifestStat.isFile()) {
    return { ...base, skippedReason: 'missing-manifest' };
  }
  let legacyManifest;
  try {
    legacyManifest = JSON.parse(fs.readFileSync(legacyManifestPath, 'utf8'));
  } catch {
    return { ...base, skippedReason: 'invalid-manifest' };
  }
  if (legacyManifest?.name !== LEGACY_PLUGIN_SLUG) {
    return { ...base, skippedReason: 'manifest-mismatch' };
  }

  const migratedStateFiles = [];
  const legacyStateDir = path.join(legacyDir, '.state');
  const legacyStateStat = lstatSafe(legacyStateDir);
  if (legacyStateStat && !legacyStateStat.isSymbolicLink() && legacyStateStat.isDirectory()) {
    const targetStateDir = path.join(installDir, '.state');
    checkParents(installDir, '.state');
    const walkState = (dir, prefix = '') => {
      for (const entry of fs.readdirSync(dir)) {
        const srcPath = path.join(dir, entry);
        const rel = prefix ? `${prefix}/${entry}` : entry;
        const st = lstatSafe(srcPath);
        if (!st || st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          walkState(srcPath, rel);
          continue;
        }
        if (!st.isFile()) continue;
        const dstPath = path.join(targetStateDir, ...rel.split('/'));
        checkParents(installDir, `.state/${rel}`);
        if (lstatSafe(dstPath)) continue;
        migratedStateFiles.push(rel);
        if (!dryRun) {
          fs.mkdirSync(path.dirname(dstPath), { recursive: true });
          fs.copyFileSync(srcPath, dstPath, fs.constants.COPYFILE_EXCL);
        }
      }
    };
    walkState(legacyStateDir);
  }

  const migratedPluginDataFiles = [];
  const dataRoot = pluginDataRoot
    ? path.resolve(pluginDataRoot)
    : path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data');
  const dataRootStat = lstatSafe(dataRoot);
  const legacyDataDir = path.join(dataRoot, LEGACY_PLUGIN_SLUG);
  const legacyDataStat = lstatSafe(legacyDataDir);
  const targetDataDir = path.join(dataRoot, PLUGIN_SLUG);
  const targetDataStat = lstatSafe(targetDataDir);
  if (
    (!dataRootStat || (!dataRootStat.isSymbolicLink() && dataRootStat.isDirectory())) &&
    legacyDataStat && !legacyDataStat.isSymbolicLink() && legacyDataStat.isDirectory() &&
    (!targetDataStat || (!targetDataStat.isSymbolicLink() && targetDataStat.isDirectory()))
  ) {
    for (const entry of fs.readdirSync(legacyDataDir)) {
      if (!entry.toLowerCase().endsWith('.json')) continue;
      const srcFile = path.join(legacyDataDir, entry);
      const st = lstatSafe(srcFile);
      if (!st || st.isSymbolicLink() || !st.isFile()) continue;
      const dstFile = path.join(targetDataDir, entry);
      if (lstatSafe(dstFile)) continue;
      migratedPluginDataFiles.push(entry);
      if (!dryRun) {
        fs.mkdirSync(targetDataDir, { recursive: true });
        fs.copyFileSync(srcFile, dstFile, fs.constants.COPYFILE_EXCL);
      }
    }
  }

  let removed = false;
  let removeError = null;
  if (!dryRun) {
    try {
      fs.rmSync(legacyDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      removed = true;
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
        removeError = err.code;
      } else {
        throw err;
      }
    }
  }

  return {
    found: true,
    legacyDir,
    targetDir: installDir,
    migratedStateFiles,
    migratedPluginDataFiles,
    removed,
    ...(removeError ? { removeError } : {}),
    dryRun,
  };
}

export function installRuntime(target, { platform = 'antigravity', dryRun = false } = {}) {
  const installDir = path.resolve(target);
  const sourceDir = path.resolve(ROOT_DIR);
  const name = JSON.parse(readProjectFile('plugin.json')).name;
  if (path.basename(installDir).toLowerCase() !== name.toLowerCase()) {
    throw new Error(`Target directory must be named ${name}`);
  }
  const rel = path.relative(sourceDir, installDir);
  const reverse = path.relative(installDir, sourceDir);
  if ((!rel.startsWith('..') && !path.isAbsolute(rel)) ||
      (!reverse.startsWith('..') && !path.isAbsolute(reverse))) {
    throw new Error('The install and maintenance directories must be separate');
  }
  if (fs.existsSync(path.join(installDir, '.git'))) {
    throw new Error('Target is a Git checkout; relocate the complete checkout before deploying runtime files');
  }
  const targetManifest = path.join(installDir, 'plugin.json');
  if (fs.existsSync(targetManifest) && JSON.parse(fs.readFileSync(targetManifest, 'utf8')).name !== name) {
    throw new Error('Target contains a different plugin');
  }
  const prepared = runtimeEntries({ platform }).map((entry) => {
    checkParents(installDir, entry.to);
    let content = readProjectFile(entry.from);
    if (entry.from === 'docs/INSTALL.md') {
      content = renderInstallReadme(content, { maintenanceDir: sourceDir, installDir });
    }
    return { ...entry, content, target: path.join(installDir, entry.to) };
  });
  let changed = 0;
  for (const file of prepared) {
    if (fs.existsSync(file.target) && sameFileContent(fs.readFileSync(file.target), file.content)) continue;
    changed += 1;
    if (dryRun) continue;
    fs.mkdirSync(path.dirname(file.target), { recursive: true });
    const temporary = `${file.target}.${process.pid}.${Math.random().toString(36).slice(2)}.install-tmp`;
    try {
      fs.writeFileSync(temporary, file.content, { flag: 'wx' });
      fs.renameSync(temporary, file.target);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
  const migration = platform === 'antigravity' ? migrateLegacyAgyInstall(installDir, { dryRun }) : null;
  return { source: sourceDir, target: installDir, platform, files: prepared.length,
    bytes: prepared.reduce((total, file) => total + file.content.length, 0), changed, dryRun,
    ...(migration ? { migration } : {}) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let target = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_SLUG);
  let platform = 'antigravity';
  let source = readBatonEnv('CODEX_MARKETPLACE_SOURCE') || 'git';
  let explicitSource = false;
  let dryRun = false;
  let explicitTarget=false, uninstall=false, register=true;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--target') { if (!args[i + 1]) throw new Error('--target requires a path'); target = args[++i]; explicitTarget=true; }
    else if (args[i] === '--platform') { if (!args[i + 1]) throw new Error('--platform requires a name'); platform = args[++i]; }
    else if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--uninstall') uninstall=true;
    else if (args[i] === '--no-register') register=false;
    else if (args[i] === '--local' || args[i] === '--git') {
      const next = args[i].slice(2);
      if (explicitSource && next !== source) throw new Error('Choose either --git or --local');
      source = next; explicitSource = true;
    }
    else throw new Error(`Unknown argument: ${args[i]}`);
  }
  if(platform === 'codex') {
    const {installCodex,uninstallCodex,MARKETPLACE_DIR}=await import('./codex-maintenance.mjs');
    if(!explicitTarget)target=MARKETPLACE_DIR;
    console.log(JSON.stringify(uninstall ? await uninstallCodex({target,dryRun}) : await installCodex({target,dryRun,register,source}),null,2));
  } else if(platform === 'cursor') {
    if(!register || explicitSource)throw new Error('These flags apply only to Codex');
    const {installCursor,cursorHome}=await import('../adapters/cursor/install.mjs');
    if(!explicitTarget)target=path.join(cursorHome(), PLUGIN_SLUG);
    console.log(JSON.stringify(await installCursor({target,dryRun,uninstall}),null,2));
  } else {
    if(uninstall || !register || explicitSource)throw new Error('These flags apply only to Codex');
    const result = installRuntime(target, { platform, dryRun });
    if (result.migration?.found) {
      const verb = dryRun ? 'Would migrate' : 'Migrated';
      const removeNote = dryRun
        ? 'would remove legacy directory'
        : result.migration.removed
          ? 'removed legacy directory'
          : `could not remove legacy directory (${result.migration.removeError || 'locked'}) — disable/close Antigravity and delete ${result.migration.legacyDir} manually`;
      console.error(`[${BRAND_NAME}] ${verb} legacy Antigravity installation from ${result.migration.legacyDir} (${result.migration.migratedStateFiles.length} state file(s), ${result.migration.migratedPluginDataFiles.length} plugin_data JSON file(s); ${removeNote}).`);
    }
    console.log(JSON.stringify(result, null, 2));
  }
}
