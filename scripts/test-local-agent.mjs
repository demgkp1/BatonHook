#!/usr/bin/env node
/**
 * End-to-end & unit tests for BatonHook local OpenAI-compatible agent runtime,
 * sandbox guards, context compaction, VRAM slot locking, hook integration, and telemetry.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'baton-local-agent-'));
after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

const stateDir = path.join(tmpRoot, 'state');
fs.mkdirSync(stateDir, { recursive: true });

const clearedEnvKeys = [
  'BATON_EXTERNAL_AGENT',
  'BATON_EXTERNAL_CLI',
  'BATON_EXTERNAL_SCOPE',
  'BATON_EXTERNAL_ALLOW_BYPASS',
  'BATON_LOCAL_BASE_URL',
  'BATON_LOCAL_MODEL',
  'BATON_LOCAL_API_KEY',
  'BATON_LOCAL_MAX_CONCURRENCY',
  'BATON_LOCAL_CONTEXT_TOKENS',
  'BATON_LOCAL_STRIP_THINKING',
  'PRO_EXTERNAL_AGENT',
  'PRO_EXTERNAL_CLI',
  'PRO_EXTERNAL_SCOPE',
  'PRO_EXTERNAL_ALLOW_BYPASS',
  'PRO_LOCAL_BASE_URL',
  'PRO_LOCAL_MODEL',
  'PRO_LOCAL_API_KEY',
  'PRO_RESEARCH_MODEL',
  'PRO_SELF_MODEL',
  'PRO_WORKER_MODEL',
  'PRO_NATIVE_ORCHESTRATOR',
  'BATON_NATIVE_ORCHESTRATOR',
  'OPENAI_API_KEY',
];

for (const key of clearedEnvKeys) delete process.env[key];
Object.assign(process.env, {
  BATON_STATE_DIR: stateDir,
  PRO_STATE_DIR: stateDir,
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

const {
  probeLocalServer,
  stripThinkingTags,
  resolveSafeWorkspacePath,
  runLocalAgent,
} = await import('./local-agent.mjs');

const {
  CAPABILITIES_FILE,
  DEFAULT_EXTERNAL_AGENT_SETTING,
  PROTECTED_STATE_FILES,
  probeLocalEndpointSync,
  readSession,
  writeExternalAgentSetting,
} = await import('./lib.mjs');

const {
  MODEL_UNIT_PRICE,
  modelUnitPrice,
  summarizeTelemetry,
} = await import('./report.mjs');

beforeEach(() => {
  for (const key of clearedEnvKeys) delete process.env[key];
  fs.mkdirSync(stateDir, { recursive: true });
  fs.rmSync(path.join(stateDir, 'external-agent.json'), { force: true });
  fs.rmSync(path.join(stateDir, 'external-agents-cache.json'), { force: true });
  fs.writeFileSync(
    CAPABILITIES_FILE,
    JSON.stringify({ detectedAt: Date.now(), hasHydrogen: true, cliProbeSucceeded: true }),
    'utf8',
  );
});

async function startMockServer(t, handler) {
  const server = http.createServer(async (req, res) => {
    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    let body = null;
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    try {
      await handler(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
      }
      res.end(JSON.stringify({ error: err?.message || String(err) }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  t.after(() => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  }));
  const { port } = server.address();
  return { server, port, baseUrl: `http://127.0.0.1:${port}` };
}

async function startChildMockServer(t, modelsPayload) {
  const script = `
const http = require('node:http');
const payload = JSON.parse(process.env.MOCK_MODELS_JSON || '{}');
const seenAuth = [];
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    seenAuth.push(req.headers.authorization || '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
    return;
  }
  if (req.method === 'GET' && req.url === '/_auth') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(seenAuth));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});
server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\\n');
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;
  const child = spawn(process.execPath, ['-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOCK_MODELS_JSON: JSON.stringify(modelsPayload) },
  });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([closed, new Promise((r) => setTimeout(r, 1000))]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  });
  child.stdout.setEncoding('utf8');
  let line = '';
  for await (const chunk of child.stdout) {
    line += chunk;
    if (line.includes('\n')) break;
  }
  const { port } = JSON.parse(line.trim());
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    port,
    baseUrl,
    getSeenAuth: async () => (await fetch(`${baseUrl}/_auth`)).json(),
  };
}

async function getUnusedLocalUrl() {
  const srv = net.createServer();
  await new Promise((resolve, reject) => srv.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return `http://127.0.0.1:${port}`;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function runHook(scriptName, payload, extraEnv = {}) {
  const res = spawnSync(process.execPath, [path.join(scriptsDir, scriptName)], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    cwd: tmpRoot,
    timeout: 15000,
    env: { ...process.env, ...extraEnv },
  });
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

function seedBinaryAgentCache(customStateDir = stateDir) {
  const cachePath = path.join(customStateDir, 'external-agents-cache.json');
  const now = Date.now();
  const unavailable = { available: false, version: '', path: null, error: 'not_found' };
  fs.writeFileSync(
    cachePath,
    JSON.stringify({
      checkedAt: now,
      localCheckedAt: 0,
      agents: {
        claude: unavailable,
        codebuddy: unavailable,
        codex: unavailable,
        gemini: unavailable,
        qwen: unavailable,
        opencode: unavailable,
      },
    }),
    'utf8',
  );
}

test('a) probeLocalServer and probeLocalEndpointSync discover loaded model, context_length, and handle unreachable port safely', async (t) => {
  const { baseUrl, getSeenAuth } = await startChildMockServer(t, {
    object: 'list',
    data: [
      { id: 'idle-small-7b', status: { value: 'unloaded' }, context_length: 8192 },
      { id: 'qwen-coder-32b', status: { value: 'loaded' }, context_length: 65536 },
      { id: 'backup-14b', status: { value: 'unloaded' }, context_length: 16384 },
    ],
  });

  const asyncProbe = await probeLocalServer({
    baseUrl: `${baseUrl}/v1/`,
    apiKey: 'local-secret',
    timeoutMs: 2000,
  });
  assert.equal(asyncProbe.ok, true);
  assert.equal(asyncProbe.baseUrl, baseUrl);
  assert.equal(asyncProbe.detectedModel, 'qwen-coder-32b');
  assert.equal(asyncProbe.contextLength, 65536);
  assert.deepEqual(asyncProbe.models, ['idle-small-7b', 'qwen-coder-32b', 'backup-14b']);
  assert.equal(asyncProbe.error, '');

  const syncProbe = probeLocalEndpointSync(`${baseUrl}/v1`, {
    apiKey: 'local-secret',
    timeoutMs: 2000,
  });
  assert.equal(syncProbe.available, true);
  assert.equal(syncProbe.baseUrl, baseUrl);
  assert.equal(syncProbe.detectedModel, 'qwen-coder-32b');
  assert.equal(syncProbe.contextLength, 65536);
  assert.deepEqual(syncProbe.models, ['idle-small-7b', 'qwen-coder-32b', 'backup-14b']);
  assert.equal(syncProbe.error, '');
  assert.deepEqual(await getSeenAuth(), ['Bearer local-secret', 'Bearer local-secret']);

  const deadUrl = await getUnusedLocalUrl();
  const deadAsync = await probeLocalServer({ baseUrl: deadUrl, timeoutMs: 800 });
  assert.equal(deadAsync.ok, false);
  assert.equal(deadAsync.detectedModel, '');
  assert.deepEqual(deadAsync.models, []);
  assert.equal(deadAsync.contextLength, null);
  assert.ok(deadAsync.error.length > 0);

  const deadSync = probeLocalEndpointSync(deadUrl, { timeoutMs: 800 });
  assert.equal(deadSync.available, false);
  assert.equal(deadSync.detectedModel, '');
  assert.deepEqual(deadSync.models, []);
  assert.equal(deadSync.contextLength, 0);
  assert.ok(deadSync.error.length > 0);
});

test('b) stripThinkingTags strips closed blocks, multiple blocks, and unclosed leading <think>', () => {
  assert.equal(
    stripThinkingTags('<think>internal chain of thought</think>\nFinal answer.'),
    'Final answer.',
  );
  assert.equal(
    stripThinkingTags(
      '<think>step 1\nstep 2</think>\n\n\nPart A\n<THINK mode="deep">step 3</THINK>\n\n\nPart B',
    ),
    'Part A\n\nPart B',
  );
  assert.equal(
    stripThinkingTags('  <think>unclosed reasoning that hit max tokens...'),
    '',
  );
  assert.equal(stripThinkingTags('plain text without tags'), 'plain text without tags');
  assert.equal(stripThinkingTags(null), '');
});

test('c) resolveSafeWorkspacePath blocks traversal, symlink escape, and all 8 protected state files', () => {
  const wsDir = fs.mkdtempSync(path.join(tmpRoot, 'ws-safe-'));
  const outsideDir = fs.mkdtempSync(path.join(tmpRoot, 'outside-'));
  const outsideFile = path.join(outsideDir, 'secret.txt');
  fs.writeFileSync(outsideFile, 'top-secret\n', 'utf8');
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wsDir, 'src', 'ok.mjs'), 'export const ok = 1;\n', 'utf8');

  const resolvedOk = resolveSafeWorkspacePath(wsDir, 'src/ok.mjs');
  assert.equal(resolvedOk, path.join(fs.realpathSync(wsDir), 'src', 'ok.mjs'));

  assert.throws(
    () => resolveSafeWorkspacePath(wsDir, '../../etc/passwd'),
    /escapes workspace/i,
  );
  assert.throws(
    () => resolveSafeWorkspacePath(wsDir, '../outside-file.txt'),
    /escapes workspace/i,
  );

  const linkDir = path.join(wsDir, 'escape-dir');
  fs.symlinkSync(outsideDir, linkDir);
  assert.throws(
    () => resolveSafeWorkspacePath(wsDir, 'escape-dir/secret.txt'),
    /escapes workspace/i,
  );
  assert.throws(
    () => resolveSafeWorkspacePath(wsDir, 'escape-dir/nonexistent-child.txt'),
    /escapes workspace/i,
  );

  const danglingLink = path.join(wsDir, 'dangling');
  fs.symlinkSync(path.join(outsideDir, 'missing.txt'), danglingLink);
  assert.throws(
    () => resolveSafeWorkspacePath(wsDir, 'dangling'),
    /dangling|unresolvable/i,
  );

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
  assert.equal(expectedProtected.length, 8);
  for (const name of expectedProtected) {
    assert.equal(PROTECTED_STATE_FILES.includes(name), true, `PROTECTED_STATE_FILES missing ${name}`);
    assert.throws(
      () => resolveSafeWorkspacePath(wsDir, name),
      /protected/i,
      `root ${name}`,
    );
    assert.throws(
      () => resolveSafeWorkspacePath(wsDir, `nested/${name}`),
      /protected/i,
      `nested ${name}`,
    );
  }
});

test('d) runLocalAgent(research) executes multi-turn read-only tool loop with exactly 4 read-only tools', async (t) => {
  const wsDir = fs.mkdtempSync(path.join(tmpRoot, 'ws-research-'));
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(wsDir, 'src', 'router.mjs'),
    [
      'export const DEFAULT_ROUTE = "local";',
      'export function routeTarget(role) {',
      '  return role === "research" ? "read-only" : "workspace-write";',
      '}',
    ].join('\n') + '\n',
    'utf8',
  );

  const observedToolSets = [];
  const observedToolResults = [];
  let chatTurn = 0;

  const { baseUrl } = await startMockServer(t, (req, res, body) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      return sendJson(res, 200, {
        data: [{ id: 'mock-local-qwen', status: { value: 'loaded' }, context_length: 32768 }],
      });
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      chatTurn += 1;
      const toolNames = (body.tools || []).map((item) => item.function?.name).sort();
      observedToolSets.push(toolNames);

      const lastMsg = body.messages?.[body.messages.length - 1];
      if (lastMsg?.role === 'tool') {
        observedToolResults.push({ name: lastMsg.name, content: lastMsg.content });
      }

      if (chatTurn === 1) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'list_dir', arguments: JSON.stringify({ path: '.' }) },
              }],
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 25, total_tokens: 145 },
        });
      }
      if (chatTurn === 2) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: 'call_2',
                type: 'function',
                function: { name: 'grep_search', arguments: JSON.stringify({ pattern: 'routeTarget' }) },
              }],
            },
          }],
          usage: { prompt_tokens: 160, completion_tokens: 25, total_tokens: 185 },
        });
      }
      if (chatTurn === 3) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: 'call_3',
                type: 'function',
                function: {
                  name: 'read_file',
                  arguments: JSON.stringify({ path: 'src/router.mjs', start_line: 1, end_line: 10 }),
                },
              }],
            },
          }],
          usage: { prompt_tokens: 210, completion_tokens: 25, total_tokens: 235 },
        });
      }
      return sendJson(res, 200, {
        choices: [{
          message: {
            role: 'assistant',
            content: '<think>summarizing findings</think>\n## 调研研报\n- `routeTarget` 定义于 `src/router.mjs:2`。',
          },
        }],
        usage: { prompt_tokens: 260, completion_tokens: 40, total_tokens: 300 },
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  const res = await runLocalAgent({
    role: 'research',
    prompt: '查找 routeTarget 并给出文件与行号结论',
    cwd: wsDir,
    baseUrl,
    allowBypass: true, // research must stay strictly read-only even if allowBypass is true
  });

  assert.equal(res.ok, true);
  assert.equal(res.exitCode, 0);
  assert.equal(res.resolvedModel, 'mock-local-qwen');
  assert.equal(res.turns, 4);
  assert.equal(res.toolCalls, 3);
  assert.equal(res.promptTokens, 750);
  assert.equal(res.completionTokens, 115);
  assert.equal(res.totalTokens, 865);
  assert.match(res.output, /routeTarget/);
  assert.equal(res.output.includes('<think>'), false);
  assert.equal(res.output.includes('summarizing findings'), false);

  assert.equal(observedToolSets.length, 4);
  for (const tools of observedToolSets) {
    assert.deepEqual(tools, ['find_files', 'grep_search', 'list_dir', 'read_file']);
    assert.equal(tools.includes('edit_file'), false);
    assert.equal(tools.includes('write_file'), false);
    assert.equal(tools.includes('run_command'), false);
  }
  assert.equal(observedToolResults.length, 3);
  assert.match(observedToolResults[0].content, /src\/router\.mjs/);
  assert.match(observedToolResults[1].content, /src\/router\.mjs:2:/);
  assert.match(observedToolResults[2].content, /2: export function routeTarget/);
});

test('e) runLocalAgent(self) supports edit_file/write_file and enforces allowBypass command & protected file guards', async (t) => {
  const wsDir = fs.mkdtempSync(path.join(tmpRoot, 'ws-self-'));
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  const appFile = path.join(wsDir, 'src', 'app.mjs');
  fs.writeFileSync(appFile, 'export const version = 1;\n', 'utf8');

  // Subcase 1: allowBypass: false -> edit_file & write_file work, run_command not exposed
  let phase1Turn = 0;
  const phase1Tools = [];
  const server1 = await startMockServer(t, (req, res, body) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      phase1Turn += 1;
      phase1Tools.push((body.tools || []).map((x) => x.function?.name).sort());
      if (phase1Turn === 1) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'e1',
                  type: 'function',
                  function: {
                    name: 'edit_file',
                    arguments: JSON.stringify({
                      path: 'src/app.mjs',
                      target: 'export const version = 1;',
                      replacement: 'export const version = 2;',
                    }),
                  },
                },
                {
                  id: 'w1',
                  type: 'function',
                  function: {
                    name: 'write_file',
                    arguments: JSON.stringify({
                      path: 'src/helper.mjs',
                      content: 'export const helper = () => "ok";\n',
                    }),
                  },
                },
              ],
            },
          }],
          usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 },
        });
      }
      return sendJson(res, 200, {
        choices: [{
          message: {
            role: 'assistant',
            content: '| 文件绝对路径 | 起止行号 | 核心变更 | 自检命令与结果 |\n| --- | --- | --- | --- |\n| src/app.mjs | L1-L1 | bump version | 未开放命令执行 |',
          },
        }],
        usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 },
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  const res1 = await runLocalAgent({
    role: 'self',
    prompt: '更新 src/app.mjs 版本并新增 src/helper.mjs',
    cwd: wsDir,
    baseUrl: server1.baseUrl,
    model: 'local-coder',
    allowBypass: false,
  });

  assert.equal(res1.ok, true);
  assert.equal(res1.toolCalls, 2);
  assert.deepEqual(phase1Tools[0], ['edit_file', 'find_files', 'grep_search', 'list_dir', 'read_file', 'write_file']);
  assert.equal(phase1Tools[0].includes('run_command'), false);
  assert.equal(fs.readFileSync(appFile, 'utf8'), 'export const version = 2;\n');
  assert.equal(fs.readFileSync(path.join(wsDir, 'src', 'helper.mjs'), 'utf8'), 'export const helper = () => "ok";\n');

  // Subcase 2: allowBypass: true -> exposes run_command, blocks npm run build & protected file writes, allows single-file check
  let phase2Turn = 0;
  const phase2Tools = [];
  let recordedToolMessages = [];
  const server2 = await startMockServer(t, (req, res, body) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      phase2Turn += 1;
      phase2Tools.push((body.tools || []).map((x) => x.function?.name).sort());
      if (phase2Turn === 1) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'c_build',
                  type: 'function',
                  function: { name: 'run_command', arguments: JSON.stringify({ command: 'npm run build' }) },
                },
                {
                  id: 'c_prot_cmd',
                  type: 'function',
                  function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo {} > mode.json' }) },
                },
                {
                  id: 'c_prot_write',
                  type: 'function',
                  function: {
                    name: 'write_file',
                    arguments: JSON.stringify({ path: 'external-agent.json', content: '{}', overwrite: true }),
                  },
                },
                {
                  id: 'c_ok',
                  type: 'function',
                  function: { name: 'run_command', arguments: JSON.stringify({ command: 'node --check src/app.mjs' }) },
                },
              ],
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
        });
      }
      recordedToolMessages = (body.messages || []).filter((m) => m.role === 'tool');
      return sendJson(res, 200, {
        choices: [{ message: { role: 'assistant', content: 'done' } }],
        usage: { prompt_tokens: 180, completion_tokens: 10, total_tokens: 190 },
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  const res2 = await runLocalAgent({
    role: 'self',
    prompt: '验证命令安全守门与单文件语法检查',
    cwd: wsDir,
    baseUrl: server2.baseUrl,
    model: 'local-coder',
    allowBypass: true,
  });

  assert.equal(res2.ok, true);
  assert.deepEqual(
    phase2Tools[0],
    ['edit_file', 'find_files', 'grep_search', 'list_dir', 'read_file', 'run_command', 'write_file'],
  );
  assert.equal(recordedToolMessages.length, 4);
  const byId = Object.fromEntries(recordedToolMessages.map((m) => [m.tool_call_id, m.content]));
  assert.match(byId.c_build, /Blocked: full-project build command/i);
  assert.match(byId.c_prot_cmd, /protected BatonHook state file/i);
  assert.match(byId.c_prot_write, /protected BatonHook state file/i);
  assert.match(byId.c_ok, /exitCode=0/);
  assert.equal(fs.existsSync(path.join(wsDir, 'mode.json')), false);
  assert.equal(fs.existsSync(path.join(wsDir, 'external-agent.json')), false);
});

test('f) context budget compaction trims old large tool outputs and VRAM lock serializes maxConcurrency=1 runs', async (t) => {
  // Part 1: Context compaction
  const wsDir = fs.mkdtempSync(path.join(tmpRoot, 'ws-compact-'));
  for (let i = 0; i < 6; i += 1) {
    fs.writeFileSync(
      path.join(wsDir, `chunk-${i}.txt`),
      Array.from({ length: 40 }, (_, line) => `chunk-${i}-line-${line}-${'x'.repeat(80)}`).join('\n') + '\n',
      'utf8',
    );
  }

  let turn = 0;
  let finalMessages = [];
  const compactServer = await startMockServer(t, (req, res, body) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      turn += 1;
      if (turn <= 6) {
        return sendJson(res, 200, {
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: `read_${turn}`,
                type: 'function',
                function: {
                  name: 'read_file',
                  arguments: JSON.stringify({ path: `chunk-${turn - 1}.txt`, start_line: 1, end_line: 40 }),
                },
              }],
            },
          }],
          usage: { prompt_tokens: 1800, completion_tokens: 20, total_tokens: 1820 },
        });
      }
      finalMessages = body.messages || [];
      return sendJson(res, 200, {
        choices: [{ message: { role: 'assistant', content: 'compacted ok' } }],
        usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 },
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  const compactRes = await runLocalAgent({
    role: 'research',
    prompt: '依次读取 6 个分片并汇总',
    cwd: wsDir,
    baseUrl: compactServer.baseUrl,
    model: 'compact-model',
    contextTokens: 2048,
    maxTurns: 10,
  });

  assert.equal(compactRes.ok, true);
  assert.equal(compactRes.output, 'compacted ok');
  const toolMsgs = finalMessages.filter((m) => m.role === 'tool');
  assert.equal(toolMsgs.length, 6);
  // Oldest 2 tool outputs must be compacted; latest 4 kept intact
  assert.match(toolMsgs[0].content, /^\[已裁剪早期工具输出，原长 \d+ 字符\]$/);
  assert.match(toolMsgs[1].content, /^\[已裁剪早期工具输出，原长 \d+ 字符\]$/);
  for (let i = 2; i < 6; i += 1) {
    assert.equal(toolMsgs[i].content.startsWith('[已裁剪早期工具输出'), false, `tool msg ${i} should stay uncompacted`);
  }

  // Part 2: VRAM lock serialization (maxConcurrency: 1)
  let inFlight = 0;
  let maxObservedConcurrent = 0;
  const spans = [];

  const lockServer = await startMockServer(t, async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      inFlight += 1;
      maxObservedConcurrent = Math.max(maxObservedConcurrent, inFlight);
      const start = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 220));
      const end = Date.now();
      spans.push({ start, end });
      inFlight -= 1;
      return sendJson(res, 200, {
        choices: [{ message: { role: 'assistant', content: 'serialized ok' } }],
        usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  });

  const [runA, runB] = await Promise.all([
    runLocalAgent({
      role: 'research',
      prompt: 'task A',
      cwd: wsDir,
      baseUrl: lockServer.baseUrl,
      model: 'vram-model',
      maxConcurrency: 1,
      timeoutMs: 10000,
    }),
    runLocalAgent({
      role: 'research',
      prompt: 'task B',
      cwd: wsDir,
      baseUrl: lockServer.baseUrl,
      model: 'vram-model',
      maxConcurrency: 1,
      timeoutMs: 10000,
    }),
  ]);

  assert.equal(runA.ok, true);
  assert.equal(runB.ok, true);
  assert.equal(maxObservedConcurrent, 1);
  assert.equal(spans.length, 2);
  spans.sort((a, b) => a.start - b.start);
  assert.ok(spans[1].start >= spans[0].end - 5, `expected non-overlapping execution, got ${JSON.stringify(spans)}`);
});

test('g) guard-subagent redirects to local when online, falls back to cloud with additionalContext when offline, and honors [NATIVE-SUBAGENT]', async (t) => {
  const { baseUrl } = await startChildMockServer(t, {
    data: [{ id: 'qwen-local-32b', status: { value: 'loaded' }, context_length: 32768 }],
  });

  // 1. Local Mock online -> redirect (deny) to external-agent.mjs --cli local
  seedBinaryAgentCache();
  writeExternalAgentSetting({
    ...DEFAULT_EXTERNAL_AGENT_SETTING,
    enabled: true,
    cli: 'local',
    scope: 'all',
    localBaseUrl: baseUrl,
  });

  const redirected = runHook('guard-subagent.mjs', {
    conversationId: 'local-guard-online',
    modelName: 'Gemini 4 Neon',
    lastUserInput: '调研一下路由模块',
    toolCall: {
      name: 'invoke_subagent',
      args: { TypeName: 'research', Model: 'flash', Prompt: 'inspect router' },
    },
  });
  assert.equal(redirected.decision, 'deny');
  assert.match(redirected.reason, /external-agent\.mjs/);
  assert.match(redirected.reason, /--cli local/);
  assert.match(redirected.reason, /--role research/);
  assert.match(redirected.reason, /qwen-local-32b/);

  // 2. [NATIVE-SUBAGENT] in user prompt -> bypass redirect and allow native cloud model
  const nativeOverride = runHook('guard-subagent.mjs', {
    conversationId: 'local-guard-native',
    modelName: 'Gemini 4 Neon',
    lastUserInput: '本次请使用云端并发 [NATIVE-SUBAGENT] 调研',
    toolCall: {
      name: 'invoke_subagent',
      args: { TypeName: 'research', Model: 'pro', Prompt: 'inspect router' },
    },
  });
  assert.equal(nativeOverride.decision, 'allow');
  assert.equal(nativeOverride.overwrite.Model, 'flash');

  // 3. Local endpoint offline -> do not block; fall back to native cloud model with additionalContext notice
  const deadUrl = await getUnusedLocalUrl();
  seedBinaryAgentCache();
  writeExternalAgentSetting({
    ...DEFAULT_EXTERNAL_AGENT_SETTING,
    enabled: true,
    cli: 'local',
    scope: 'all',
    localBaseUrl: deadUrl,
  });

  const fallback = runHook('guard-subagent.mjs', {
    conversationId: 'local-guard-offline',
    modelName: 'Gemini 4 Neon',
    lastUserInput: '离线时自动回退云端调研',
    toolCall: {
      name: 'invoke_subagent',
      args: { TypeName: 'research', Model: 'pro', Prompt: 'inspect router' },
    },
  });
  assert.equal(fallback.decision, 'allow');
  assert.equal(fallback.overwrite.Model, 'flash');
  assert.equal(typeof fallback.additionalContext, 'string');
  assert.match(fallback.additionalContext, /离线|不可达/);
  assert.match(fallback.additionalContext, /自动回退原生云端模型/);
});

test('h) post-tool-use grants audit phase and +2 slice quota after external-agent --cli local --role self succeeds', () => {
  const convId = 'local-post-audit-1';
  const out = runHook('post-tool-use.mjs', {
    conversationId: convId,
    modelName: 'Gemini 4 Neon',
    lastUserInput: '用本地模型修改代码并抽检',
    toolCall: {
      id: 'tc-local-self-1',
      name: 'run_command',
      args: {
        CommandLine: 'node scripts/external-agent.mjs --cli local --role self --prompt-file task.md',
      },
    },
    exitCode: 0,
  });
  assert.deepEqual(out, {});

  const session = readSession(convId);
  assert.equal(session.phase, 'audit');
  assert.equal(session.auditSliceQuota, 2);
  assert.equal(session.auditPendingWakeup, true);

  // Failed self run must NOT grant audit phase
  const failConvId = 'local-post-audit-fail';
  runHook('post-tool-use.mjs', {
    conversationId: failConvId,
    modelName: 'Gemini 4 Neon',
    lastUserInput: 'failed local run',
    toolCall: {
      id: 'tc-local-self-fail',
      name: 'run_command',
      args: {
        CommandLine: 'node scripts/external-agent.mjs --cli local --role self --prompt "fail"',
      },
    },
    exitCode: 1,
  });
  const failSession = readSession(failConvId);
  assert.notEqual(failSession.phase, 'audit');
  assert.equal(Number(failSession.auditSliceQuota || 0), 0);
});

test('i) report.mjs prices local models at 0.0x and summarizeTelemetry aggregates local tokens & savings', () => {
  assert.equal(MODEL_UNIT_PRICE.local, 0);
  assert.equal(modelUnitPrice('local'), 0);
  assert.equal(modelUnitPrice('local:qwen4'), 0);
  assert.equal(modelUnitPrice('local/llama-3.3'), 0);
  assert.equal(modelUnitPrice('qwen3-coder', { cli: 'local' }), 0);

  const reportStateDir = fs.mkdtempSync(path.join(tmpRoot, 'report-state-'));
  const nowIso = new Date().toISOString();
  const rows = [
    {
      ts: nowIso,
      conv: 'conv-local-1',
      hook: 'guard-subagent',
      tool: 'invoke_subagent',
      action: 'rewrite',
      mode: 'enforce',
      typeName: 'self',
    },
    {
      ts: nowIso,
      conv: 'conv-local-1',
      event: 'external_agent_run',
      cli: 'local',
      role: 'research',
      model: 'local:qwen4',
      exitOk: true,
      exitCode: 0,
      durationMs: 2500,
      promptTokens: 1200,
      completionTokens: 300,
      totalTokens: 1500,
      turns: 3,
      toolCalls: 2,
    },
    {
      ts: nowIso,
      conv: 'conv-local-1',
      event: 'external_agent_run',
      cli: 'local',
      role: 'self',
      model: 'local:qwen4',
      exitOk: true,
      exitCode: 0,
      durationMs: 1500,
      promptTokens: 800,
      completionTokens: 200,
      totalTokens: 1000,
      turns: 2,
      toolCalls: 1,
    },
    {
      ts: nowIso,
      conv: 'conv-local-1',
      event: 'external_agent_run',
      cli: 'local',
      role: 'self',
      model: 'local:qwen4',
      exitOk: false,
      exitCode: 1,
      durationMs: 400,
      promptTokens: 100,
      completionTokens: 0,
      totalTokens: 100,
      turns: 1,
      toolCalls: 0,
    },
    {
      ts: nowIso,
      conv: 'conv-local-1',
      event: 'external_agent_run',
      cli: 'claude',
      role: 'research',
      model: 'claude-sonnet-4',
      exitOk: true,
      exitCode: 0,
      durationMs: 1800,
    },
  ];
  fs.writeFileSync(
    path.join(reportStateDir, 'decisions.jsonl'),
    rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf8',
  );

  const summary = summarizeTelemetry({ stateDir: reportStateDir, days: 7 });
  const r = summary.recent7d;
  assert.equal(r.externalAgentRuns, 4);
  assert.equal(r.externalAgentSuccessRuns, 3);
  assert.deepEqual(r.externalAgentByCli, { local: 3, claude: 1 });
  assert.equal(r.localRuns, 3);
  assert.equal(r.localSuccessRuns, 2);
  assert.equal(r.localPromptTokens, 2100);
  assert.equal(r.localCompletionTokens, 500);
  assert.equal(r.localTotalTokens, 2600);
  assert.equal(r.localTotalTurns, 6);
  assert.equal(r.localTotalToolCalls, 3);
  assert.equal(r.localEstimatedFlashCallsSaved, 2);
  assert.equal(r.localCloudOffloadRate, 40);
});
