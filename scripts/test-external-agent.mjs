#!/usr/bin/env node
/** External agent (claude / codebuddy) config, env priority, arg builder and S1 protection tests. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'baton-ext-agent-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const state = path.join(tmp, 'state');
const settingsFile = path.join(state, 'external-agent.json');

const envKeys = [
  'BATON_EXTERNAL_AGENT',
  'BATON_EXTERNAL_CLI',
  'BATON_EXTERNAL_SCOPE',
  'BATON_EXTERNAL_ALLOW_BYPASS',
  'PRO_EXTERNAL_AGENT',
  'PRO_EXTERNAL_CLI',
  'PRO_EXTERNAL_SCOPE',
  'PRO_EXTERNAL_ALLOW_BYPASS',
];

Object.assign(process.env, {
  PRO_STATE_DIR: state,
  BATON_STATE_DIR: state,
  ARGON_STATE_DIR: '',
  PRO_HARNESS: 'antigravity',
  BATON_NO_UPDATE_CHECK: '1',
  PRO_NO_UPDATE_CHECK: '1',
});

const {
  EXTERNAL_AGENT_CLI_CHOICES,
  EXTERNAL_AGENT_SCOPE_CHOICES,
  EXTERNAL_AGENT_MODEL_RE,
  DEFAULT_EXTERNAL_AGENT_SETTING,
  checkedExternalAgentSetting,
  readExternalAgentSetting,
  writeExternalAgentSetting,
  resolveExternalAgentConfig,
  buildExternalAgentSignature,
  externalAgentAppliesToRole,
  buildExternalAgentArgs,
  PROTECTED_STATE_FILES,
  isProtectedStateFile,
} = await import('./lib.mjs');

beforeEach(() => {
  for (const key of envKeys) delete process.env[key];
  fs.mkdirSync(state, { recursive: true });
  fs.rmSync(settingsFile, { force: true });
});

test('checkedExternalAgentSetting / read / write accept valid settings and reject invalid inputs', () => {
  assert.deepEqual(EXTERNAL_AGENT_CLI_CHOICES, ['claude', 'codebuddy']);
  assert.deepEqual(EXTERNAL_AGENT_SCOPE_CHOICES, ['all', 'self', 'research']);
  assert.deepEqual(DEFAULT_EXTERNAL_AGENT_SETTING, {
    enabled: false,
    cli: 'claude',
    scope: 'all',
    allowBypass: false,
    claudeModel: '',
    codebuddyModel: '',
  });
  assert.match('claude-sonnet-4-5', EXTERNAL_AGENT_MODEL_RE);
  assert.doesNotMatch('bad model;rm', EXTERNAL_AGENT_MODEL_RE);

  // Missing file returns defaults
  assert.deepEqual(readExternalAgentSetting(), DEFAULT_EXTERNAL_AGENT_SETTING);
  assert.equal(fs.existsSync(settingsFile), false);

  // Defaults on empty object
  assert.deepEqual(checkedExternalAgentSetting({}), DEFAULT_EXTERNAL_AGENT_SETTING);

  // Valid full object round-trips with normalization
  const saved = {
    enabled: true,
    cli: 'codebuddy',
    scope: 'self',
    allowBypass: true,
    claudeModel: 'claude-sonnet-4.5',
    codebuddyModel: 'deepseek-v3',
  };
  assert.deepEqual(writeExternalAgentSetting(saved), saved);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), saved);
  assert.deepEqual(readExternalAgentSetting(), saved);

  // Trim and lowercase cli/scope; trim models
  const normalized = checkedExternalAgentSetting({
    enabled: true,
    cli: ' CODEBUDDY ',
    scope: ' RESEARCH ',
    allowBypass: false,
    claudeModel: '  opus-4  ',
    codebuddyModel: '  ',
  });
  assert.deepEqual(normalized, {
    enabled: true,
    cli: 'codebuddy',
    scope: 'research',
    allowBypass: false,
    claudeModel: 'opus-4',
    codebuddyModel: '',
  });

  // Invalid inputs throw TypeError and leave persisted file untouched
  const original = fs.readFileSync(settingsFile, 'utf8');
  for (const bad of [
    null,
    [],
    'claude',
    123,
    { extra: true },
    { ...saved, extra: 1 },
    { ...saved, [Symbol('k')]: true },
    { ...saved, enabled: 'true' },
    { ...saved, enabled: 1 },
    { ...saved, allowBypass: 'yes' },
    { ...saved, allowBypass: 0 },
    { ...saved, cli: 'gemini' },
    { ...saved, cli: '' },
    { ...saved, scope: 'both' },
    { ...saved, scope: '' },
    { ...saved, claudeModel: 123 },
    { ...saved, claudeModel: 'bad model' },
    { ...saved, claudeModel: '-leading-dash' },
    { ...saved, claudeModel: 'a'.repeat(65) },
    { ...saved, codebuddyModel: 'model;injection' },
    { ...saved, codebuddyModel: {} },
  ]) {
    assert.throws(() => checkedExternalAgentSetting(bad), TypeError, JSON.stringify(bad));
    assert.throws(() => writeExternalAgentSetting(bad), TypeError, JSON.stringify(bad));
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), original);
  }

  // Damaged files fall back safely to defaults
  for (const damaged of ['{broken', 'null', '[]', '{"enabled":"yes"}', '{"cli":"unknown"}', '{"unknown":1}']) {
    fs.writeFileSync(settingsFile, damaged);
    assert.deepEqual(readExternalAgentSetting(), DEFAULT_EXTERNAL_AGENT_SETTING, damaged);
  }
});

test('resolveExternalAgentConfig applies BATON_EXTERNAL_* env overrides over persisted panel settings', () => {
  writeExternalAgentSetting({
    enabled: false,
    cli: 'claude',
    scope: 'all',
    allowBypass: false,
    claudeModel: 'claude-sonnet-4',
    codebuddyModel: 'glm-4.5',
  });

  const fromPanel = resolveExternalAgentConfig({});
  assert.equal(fromPanel.enabled, false);
  assert.equal(fromPanel.cli, 'claude');
  assert.equal(fromPanel.scope, 'all');
  assert.equal(fromPanel.allowBypass, false);
  assert.equal(fromPanel.claudeModel, 'claude-sonnet-4');
  assert.equal(fromPanel.codebuddyModel, 'glm-4.5');
  assert.equal(fromPanel.source, 'panel');
  assert.deepEqual(fromPanel.envOverrides, {});

  const fromEnv = resolveExternalAgentConfig({
    BATON_EXTERNAL_AGENT: '1',
    BATON_EXTERNAL_CLI: 'CODEBUDDY',
    BATON_EXTERNAL_SCOPE: 'research',
    BATON_EXTERNAL_ALLOW_BYPASS: 'true',
  });
  assert.equal(fromEnv.enabled, true);
  assert.equal(fromEnv.cli, 'codebuddy');
  assert.equal(fromEnv.scope, 'research');
  assert.equal(fromEnv.allowBypass, true);
  assert.equal(fromEnv.claudeModel, 'claude-sonnet-4');
  assert.equal(fromEnv.codebuddyModel, 'glm-4.5');
  assert.equal(fromEnv.source, 'env');
  assert.deepEqual(fromEnv.envOverrides, {
    enabled: 'BATON_EXTERNAL_AGENT',
    cli: 'BATON_EXTERNAL_CLI',
    scope: 'BATON_EXTERNAL_SCOPE',
    allowBypass: 'BATON_EXTERNAL_ALLOW_BYPASS',
  });

  // Explicit false/off disables even when panel is enabled
  writeExternalAgentSetting({ ...DEFAULT_EXTERNAL_AGENT_SETTING, enabled: true, allowBypass: true });
  const disabled = resolveExternalAgentConfig({
    BATON_EXTERNAL_AGENT: 'off',
    BATON_EXTERNAL_ALLOW_BYPASS: '0',
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.allowBypass, false);
  assert.equal(disabled.source, 'env');

  // Invalid env values are ignored and fall back to panel setting
  const ignored = resolveExternalAgentConfig({
    BATON_EXTERNAL_AGENT: 'maybe',
    BATON_EXTERNAL_CLI: 'other',
    BATON_EXTERNAL_SCOPE: 'none',
    BATON_EXTERNAL_ALLOW_BYPASS: 'perhaps',
  });
  assert.equal(ignored.enabled, true);
  assert.equal(ignored.cli, 'claude');
  assert.equal(ignored.scope, 'all');
  assert.equal(ignored.allowBypass, true);
  assert.equal(ignored.source, 'panel');
  assert.deepEqual(ignored.envOverrides, {});
});

test('externalAgentAppliesToRole covers enabled x scope x role matrix', () => {
  assert.equal(externalAgentAppliesToRole(null, 'self'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: false, scope: 'all' }, 'self'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: false, scope: 'all' }, 'research'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: false, scope: 'self' }, 'self'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: false, scope: 'research' }, 'research'), false);

  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'all' }, 'self'), true);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'all' }, 'research'), true);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'self' }, 'self'), true);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'self' }, 'research'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'research' }, 'research'), true);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'research' }, 'self'), false);

  // Unknown role never matches
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'all' }, 'other'), false);
  assert.equal(externalAgentAppliesToRole({ enabled: true, scope: 'all' }, ''), false);
});

test('buildExternalAgentArgs full matrix locks claude research to plan and handles codebuddy bypass safely', () => {
  // claude / research / allowBypass: false & true -> ALWAYS plan, no skip-permissions
  for (const allowBypass of [false, true]) {
    assert.deepEqual(
      buildExternalAgentArgs({ cli: 'claude', role: 'research', allowBypass }),
      ['-p', '--output-format', 'text', '--permission-mode', 'plan'],
    );
  }
  // codebuddy / research / allowBypass: false -> plan; true -> bypassPermissions -y (headless tool compat)
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codebuddy', role: 'research', allowBypass: false }),
    ['-p', '--output-format', 'text', '--permission-mode', 'plan'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codebuddy', role: 'research', allowBypass: true }),
    ['-p', '--output-format', 'text', '--permission-mode', 'bypassPermissions', '-y'],
  );

  // self / allowBypass: false -> acceptEdits
  for (const cli of ['claude', 'codebuddy']) {
    assert.deepEqual(
      buildExternalAgentArgs({ cli, role: 'self', allowBypass: false }),
      ['-p', '--output-format', 'text', '--permission-mode', 'acceptEdits'],
    );
  }

  // self / allowBypass: true -> bypassPermissions + CLI-specific flag
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'claude', role: 'self', allowBypass: true }),
    ['-p', '--output-format', 'text', '--permission-mode', 'bypassPermissions', '--dangerously-skip-permissions'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codebuddy', role: 'self', allowBypass: true }),
    ['-p', '--output-format', 'text', '--permission-mode', 'bypassPermissions', '-y'],
  );

  // --model and --max-turns combinations
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'claude', role: 'self', allowBypass: false, model: ' claude-sonnet-4 ', maxTurns: 12 }),
    ['-p', '--output-format', 'text', '--permission-mode', 'acceptEdits', '--model', 'claude-sonnet-4', '--max-turns', '12'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codebuddy', role: 'research', allowBypass: true, model: 'deepseek-v3', maxTurns: 100 }),
    ['-p', '--output-format', 'text', '--permission-mode', 'bypassPermissions', '-y', '--model', 'deepseek-v3', '--max-turns', '100'],
  );

  // Out-of-range or invalid maxTurns are omitted
  for (const badTurns of [0, -5, 101, 1.5, NaN, 'abc']) {
    assert.deepEqual(
      buildExternalAgentArgs({ cli: 'claude', role: 'self', allowBypass: false, maxTurns: badTurns }),
      ['-p', '--output-format', 'text', '--permission-mode', 'acceptEdits'],
    );
  }

  // Invalid cli / role / model throw TypeError
  assert.throws(() => buildExternalAgentArgs({ cli: 'gemini', role: 'self' }), TypeError);
  assert.throws(() => buildExternalAgentArgs({ cli: 'claude', role: 'admin' }), TypeError);
  assert.throws(() => buildExternalAgentArgs({ cli: 'claude', role: 'self', model: 'bad model' }), TypeError);
});

test('buildExternalAgentSignature detects changes across every config field', () => {
  assert.equal(buildExternalAgentSignature(null), 'off');
  assert.equal(buildExternalAgentSignature(undefined), 'off');

  const base = { ...DEFAULT_EXTERNAL_AGENT_SETTING };
  const baseSig = buildExternalAgentSignature(base);
  assert.equal(baseSig, '0|claude|all|0||');
  assert.equal(buildExternalAgentSignature({ ...base }), baseSig);

  const variants = [
    { ...base, enabled: true },
    { ...base, cli: 'codebuddy' },
    { ...base, scope: 'self' },
    { ...base, scope: 'research' },
    { ...base, allowBypass: true },
    { ...base, claudeModel: 'sonnet-4' },
    { ...base, codebuddyModel: 'glm-4' },
  ];
  const seen = new Set([baseSig]);
  for (const variant of variants) {
    const sig = buildExternalAgentSignature(variant);
    assert.equal(seen.has(sig), false, `expected unique signature for ${JSON.stringify(variant)}`);
    seen.add(sig);
  }
});

test('external-agent.json is listed in PROTECTED_STATE_FILES and matched by isProtectedStateFile', () => {
  assert.equal(PROTECTED_STATE_FILES.includes('external-agent.json'), true);
  assert.equal(isProtectedStateFile('external-agent.json'), true);
  assert.equal(isProtectedStateFile(path.join(state, 'external-agent.json')), true);
  assert.equal(isProtectedStateFile('C:\\Users\\demo\\.gemini\\EXTERNAL-AGENT.JSON'), true);
  assert.equal(isProtectedStateFile('not-external-agent.json'), false);
});
