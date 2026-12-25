#!/usr/bin/env node
/** External agent (7 backends incl. local) config, env priority, arg/env builder, URL validation and S1 protection tests. */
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
  'BATON_LOCAL_BASE_URL',
  'BATON_LOCAL_MODEL',
  'BATON_LOCAL_MAX_CONCURRENCY',
  'BATON_LOCAL_CONTEXT_TOKENS',
  'BATON_LOCAL_STRIP_THINKING',
  'BATON_CLAUDE_BASE_URL',
  'BATON_CODEX_BASE_URL',
  'BATON_QWEN_BASE_URL',
  'PRO_EXTERNAL_AGENT',
  'PRO_EXTERNAL_CLI',
  'PRO_EXTERNAL_SCOPE',
  'PRO_EXTERNAL_ALLOW_BYPASS',
  'PRO_LOCAL_BASE_URL',
  'PRO_LOCAL_MODEL',
  'PRO_LOCAL_MAX_CONCURRENCY',
  'PRO_LOCAL_CONTEXT_TOKENS',
  'PRO_LOCAL_STRIP_THINKING',
  'PRO_CLAUDE_BASE_URL',
  'PRO_CODEX_BASE_URL',
  'PRO_QWEN_BASE_URL',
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
  EXTERNAL_AGENT_LOCAL_PRESETS,
  EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES,
  EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES,
  EXTERNAL_AGENT_BASE_URL_CLIS,
  DEFAULT_EXTERNAL_AGENT_SETTING,
  checkedBaseUrl,
  checkedExternalAgentSetting,
  readExternalAgentSetting,
  writeExternalAgentSetting,
  resolveExternalAgentConfig,
  buildExternalAgentSignature,
  externalAgentAppliesToRole,
  getExternalAgentPromptMode,
  buildExternalAgentEnv,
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
  assert.deepEqual(EXTERNAL_AGENT_CLI_CHOICES, ['claude', 'codebuddy', 'codex', 'gemini', 'qwen', 'opencode', 'local']);
  assert.deepEqual(EXTERNAL_AGENT_SCOPE_CHOICES, ['all', 'self', 'research']);
  assert.deepEqual(EXTERNAL_AGENT_BASE_URL_CLIS, ['claude', 'codex', 'qwen', 'local']);
  assert.deepEqual(EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES, [1, 2, 4]);
  assert.deepEqual(EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES, [16384, 32768, 65536, 131072]);
  assert.equal(EXTERNAL_AGENT_LOCAL_PRESETS.ollama, 'http://127.0.0.1:11434');
  assert.deepEqual(DEFAULT_EXTERNAL_AGENT_SETTING, {
    enabled: false,
    cli: 'claude',
    scope: 'all',
    allowBypass: false,
    claudeModel: '',
    codebuddyModel: '',
    codexModel: '',
    geminiModel: '',
    qwenModel: '',
    opencodeModel: '',
    localModel: '',
    claudeBaseUrl: '',
    codexBaseUrl: '',
    qwenBaseUrl: '',
    localBaseUrl: 'http://127.0.0.1:8080',
    localMaxConcurrency: 1,
    localContextTokens: 32768,
    localStripThinking: true,
  });
  assert.match('claude-sonnet-4-5', EXTERNAL_AGENT_MODEL_RE);
  assert.match('qwen2.5-coder:32b', EXTERNAL_AGENT_MODEL_RE);
  assert.match('openai/gpt-5-codex', EXTERNAL_AGENT_MODEL_RE);
  assert.doesNotMatch('bad model;rm', EXTERNAL_AGENT_MODEL_RE);

  // Missing file returns defaults
  assert.deepEqual(readExternalAgentSetting(), DEFAULT_EXTERNAL_AGENT_SETTING);
  assert.equal(fs.existsSync(settingsFile), false);

  // Defaults on empty object
  assert.deepEqual(checkedExternalAgentSetting({}), DEFAULT_EXTERNAL_AGENT_SETTING);

  // Valid full object round-trips with normalization
  const saved = {
    ...DEFAULT_EXTERNAL_AGENT_SETTING,
    enabled: true,
    cli: 'codebuddy',
    scope: 'self',
    allowBypass: true,
    claudeModel: 'claude-sonnet-4.5',
    codebuddyModel: 'deepseek-v3',
    codexModel: 'gpt-5-codex',
    geminiModel: 'gemini-2.5-pro',
    qwenModel: 'qwen3-coder',
    opencodeModel: 'anthropic/claude-sonnet-4',
    localModel: 'qwen2.5-coder:32b',
    claudeBaseUrl: 'http://127.0.0.1:8080',
    codexBaseUrl: 'http://127.0.0.1:11434',
    qwenBaseUrl: 'https://dashscope.example.com',
    localBaseUrl: 'http://127.0.0.1:1234',
    localMaxConcurrency: 2,
    localContextTokens: 65536,
    localStripThinking: false,
  };
  assert.deepEqual(writeExternalAgentSetting(saved), saved);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), saved);
  assert.deepEqual(readExternalAgentSetting(), saved);

  // Trim and lowercase cli/scope; trim models and strip trailing /v1 on base URLs
  const normalized = checkedExternalAgentSetting({
    enabled: true,
    cli: ' LOCAL ',
    scope: ' RESEARCH ',
    allowBypass: false,
    claudeModel: '  opus-4  ',
    codebuddyModel: '  ',
    localModel: '  qwen3:30b  ',
    localBaseUrl: '  http://127.0.0.1:11434/v1/  ',
  });
  assert.deepEqual(normalized, {
    ...DEFAULT_EXTERNAL_AGENT_SETTING,
    enabled: true,
    cli: 'local',
    scope: 'research',
    allowBypass: false,
    claudeModel: 'opus-4',
    codebuddyModel: '',
    localModel: 'qwen3:30b',
    localBaseUrl: 'http://127.0.0.1:11434',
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
    { ...saved, cli: 'unknown-cli' },
    { ...saved, cli: '' },
    { ...saved, scope: 'both' },
    { ...saved, scope: '' },
    { ...saved, claudeModel: 123 },
    { ...saved, claudeModel: 'bad model' },
    { ...saved, claudeModel: '-leading-dash' },
    { ...saved, claudeModel: 'a'.repeat(129) },
    { ...saved, codebuddyModel: 'model;injection' },
    { ...saved, codebuddyModel: {} },
    { ...saved, localBaseUrl: 'ftp://127.0.0.1:8080' },
    { ...saved, localBaseUrl: 'http://user:pass@127.0.0.1:8080' },
    { ...saved, localBaseUrl: 'http://127.0.0.1:8080?x=1' },
    { ...saved, claudeBaseUrl: 'not-a-url' },
    { ...saved, localMaxConcurrency: 3 },
    { ...saved, localMaxConcurrency: '2' },
    { ...saved, localContextTokens: 4096 },
    { ...saved, localContextTokens: '32768' },
    { ...saved, localStripThinking: 'yes' },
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
  assert.throws(() => buildExternalAgentArgs({ cli: 'unknown-cli', role: 'self' }), TypeError);
  assert.throws(() => buildExternalAgentArgs({ cli: 'claude', role: 'admin' }), TypeError);
  assert.throws(() => buildExternalAgentArgs({ cli: 'claude', role: 'self', model: 'bad model' }), TypeError);
});

test('buildExternalAgentArgs covers codex, gemini, qwen, opencode, and local across roles/bypass/model', () => {
  // codex
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codex', role: 'research', allowBypass: false }),
    ['exec', '-', '--sandbox', 'read-only', '--ask-for-approval', 'never'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codex', role: 'research', allowBypass: true, model: 'o4-mini' }),
    ['exec', '-', '--sandbox', 'read-only', '--ask-for-approval', 'never', '--model', 'o4-mini'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codex', role: 'self', allowBypass: false }),
    ['exec', '-', '--sandbox', 'workspace-write', '--ask-for-approval', 'never'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'codex', role: 'self', allowBypass: true, model: 'gpt-5-codex' }),
    ['exec', '-', '--sandbox', 'danger-full-access', '--ask-for-approval', 'never', '--model', 'gpt-5-codex'],
  );

  // gemini
  const stdinHint = 'Follow the complete task instructions provided on stdin.';
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'gemini', role: 'research', allowBypass: true }),
    ['-p', stdinHint, '--approval-mode', 'plan'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'gemini', role: 'self', allowBypass: false }),
    ['-p', stdinHint, '--approval-mode', 'auto_edit'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'gemini', role: 'self', allowBypass: true, model: 'gemini-2.5-pro' }),
    ['-p', stdinHint, '--approval-mode', 'yolo', '--model', 'gemini-2.5-pro'],
  );

  // qwen
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'qwen', role: 'research', allowBypass: true }),
    ['-p', stdinHint, '--approval-mode', 'plan'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'qwen', role: 'self', allowBypass: false }),
    ['-p', stdinHint, '--approval-mode', 'auto-edit'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'qwen', role: 'self', allowBypass: true, model: 'qwen3-coder' }),
    ['-p', stdinHint, '--approval-mode', 'yolo', '--model', 'qwen3-coder'],
  );

  // opencode
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'opencode', role: 'research', allowBypass: true }),
    ['run', '--agent', 'plan'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'opencode', role: 'self', allowBypass: false }),
    ['run', '--agent', 'build'],
  );
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'opencode', role: 'self', allowBypass: true, model: 'anthropic/claude-sonnet-4' }),
    ['run', '--agent', 'build', '--auto', '--model', 'anthropic/claude-sonnet-4'],
  );

  // local (handled in-process; returns empty argv)
  assert.deepEqual(buildExternalAgentArgs({ cli: 'local', role: 'research', allowBypass: false }), []);
  assert.deepEqual(
    buildExternalAgentArgs({ cli: 'local', role: 'self', allowBypass: true, model: 'qwen2.5-coder:32b', maxTurns: 15 }),
    [],
  );
});

test('getExternalAgentPromptMode, checkedBaseUrl, and buildExternalAgentEnv handle all backends safely', () => {
  assert.equal(getExternalAgentPromptMode('local'), 'local');
  assert.equal(getExternalAgentPromptMode('opencode'), 'arg');
  for (const cli of ['claude', 'codebuddy', 'codex', 'gemini', 'qwen']) {
    assert.equal(getExternalAgentPromptMode(cli), 'stdin', cli);
  }

  // checkedBaseUrl normalization and validation
  assert.deepEqual(checkedBaseUrl('', { allowEmpty: true }), { ok: true, value: '', error: '' });
  assert.equal(checkedBaseUrl('', { allowEmpty: false }).ok, false);
  assert.deepEqual(checkedBaseUrl(' http://127.0.0.1:8080/v1/ '), { ok: true, value: 'http://127.0.0.1:8080', error: '' });
  assert.deepEqual(checkedBaseUrl('https://api.example.com/proxy/v1'), { ok: true, value: 'https://api.example.com/proxy', error: '' });
  for (const invalidUrl of [
    123,
    'ftp://127.0.0.1:8080',
    'javascript:alert(1)',
    'http://user:pass@127.0.0.1:8080',
    'http://127.0.0.1:8080?key=1',
    'http://127.0.0.1:8080#frag',
    'http://127.0.0.1:8080/has space',
    'http://127.0.0.1:8080/\n',
  ]) {
    assert.equal(checkedBaseUrl(invalidUrl, { allowEmpty: false }).ok, false, String(invalidUrl));
  }

  // buildExternalAgentEnv: loopback auto-populates placeholder key, non-loopback never does
  const claudeLocalEnv = buildExternalAgentEnv({ claudeBaseUrl: 'http://127.0.0.1:8080' }, 'claude', {});
  assert.equal(claudeLocalEnv.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8080');
  assert.equal(claudeLocalEnv.ANTHROPIC_API_KEY, 'local');

  const claudePreserveKey = buildExternalAgentEnv(
    { claudeBaseUrl: 'http://localhost:8080' },
    'claude',
    { ANTHROPIC_API_KEY: 'sk-real-key' },
  );
  assert.equal(claudePreserveKey.ANTHROPIC_API_KEY, 'sk-real-key');

  const claudeRemoteEnv = buildExternalAgentEnv({ claudeBaseUrl: 'https://proxy.example.com' }, 'claude', {});
  assert.equal(claudeRemoteEnv.ANTHROPIC_BASE_URL, 'https://proxy.example.com');
  assert.equal(claudeRemoteEnv.ANTHROPIC_API_KEY, undefined);

  const codexLocalEnv = buildExternalAgentEnv({ codexBaseUrl: 'http://127.0.0.1:11434' }, 'codex', {});
  assert.equal(codexLocalEnv.OPENAI_BASE_URL, 'http://127.0.0.1:11434/v1');
  assert.equal(codexLocalEnv.OPENAI_API_KEY, 'local');

  const qwenRemoteEnv = buildExternalAgentEnv({ qwenBaseUrl: 'https://dashscope.example.com/v1' }, 'qwen', {});
  assert.equal(qwenRemoteEnv.OPENAI_BASE_URL, 'https://dashscope.example.com/v1');
  assert.equal(qwenRemoteEnv.OPENAI_API_KEY, undefined);
});

test('buildExternalAgentSignature detects changes deterministically across all 18 config fields', () => {
  assert.equal(buildExternalAgentSignature(null), 'off');
  assert.equal(buildExternalAgentSignature(undefined), 'off');

  const base = { ...DEFAULT_EXTERNAL_AGENT_SETTING };
  const baseSig = buildExternalAgentSignature(base);
  assert.equal(typeof baseSig, 'string');
  assert.ok(baseSig.length > 0 && baseSig !== 'off');
  assert.equal(buildExternalAgentSignature({ ...base }), baseSig);

  const variants = [
    { ...base, enabled: true },
    { ...base, cli: 'codebuddy' },
    { ...base, cli: 'local' },
    { ...base, scope: 'self' },
    { ...base, scope: 'research' },
    { ...base, allowBypass: true },
    { ...base, claudeModel: 'sonnet-4' },
    { ...base, codebuddyModel: 'glm-4' },
    { ...base, codexModel: 'gpt-5-codex' },
    { ...base, geminiModel: 'gemini-2.5-pro' },
    { ...base, qwenModel: 'qwen3-coder' },
    { ...base, opencodeModel: 'anthropic/claude-sonnet-4' },
    { ...base, localModel: 'qwen2.5-coder:32b' },
    { ...base, claudeBaseUrl: 'http://127.0.0.1:8081' },
    { ...base, codexBaseUrl: 'http://127.0.0.1:11434' },
    { ...base, qwenBaseUrl: 'https://dashscope.example.com' },
    { ...base, localBaseUrl: 'http://127.0.0.1:1234' },
    { ...base, localMaxConcurrency: 2 },
    { ...base, localContextTokens: 65536 },
    { ...base, localStripThinking: false },
  ];
  const seen = new Set([baseSig]);
  for (const variant of variants) {
    const sig = buildExternalAgentSignature(variant);
    assert.equal(buildExternalAgentSignature({ ...variant }), sig);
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
