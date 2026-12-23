#!/usr/bin/env node
/**
 * Targeted tests for Helium recognition/pricing, per-role subagent routing,
 * two-level PostToolUse + guard-subagent self-healing fallback, and S1 protection.
 */
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'baton-helium-routing-'));
const STATE = path.join(TMP, 'state');
const WORKSPACE = path.join(TMP, 'workspace');
fs.mkdirSync(STATE, { recursive: true });
fs.mkdirSync(WORKSPACE, { recursive: true });

const ROUTING_ENV_KEYS = [
  'BATON_RESEARCH_MODEL',
  'BATON_SELF_MODEL',
  'BATON_WORKER_MODEL',
  'BATON_HYDROGEN_ID',
  'BATON_NATIVE_ORCHESTRATOR',
  'BATON_ORCHESTRATOR_MODE',
  'BATON_TASK_TIER',
  'PRO_RESEARCH_MODEL',
  'PRO_SELF_MODEL',
  'PRO_WORKER_MODEL',
  'PRO_HYDROGEN_ID',
  'PRO_NATIVE_ORCHESTRATOR',
  'PRO_ORCHESTRATOR_MODE',
  'PRO_TASK_TIER',
];

function clearRoutingEnv() {
  for (const key of ROUTING_ENV_KEYS) delete process.env[key];
}

clearRoutingEnv();
Object.assign(process.env, {
  BATON_STATE_DIR: STATE,
  PRO_STATE_DIR: STATE,
  ARGON_STATE_DIR: '',
  BATON_HARNESS: 'antigravity',
  PRO_HARNESS: 'antigravity',
  BATON_MODE: 'enforce',
  PRO_MODE: 'enforce',
  BATON_NO_UPDATE_CHECK: '1',
  PRO_NO_UPDATE_CHECK: '1',
  BATON_TEST: '',
  PRO_TEST: '',
  ARGON_TEST: '',
});

const lib = await import('./lib.mjs');
const report = await import('./report.mjs');

const mainTranscript = path.join(TMP, 'main.jsonl');
fs.writeFileSync(
  mainTranscript,
  Array.from({ length: 6 }, (_, i) =>
    JSON.stringify({ source: i === 0 ? 'USER_EXPLICIT' : 'MODEL', content: 'work', step_index: i }),
  ).join('\n') + '\n',
);

const base = (id, extra = {}) => ({
  conversationId: id,
  modelName: 'gemini-4-neon-high',
  transcriptPath: mainTranscript,
  workspacePaths: [WORKSPACE],
  lastUserInput: 'run bounded task',
  ...extra,
});

function hookRaw(script, payload, env = {}) {
  const result = cp.spawnSync(process.execPath, [path.join(ROOT, 'scripts', script)], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    cwd: ROOT,
    timeout: 15000,
    windowsHide: true,
    env: { ...process.env, ...env },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${script} failed: ${result.stderr}`);
  return { stdout: result.stdout, json: JSON.parse(result.stdout) };
}

const hook = (script, payload, env = {}) => hookRaw(script, payload, env).json;

function resetRoutingState() {
  clearRoutingEnv();
  fs.rmSync(lib.SUBAGENT_ROUTING_FILE, { force: true });
  fs.rmSync(lib.PANEL_SETTINGS_FILE, { force: true });
  fs.rmSync(lib.CAPABILITIES_FILE, { force: true });
}

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    resetRoutingState();
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error.stack}`);
  }
}

try {
  await test('1. Helium recognition, flash-main-relaxed capability strategy, and pricing table', () => {
    const heliumModels = [
      'gemini-helium',
      'gemini-helium-low',
      'gemini-helium-medium',
      'gemini-helium-high',
      'gemini-helium-xhigh',
      'gemini-4-helium-high',
      'Gemini Helium (High)',
    ];

    assert.ok(lib.HELIUM_MODEL_RE instanceof RegExp);
    assert.ok(report.MODEL_UNIT_PRICE && typeof report.MODEL_UNIT_PRICE === 'object');

    // Seed capabilities cache so detectModelCapabilities / readCapabilities stays deterministic offline.
    fs.writeFileSync(
      lib.CAPABILITIES_FILE,
      JSON.stringify({ detectedAt: Date.now(), agyPpid: process.ppid, hasHydrogen: true, cliProbeSucceeded: true }),
    );

    for (const modelName of heliumModels) {
      assert.equal(lib.isHeliumModel(modelName), true, `Expected isHeliumModel(${modelName}) === true`);
      assert.equal(lib.isLightMainModel({ modelName }), true, `Expected isLightMainModel(${modelName}) === true`);

      const payload = { conversationId: 'cap-helium', modelName, _harness: 'antigravity' };
      assert.equal(lib.readCapabilities(payload).strategy, 'flash-main-relaxed', `readCapabilities strategy for ${modelName}`);
      assert.equal(
        lib.detectModelCapabilities(payload).strategy,
        'flash-main-relaxed',
        `detectModelCapabilities strategy for ${modelName}`,
      );
      assert.equal(report.modelUnitPrice(modelName), 1.0, `Expected modelUnitPrice(${modelName}) === 1.0`);
    }

    for (const nonHelium of ['gemini-4-neon-high', 'gemini-4-hydrogen-high', 'flash', '', null]) {
      assert.equal(lib.isHeliumModel(nonHelium), false, `Expected isHeliumModel(${String(nonHelium)}) === false`);
    }
    assert.equal(lib.isLightMainModel({ modelName: 'gemini-4-neon-high' }), false);

    assert.equal(report.modelUnitPrice('gemini-4-hydrogen-high'), 1.0);
    assert.equal(report.modelUnitPrice('flash_lite'), 0.5);
    assert.equal(report.modelUnitPrice('gemini-4-neon-high'), 3.0);
  });

  await test('2. Per-role routing, legacy worker-settings.json compatibility, env priority, and slug validation', () => {
    // Independent role routing in subagent-routing.json
    const saved = lib.writeSubagentRouting({
      researchModel: 'gemini-helium-medium',
      workerModel: 'gemini-helium-high',
    });
    assert.deepEqual(saved, {
      researchModel: 'gemini-helium-medium',
      workerModel: 'gemini-helium-high',
    });
    assert.deepEqual(lib.readSubagentRouting(), saved);

    // Priority: BATON_RESEARCH_MODEL / BATON_SELF_MODEL > BATON_WORKER_MODEL > subagent-routing.json > worker-settings.json > auto
    const neonPayload = { modelName: 'gemini-4-neon-high', _harness: 'antigravity' };
    assert.deepEqual(lib.resolveAgySubagentTarget('research', neonPayload, {}), {
      model: 'gemini-helium-medium',
      isCustom: true,
      source: 'panel',
    });
    assert.deepEqual(lib.resolveAgySubagentTarget('self', neonPayload, {}), {
      model: 'gemini-helium-high',
      isCustom: true,
      source: 'panel',
    });

    assert.deepEqual(
      lib.resolveAgySubagentTarget('research', neonPayload, { BATON_WORKER_MODEL: 'flash_lite' }),
      { model: 'flash_lite', isCustom: false, source: 'env' },
    );
    assert.deepEqual(
      lib.resolveAgySubagentTarget('self', neonPayload, { BATON_WORKER_MODEL: 'gemini-4-hydrogen-high' }),
      { model: 'gemini-4-hydrogen-high', isCustom: true, source: 'env' },
    );
    assert.deepEqual(
      lib.resolveAgySubagentTarget('research', neonPayload, {
        BATON_WORKER_MODEL: 'flash_lite',
        BATON_RESEARCH_MODEL: 'gemini-helium-low',
      }),
      { model: 'gemini-helium-low', isCustom: true, source: 'env' },
    );
    assert.deepEqual(
      lib.resolveAgySubagentTarget('self', neonPayload, {
        BATON_WORKER_MODEL: 'flash_lite',
        BATON_SELF_MODEL: 'gemini-helium-xhigh',
      }),
      { model: 'gemini-helium-xhigh', isCustom: true, source: 'env' },
    );

    // Remove subagent-routing.json -> legacy worker-settings.json read-only echo compatibility
    fs.rmSync(lib.SUBAGENT_ROUTING_FILE, { force: true });
    lib.writePanelSettings({ model: 'flash_lite' });
    const legacyBefore = fs.readFileSync(lib.PANEL_SETTINGS_FILE, 'utf8');
    assert.deepEqual(lib.readSubagentRouting(), {
      researchModel: 'flash_lite',
      workerModel: 'flash_lite',
    });
    assert.equal(fs.existsSync(lib.SUBAGENT_ROUTING_FILE), false);
    assert.equal(fs.readFileSync(lib.PANEL_SETTINGS_FILE, 'utf8'), legacyBefore);
    assert.deepEqual(lib.resolveAgySubagentTarget('research', neonPayload, {}), {
      model: 'flash_lite',
      isCustom: false,
      source: 'panel',
    });

    // Fallback to auto when neither routing nor legacy sets a non-auto model
    lib.writePanelSettings({ model: 'auto' });
    assert.deepEqual(lib.resolveAgySubagentTarget('research', neonPayload, {}), {
      model: 'flash',
      isCustom: false,
      source: 'auto',
    });

    // Custom slug format validation
    assert.ok(lib.CUSTOM_MODEL_SLUG_RE instanceof RegExp);
    for (const valid of ['gemini-helium-medium', 'gemini-helium-high', 'custom_model.v1', 'a'.repeat(64)]) {
      assert.equal(lib.isValidSubagentModelValue(valid), true, valid);
      assert.equal(lib.isCustomSubagentModel(valid), true, valid);
    }
    for (const std of ['auto', 'flash_lite', 'flash', 'pro', 'inherit']) {
      assert.equal(lib.isValidSubagentModelValue(std), true, std);
      assert.equal(lib.isCustomSubagentModel(std), false, std);
    }
    for (const invalid of ['bad model', 'gemini helium', 'a', 'bad;rm', 'foo/bar', '@bad', '', 'a'.repeat(65), null, 123]) {
      assert.equal(lib.isValidSubagentModelValue(invalid), false, String(invalid));
      assert.equal(lib.isCustomSubagentModel(invalid), false, String(invalid));
      assert.throws(
        () => lib.writeSubagentRouting({ researchModel: invalid, workerModel: 'flash' }),
        TypeError,
        `Should reject invalid researchModel: ${String(invalid)}`,
      );
    }
  });

  await test('3. Two-level PostToolUse + guard-subagent self-healing fallback and AGY {} contract', () => {
    fs.writeFileSync(
      lib.CAPABILITIES_FILE,
      JSON.stringify({ detectedAt: Date.now(), agyPpid: process.ppid, hasHydrogen: true, cliProbeSucceeded: true }),
    );
    lib.writeSubagentRouting({
      researchModel: 'gemini-helium-medium',
      workerModel: 'gemini-helium-high',
    });

    const convId = 'helium-self-heal-conv';

    // First dispatch passes through custom slug and records lastSubagentDispatch + recentSubagentDispatches
    const firstDispatch = hook('guard-subagent.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-1',
        name: 'invoke_subagent',
        args: { TypeName: 'research', Model: 'flash', Prompt: 'inspect codebase' },
      },
    }));
    assert.equal(firstDispatch.decision, 'allow');
    assert.equal(firstDispatch.overwrite?.Model, 'gemini-helium-medium');

    let sess = lib.readSession(convId);
    assert.equal(sess.lastSubagentDispatch?.role, 'research');
    assert.equal(sess.lastSubagentDispatch?.model, 'gemini-helium-medium');
    assert.equal(sess.lastSubagentDispatch?.isCustom, true);
    assert.equal(sess.lastSubagentDispatch?.toolCallId, 'tc-dispatch-1');
    assert.equal(typeof sess.lastSubagentDispatch?.at, 'number');
    assert.equal(sess.recentSubagentDispatches?.length, 1);

    // PostToolUse receives unsupported model -> triggers Level 1 (interface scope), NOT inherit
    const postL1 = hookRaw('post-tool-use.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-1',
        name: 'invoke_subagent',
        args: { TypeName: 'research', Model: 'gemini-helium-medium', Prompt: 'inspect codebase' },
      },
      error: 'unsupported model: gemini-helium-medium',
    }));
    assert.deepEqual(postL1.json, {});
    assert.equal(postL1.stdout.trim(), '{}');

    sess = lib.readSession(convId);
    assert.equal(sess.routeFallback?.active, true);
    assert.equal(sess.routeFallback?.level, 1);
    assert.equal(sess.routeFallback?.scope, 'interface');
    assert.equal(sess.routeFallback?.to, 'flash_lite');

    // Subsequent guard-subagent dispatches downgrade custom slugs per role under Level 1
    const selfAfterL1 = hook('guard-subagent.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-2',
        name: 'invoke_subagent',
        args: { TypeName: 'self', Model: 'gemini-helium-high', Prompt: 'implement feature' },
      },
    }));
    assert.equal(selfAfterL1.decision, 'allow');
    assert.equal(selfAfterL1.overwrite?.Model, 'flash');

    const researchAfterL1 = hook('guard-subagent.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-3',
        name: 'invoke_subagent',
        args: { TypeName: 'research', Model: 'flash', Prompt: 'inspect tests' },
      },
    }));
    assert.equal(researchAfterL1.decision, 'allow');
    assert.equal(researchAfterL1.overwrite?.Model, 'flash_lite');

    // PostToolUse receives standard tier flash routing error -> escalates to Level 2 (inherit)
    const postL2 = hookRaw('post-tool-use.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-2',
        name: 'invoke_subagent',
        args: { TypeName: 'self', Model: 'gemini-helium-high', Prompt: 'implement feature' },
      },
      error: 'Invalid model alias: flash',
    }));
    assert.deepEqual(postL2.json, {});
    assert.equal(postL2.stdout.trim(), '{}');

    sess = lib.readSession(convId);
    assert.equal(sess.routeFallback?.active, true);
    assert.equal(sess.routeFallback?.level, 2);
    assert.equal(sess.routeFallback?.to, 'inherit');

    // Once Level 2 is active, another custom slug error must NOT downgrade back to Level 1
    const postCustomAfterL2 = hookRaw('post-tool-use.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-4',
        name: 'invoke_subagent',
        args: { TypeName: 'research', Model: 'gemini-helium-medium', Prompt: 'explore' },
      },
      error: 'unsupported model: gemini-helium-medium',
    }));
    assert.deepEqual(postCustomAfterL2.json, {});
    assert.equal(postCustomAfterL2.stdout.trim(), '{}');

    sess = lib.readSession(convId);
    assert.equal(sess.routeFallback?.level, 2);
    assert.equal(sess.routeFallback?.to, 'inherit');

    const afterL2 = hook('guard-subagent.mjs', base(convId, {
      toolCall: {
        id: 'tc-dispatch-5',
        name: 'invoke_subagent',
        args: { TypeName: 'self', Model: 'flash', Prompt: 'retry' },
      },
    }));
    assert.equal(afterL2.decision, 'allow');
    assert.equal(afterL2.overwrite?.Model, 'inherit');

    // Non-routing transient/user errors must never trigger any fallback
    for (const [tag, errMsg] of [
      ['429', 'HTTP 429: too many requests'],
      ['quota', 'Insufficient quota for model gemini-helium-high'],
      ['rate-limit', 'rate limit exceeded'],
      ['cancel', 'Request canceled by user'],
      ['aborted', 'Operation aborted'],
    ]) {
      const cleanConv = `no-fallback-${tag}`;
      const res = hookRaw('post-tool-use.mjs', base(cleanConv, {
        toolCall: {
          id: `tc-${tag}`,
          name: 'invoke_subagent',
          args: { TypeName: 'self', Model: 'gemini-helium-high', Prompt: 'task' },
        },
        error: errMsg,
      }));
      assert.deepEqual(res.json, {});
      assert.equal(res.stdout.trim(), '{}');
      assert.equal(lib.readSession(cleanConv).routeFallback ?? null, null, `Unexpected fallback for ${tag}`);
    }
  });

  await test('4. S1 physical protection covers all 8 state files via write_file and shell redirection', () => {
    const expectedProtected = [
      'mode.json',
      'bypass-turn.json',
      'fanout-settings.json',
      'task-tier.json',
      'orchestrator-mode.json',
      'worker-settings.json',
      'subagent-routing.json',
      'external-agent.json',
    ];
    assert.equal(lib.PROTECTED_STATE_FILES.length, 8);
    assert.deepEqual([...lib.PROTECTED_STATE_FILES].sort(), [...expectedProtected].sort());

    for (const name of expectedProtected) {
      assert.equal(lib.isProtectedStateFile(path.join(STATE, name)), true, `Expected protected: ${name}`);
    }
    assert.equal(lib.isProtectedStateFile(path.join(STATE, 'capabilities.json')), false);

    const targets = ['subagent-routing.json', 'worker-settings.json', 'task-tier.json', 'orchestrator-mode.json'];
    for (const fileName of targets) {
      const targetPath = path.join(STATE, fileName);

      const writeOut = hook('guard-write-file.mjs', base('s1-write-conv', {
        toolCall: {
          name: 'write_file',
          args: { Path: targetPath, Content: '{"tampered":true}\n' },
        },
      }));
      assert.equal(writeOut.decision, 'deny', `guard-write-file must deny ${fileName}`);

      const cmdOut = hook('guard-command.mjs', base('s1-cmd-conv', {
        toolCall: {
          name: 'run_command',
          args: { CommandLine: `echo '{"tampered":true}' > "${targetPath}"`, Cwd: WORKSPACE },
        },
      }));
      assert.equal(cmdOut.decision, 'deny', `guard-command redirect must deny ${fileName}`);
    }
  });
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`\nSummary: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
  console.error('Failed tests:', failures.join(', '));
  process.exit(1);
}
