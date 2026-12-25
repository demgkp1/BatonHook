(() => {
  'use strict';

  const I18n = window.PanelI18n;
  const $ = id => document.getElementById(id);
  const MODELS = ['auto', 'flash_lite', 'flash', 'pro', 'inherit'];
  const CUSTOM_MODEL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
  const DEFAULT_EXPERIMENTAL_PRESETS = ['gemini-helium-high', 'gemini-helium-medium', 'gemini-4-hydrogen-high'];
  const TASK_TIERS = ['auto', 'S', 'M', 'L', 'XL'];
  const MAX_FANOUT_CHOICES = ['auto', '5', '8', '10', '12', '16'];
  const ORCH_MODES = ['coexist', 'lite-full'];
  const EXTERNAL_AGENT_CLIS = ['local', 'claude', 'codebuddy', 'codex', 'gemini', 'qwen', 'opencode'];
  const EXTERNAL_AGENT_SCOPES = ['all', 'self', 'research'];
  const EXTERNAL_AGENT_MODEL_RE = /^[a-z0-9][a-z0-9._:/#-]{0,127}$/i;
  const EXTERNAL_AGENT_LOCAL_PRESETS = Object.freeze({
    ollama: 'http://127.0.0.1:11434',
    strata: 'http://127.0.0.1:8080',
    vllm: 'http://127.0.0.1:8000',
    lmstudio: 'http://127.0.0.1:1234',
  });
  const EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES = [1, 2, 4];
  const EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES = [16384, 32768, 65536, 131072];
  const EXTERNAL_AGENT_BASE_URL_CLIS = ['claude', 'codex', 'qwen', 'local'];
  const EXTERNAL_AGENT_MODEL_INPUTS = Object.freeze([
    ['claudeModel', 'external-agent-claude-model', 'external-agent-claude-model-error'],
    ['codebuddyModel', 'external-agent-codebuddy-model', 'external-agent-codebuddy-model-error'],
    ['codexModel', 'external-agent-codex-model', 'external-agent-codex-model-error'],
    ['geminiModel', 'external-agent-gemini-model', 'external-agent-gemini-model-error'],
    ['qwenModel', 'external-agent-qwen-model', 'external-agent-qwen-model-error'],
    ['opencodeModel', 'external-agent-opencode-model', 'external-agent-opencode-model-error'],
    ['localModel', 'external-agent-local-model', 'external-agent-local-model-error'],
  ]);
  const EXTERNAL_AGENT_BASE_URL_INPUTS = Object.freeze([
    ['claudeBaseUrl', 'external-agent-claude-base-url', 'external-agent-claude-base-url-error'],
    ['codexBaseUrl', 'external-agent-codex-base-url', 'external-agent-codex-base-url-error'],
    ['qwenBaseUrl', 'external-agent-qwen-base-url', 'external-agent-qwen-base-url-error'],
    ['localBaseUrl', 'external-agent-local-base-url', 'external-agent-local-base-url-error'],
  ]);
  const DEFAULT_EXTERNAL_AGENT = Object.freeze({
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
  const EXTERNAL_AGENT_KEYS = Object.freeze(Object.keys(DEFAULT_EXTERNAL_AGENT));
  const INSTALL_KIND_KEYS = {
    global: 'installKind.global',
    workspace: 'installKind.workspace',
    custom: 'installKind.custom',
    git: 'installKind.git',
    unsupported: 'installKind.unsupported',
  };
  const MODEL_DESC_KEYS = {
    flash_lite: 'model.desc.flash_lite',
    flash: 'model.desc.flash',
    pro: 'model.desc.pro',
    inherit: 'model.desc.inherit',
  };
  const EFFECTIVE_MODEL_KEYS = {
    flash_lite: 'effective.modelLite',
    flash: 'effective.modelFlash',
    pro: 'effective.modelPro',
    inherit: 'effective.modelInherit',
  };
  const TIER_DESC_KEYS = {
    S: 'taskTier.desc.S',
    M: 'taskTier.desc.M',
    L: 'taskTier.desc.L',
    XL: 'taskTier.desc.XL',
  };

  const standalone = typeof window.sidecar?.fetch !== 'function';
  const fetchLocal = standalone ? window.fetch.bind(window) : window.sidecar.fetch.bind(window.sidecar);

  let lang = I18n.detectLang();
  let state = null;
  let draft = null;
  let busy = 'load';
  let release = null;
  let loadError = null;
  let settingsStatus = null; // { key, tone, error? } | null
  let emergencyStatus = null; // { key, vars?, tone?, error? } | null
  let roiScope = 'recent7d';
  let copyTimer = null;
  let copiedPath = false;
  let presetTarget = 'worker';
  let lastStandard = { research: 'auto', worker: 'auto' };
  let slugErrors = { research: false, worker: false };
  let extFieldErrors = {};

  const t = (key, vars) => I18n.t(lang, key, vars);
  const text = value => typeof value === 'string' && value.trim() !== '';
  const isModel = model => typeof model === 'string' && MODELS.includes(model);
  const isCustomSlug = model => typeof model === 'string'
    && CUSTOM_MODEL_SLUG_RE.test(model.trim())
    && !MODELS.includes(model.trim().toLowerCase());
  const isSubagentModelValue = model => {
    if (typeof model !== 'string') return false;
    const trimmed = model.trim();
    if (!trimmed) return false;
    return MODELS.includes(trimmed.toLowerCase()) || CUSTOM_MODEL_SLUG_RE.test(trimmed);
  };
  const normalizeSubagentModel = model => {
    if (!isSubagentModelValue(model)) return 'auto';
    const trimmed = model.trim();
    const lower = trimmed.toLowerCase();
    return MODELS.includes(lower) ? lower : trimmed;
  };
  const isTaskTier = tier => typeof tier === 'string' && TASK_TIERS.includes(tier);
  const isMaxFanout = value => typeof value === 'string' && MAX_FANOUT_CHOICES.includes(value);
  const isOrchMode = mode => typeof mode === 'string' && ORCH_MODES.includes(mode);
  const isExtCli = cli => typeof cli === 'string' && EXTERNAL_AGENT_CLIS.includes(cli);
  const isExtScope = scope => typeof scope === 'string' && EXTERNAL_AGENT_SCOPES.includes(scope);
  const isValidExternalBaseUrl = raw => {
    if (typeof raw !== 'string') return false;
    if (/[\x00-\x1f\x7f]/.test(raw)) return false;
    const trimmed = raw.trim();
    if (!trimmed) return true;
    if (/\s/.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (!parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) return false;
      return true;
    } catch {
      return false;
    }
  };
  const normalizeComparableBaseUrl = raw => {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      let pathname = parsed.pathname.replace(/\/+$/, '');
      while (/\/v1$/i.test(pathname)) {
        pathname = pathname.slice(0, -3).replace(/\/+$/, '');
      }
      return `${parsed.origin}${pathname}`;
    } catch {
      return '';
    }
  };
  const isLoopbackBaseUrl = raw => {
    if (typeof raw !== 'string' || !raw.trim()) return true;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      return host === '127.0.0.1' || host === 'localhost' || host === '::1';
    } catch {
      return true;
    }
  };
  const normalizeExternalAgent = raw => {
    const src = raw && typeof raw === 'object' ? raw : DEFAULT_EXTERNAL_AGENT;
    const concNum = Number(src.localMaxConcurrency);
    const ctxNum = Number(src.localContextTokens);
    const rawLocalUrl = typeof src.localBaseUrl === 'string' ? src.localBaseUrl.trim() : '';
    return {
      enabled: Boolean(src.enabled),
      cli: isExtCli(src.cli) ? src.cli : DEFAULT_EXTERNAL_AGENT.cli,
      scope: isExtScope(src.scope) ? src.scope : DEFAULT_EXTERNAL_AGENT.scope,
      allowBypass: Boolean(src.allowBypass),
      claudeModel: typeof src.claudeModel === 'string' ? src.claudeModel.trim() : '',
      codebuddyModel: typeof src.codebuddyModel === 'string' ? src.codebuddyModel.trim() : '',
      codexModel: typeof src.codexModel === 'string' ? src.codexModel.trim() : '',
      geminiModel: typeof src.geminiModel === 'string' ? src.geminiModel.trim() : '',
      qwenModel: typeof src.qwenModel === 'string' ? src.qwenModel.trim() : '',
      opencodeModel: typeof src.opencodeModel === 'string' ? src.opencodeModel.trim() : '',
      localModel: typeof src.localModel === 'string' ? src.localModel.trim() : '',
      claudeBaseUrl: typeof src.claudeBaseUrl === 'string' ? src.claudeBaseUrl.trim() : '',
      codexBaseUrl: typeof src.codexBaseUrl === 'string' ? src.codexBaseUrl.trim() : '',
      qwenBaseUrl: typeof src.qwenBaseUrl === 'string' ? src.qwenBaseUrl.trim() : '',
      localBaseUrl: rawLocalUrl || DEFAULT_EXTERNAL_AGENT.localBaseUrl,
      localMaxConcurrency: EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES.includes(concNum)
        ? concNum
        : DEFAULT_EXTERNAL_AGENT.localMaxConcurrency,
      localContextTokens: EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES.includes(ctxNum)
        ? ctxNum
        : DEFAULT_EXTERNAL_AGENT.localContextTokens,
      localStripThinking: typeof src.localStripThinking === 'boolean'
        ? src.localStripThinking
        : DEFAULT_EXTERNAL_AGENT.localStripThinking,
    };
  };
  const isOverride = model => model === null || (model !== 'auto' && isSubagentModelValue(model));
  const versionLabel = version => /^v/i.test(version) ? version : `v${version}`;
  const normalizeVersion = version => text(version) ? version.trim().replace(/^v/i, '') : '';

  const tierRadios = () => [...document.querySelectorAll('input[name="taskTier"]')];
  const fanoutRadios = () => [...document.querySelectorAll('input[name="maxFanout"]')];
  const orchModeButtons = () => [...document.querySelectorAll('#orchestrator-mode button[data-orch-mode]')];
  const extEnabledRadios = () => [...document.querySelectorAll('input[name="externalAgentEnabled"]')];
  const extScopeRadios = () => [...document.querySelectorAll('input[name="externalAgentScope"]')];
  const extCliPanels = () => [...document.querySelectorAll('#external-agent-context-panel [data-cli-panel]')];
  const extLocalPresetButtons = () => [...document.querySelectorAll('#external-agent-local-presets button[data-local-preset]')];
  const roiScopeButtons = () => [...document.querySelectorAll('#roi-scope button[data-roi-scope]')];
  const presetTargetButtons = () => [...document.querySelectorAll('#experimental-preset-target button[data-preset-target]')];
  const thumbRafs = new WeakMap();

  function syncSegmentedThumb(group) {
    if (!group) return;
    const pendingRaf = thumbRafs.get(group);
    if (pendingRaf) {
      cancelAnimationFrame(pendingRaf);
      thumbRafs.delete(group);
    }

    const radios = [...group.querySelectorAll('input[type="radio"]')];
    const isDisabled = radios.length > 0 && radios.every(r => r.disabled);
    group.classList.toggle('is-disabled', isDisabled);

    const checked = radios.find(r => r.checked);
    const activeOption = checked?.closest('.seg-option');
    if (!checked || !activeOption) {
      group.classList.remove('has-thumb', 'thumb-animate');
      delete group.dataset.thumbValue;
      return;
    }

    const options = [...group.querySelectorAll('.seg-option')];
    const firstTop = options[0]?.offsetTop ?? 0;
    const wrapped = options.some(opt => Math.abs(opt.offsetTop - firstTop) > 2);
    if (wrapped || activeOption.offsetWidth <= 0) {
      group.classList.remove('has-thumb', 'thumb-animate');
      delete group.dataset.thumbValue;
      return;
    }

    const wasVisible = group.classList.contains('has-thumb');
    const prevValue = group.dataset.thumbValue;
    const nextValue = checked.value;
    const shouldAnimate = wasVisible && prevValue !== undefined && prevValue !== nextValue;

    if (!shouldAnimate) {
      group.classList.remove('thumb-animate');
    }

    group.style.setProperty('--thumb-x', `${activeOption.offsetLeft}px`);
    group.style.setProperty('--thumb-w', `${activeOption.offsetWidth}px`);
    group.style.setProperty('--thumb-y', `${activeOption.offsetTop}px`);
    group.style.setProperty('--thumb-h', `${activeOption.offsetHeight}px`);
    group.classList.add('has-thumb');
    group.dataset.thumbValue = nextValue;

    if (!shouldAnimate) {
      void group.offsetWidth;
      const raf = requestAnimationFrame(() => {
        thumbRafs.delete(group);
        if (group.classList.contains('has-thumb')) {
          group.classList.add('thumb-animate');
        }
      });
      thumbRafs.set(group, raf);
    }
  }

  function syncAllThumbs() {
    syncSegmentedThumb($('task-tier'));
    syncSegmentedThumb($('max-fanout'));
    syncSegmentedThumb($('external-agent-enabled'));
    syncSegmentedThumb($('external-agent-scope'));
  }

  const THEME_VAR_KEY_RE = /^--[a-zA-Z0-9_-]+$/;
  const THEME_UNSAFE_VAL_RE = /[{};<>]/;
  const COLOR_NUM_PATTERN = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?%?';
  const RGB_COLOR_RE = new RegExp(
    `^rgba?\\(\\s*(${COLOR_NUM_PATTERN})\\s*[,\\s]\\s*(${COLOR_NUM_PATTERN})\\s*[,\\s]\\s*(${COLOR_NUM_PATTERN})(?:\\s*[,/]\\s*(${COLOR_NUM_PATTERN}))?\\s*\\)$`,
    'i',
  );
  const SRGB_COLOR_RE = new RegExp(
    `^color\\(\\s*srgb\\s+(${COLOR_NUM_PATTERN})\\s+(${COLOR_NUM_PATTERN})\\s+(${COLOR_NUM_PATTERN})(?:\\s*/\\s*(${COLOR_NUM_PATTERN}))?\\s*\\)$`,
    'i',
  );

  function parseColorChannel(raw, max) {
    if (typeof raw !== 'string') return NaN;
    const num = Number.parseFloat(raw);
    if (!Number.isFinite(num)) return NaN;
    const normalized = raw.endsWith('%') ? num / 100 : num / max;
    return Math.min(1, Math.max(0, normalized));
  }

  function parseComputedRgb(color) {
    if (typeof color !== 'string') return null;
    const trimmed = color.trim();
    if (!trimmed) return null;
    let match = RGB_COLOR_RE.exec(trimmed);
    let max = 255;
    if (!match) {
      match = SRGB_COLOR_RE.exec(trimmed);
      max = 1;
    }
    if (!match) return null;
    if (match[4] !== undefined) {
      const alpha = parseColorChannel(match[4], 1);
      if (!Number.isFinite(alpha) || alpha <= 0) return null;
    }
    const r = parseColorChannel(match[1], max);
    const g = parseColorChannel(match[2], max);
    const b = parseColorChannel(match[3], max);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
    return [r, g, b];
  }

  function initHostThemeSync() {
    const root = document.documentElement;
    if (!root) return;

    if (typeof window.addEventListener === 'function' && !window.__batonThemeBound) {
      window.__batonThemeBound = true;
      window.addEventListener('message', (event) => {
        if (event.data?.type !== 'theme-change') return;
        if (event.source && event.source !== window.parent && event.source !== window) return;
        const vars = event.data?.payload?.cssVariables;
        if (!vars || typeof vars !== 'object') return;
        const style = root.style;
        if (!style) return;
        for (const [key, value] of Object.entries(vars)) {
          if (!THEME_VAR_KEY_RE.test(key) || typeof value !== 'string') continue;
          const trimmed = value.trim();
          if (!trimmed || trimmed.length > 512 || THEME_UNSAFE_VAL_RE.test(trimmed)) continue;
          style.setProperty(key, trimmed);
        }
      });
    }

    const darkSchemeQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

    function syncScheme() {
      const hasHostBg = Boolean(root.style.getPropertyValue('--background').trim());
      let theme = null;
      if (hasHostBg) {
        const rgb = parseComputedRgb(window.getComputedStyle(root).backgroundColor);
        if (rgb) {
          const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
          theme = lum < 0.5 ? 'dark' : 'light';
        }
      }
      if (!theme) {
        theme = darkSchemeQuery?.matches ? 'dark' : 'light';
      }
      if (root.dataset.theme !== theme) {
        root.dataset.theme = theme;
      }
    }

    let themeThumbRaf = 0;
    function scheduleThumbSync() {
      if (themeThumbRaf) cancelAnimationFrame(themeThumbRaf);
      themeThumbRaf = requestAnimationFrame(() => {
        themeThumbRaf = 0;
        syncAllThumbs();
      });
    }

    syncScheme();

    if (typeof MutationObserver === 'function') {
      const styleObserver = new MutationObserver(() => {
        syncScheme();
        scheduleThumbSync();
      });
      styleObserver.observe(root, { attributes: true, attributeFilter: ['style'] });
    }

    if (darkSchemeQuery) {
      const handleSchemeChange = () => {
        if (!root.style.getPropertyValue('--background').trim()) {
          syncScheme();
        }
      };
      if (typeof darkSchemeQuery.addEventListener === 'function') {
        darkSchemeQuery.addEventListener('change', handleSchemeChange);
      } else if (typeof darkSchemeQuery.addListener === 'function') {
        darkSchemeQuery.addListener(handleSchemeChange);
      }
    }

    document.fonts?.ready?.then(() => scheduleThumbSync()).catch(() => {});
  }

  function valid(flag) {
    if (!flag) {
      const err = new Error('incomplete');
      err.isIncomplete = true;
      throw err;
    }
  }

  function toErrorInfo(err) {
    return {
      code: text(err?.code) ? err.code : null,
      rawError: err?.isIncomplete ? null : (text(err?.rawError) ? err.rawError : (text(err?.message) ? err.message : null)),
      status: Number.isInteger(err?.status) ? err.status : null,
    };
  }

  function resolveError(info) {
    if (info?.code) {
      const codeKey = `errorCode.${info.code}`;
      const dict = I18n.MESSAGES[lang] || I18n.MESSAGES['zh-CN'];
      if (Object.hasOwn(dict, codeKey)) return dict[codeKey];
    }
    if (text(info?.rawError)) return info.rawError;
    if (info?.status) return t('error.httpStatus', { status: info.status });
    return t('error.incompleteData');
  }

  function readSettings(data) {
    const model = data?.settings?.model;
    const taskTier = data?.settings?.taskTier;
    const { research, self, maxFanout: maxFanoutOverride = null } = data?.overrides ?? {};
    valid(isModel(model) && isTaskTier(taskTier) && isOverride(research) && isOverride(self));
    const rawRouting = data?.subagentRouting;
    if (rawRouting !== undefined) {
      valid(rawRouting && typeof rawRouting === 'object'
        && isSubagentModelValue(rawRouting.researchModel)
        && isSubagentModelValue(rawRouting.workerModel));
    }
    const subagentRouting = {
      researchModel: rawRouting ? normalizeSubagentModel(rawRouting.researchModel) : model,
      workerModel: rawRouting ? normalizeSubagentModel(rawRouting.workerModel) : model,
    };
    const rawFanout = typeof data?.maxFanout === 'number'
      ? String(data.maxFanout)
      : (typeof data?.maxFanout === 'string' ? data.maxFanout.trim().toLowerCase() : 'auto');
    const maxFanout = isMaxFanout(rawFanout) ? rawFanout : 'auto';
    const effectiveFanoutCap = Number.isInteger(data?.effectiveFanoutCap)
      ? data.effectiveFanoutCap
      : (maxFanout === 'auto' ? 10 : Number.parseInt(maxFanout, 10));
    const fanoutMode = data?.fanoutMode === 'fixed' || data?.fanoutMode === 'auto'
      ? data.fanoutMode
      : (maxFanout === 'auto' ? 'auto' : 'fixed');
    const fanoutSource = ['auto', 'panel', 'env'].includes(data?.fanoutSource)
      ? data.fanoutSource
      : (maxFanout === 'auto' ? 'auto' : 'panel');
    return {
      settings: { model, taskTier },
      subagentRouting,
      overrides: {
        research,
        self,
        maxFanout: text(maxFanoutOverride) ? maxFanoutOverride.trim() : null,
      },
      maxFanout,
      effectiveFanoutCap,
      fanoutMode,
      fanoutSource,
    };
  }

  async function request(path, body) {
    const response = await fetchLocal(path, body === undefined ? { method: 'GET', cache: 'no-store' } : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const err = new Error(text(data?.error) ? data.error : `HTTP ${response.status}`);
      err.code = text(data?.code) ? data.code : null;
      err.rawError = text(data?.error) ? data.error : null;
      err.status = response.status;
      throw err;
    }
    valid(data && typeof data === 'object');
    return data;
  }

  function write(id, message, tone = '') {
    const el = $(id);
    if (!el) return;
    if (el.textContent !== message) el.textContent = message;
    el.dataset.tone = tone;
  }

  function middleTruncatePath(fullPath, maxChars = 44) {
    if (!text(fullPath)) return '';
    const trimmed = fullPath.trim();
    if (trimmed.length <= maxChars) return trimmed;
    const sep = trimmed.includes('\\') ? '\\' : '/';
    const parts = trimmed.split(/[\\/]/).filter(Boolean);
    if (parts.length >= 4) {
      const prefix = /^[A-Za-z]:/.test(parts[0]) ? `${parts[0]}${sep}` : (trimmed.startsWith(sep) ? sep : `${parts[0]}${sep}`);
      const tail = parts.slice(-2).join(sep);
      const candidate = `${prefix}…${sep}${tail}`;
      if (candidate.length <= maxChars + 8) return candidate;
    }
    const keepStart = Math.max(8, Math.floor((maxChars - 1) * 0.4));
    const keepEnd = Math.max(10, maxChars - 1 - keepStart);
    return `${trimmed.slice(0, keepStart)}…${trimmed.slice(-keepEnd)}`;
  }

  const isExternalAgentDirty = () => {
    if (!state || !draft) return false;
    const ext = state.externalAgent || DEFAULT_EXTERNAL_AGENT;
    const draftExt = draft.externalAgent || DEFAULT_EXTERNAL_AGENT;
    return EXTERNAL_AGENT_KEYS.some(key => draftExt[key] !== ext[key]);
  };
  const dirtyCount = () => {
    if (!state || !draft) return 0;
    const ext = state.externalAgent || DEFAULT_EXTERNAL_AGENT;
    const draftExt = draft.externalAgent || DEFAULT_EXTERNAL_AGENT;
    let extChanges = 0;
    for (const key of EXTERNAL_AGENT_KEYS) {
      if (draftExt[key] !== ext[key]) extChanges += 1;
    }
    return Number(draft.researchModel !== state.subagentRouting.researchModel)
      + Number(draft.workerModel !== state.subagentRouting.workerModel)
      + Number(draft.taskTier !== state.settings.taskTier)
      + Number(draft.maxFanout !== state.maxFanout)
      + Number(draft.orchestratorMode !== state.orchestratorMode)
      + extChanges;
  };
  const hasSlugError = () => slugErrors.research || slugErrors.worker;
  const hasExtFieldError = () => Object.values(extFieldErrors).some(Boolean);
  const hasFormError = () => hasSlugError() || hasExtFieldError();
  const isDirty = () => dirtyCount() > 0;
  const editable = () => !!state && !busy && release?.status !== 'updated';

  function formatOverrideList() {
    if (!state) return '';
    const { research, self } = state.overrides;
    const envNames = state.envVarNames || {};
    const researchSource = text(envNames.researchModel) ? ` (${envNames.researchModel})` : '';
    const selfSource = text(envNames.selfModel) ? ` (${envNames.selfModel})` : '';
    const items = [
      research && t('override.roleResearch', { model: research, source: researchSource }),
      self && t('override.roleSelf', { model: self, source: selfSource }),
    ].filter(Boolean);
    return items.join(lang === 'zh-CN' ? '、' : ', ');
  }

  function renderEffectiveStatus() {
    if (!state) {
      write('effective-worker', t(loadError ? 'effective.disconnected' : 'effective.pending'));
      write('effective-policy', '');
      return;
    }

    const rt = state.runtime || {};
    const guard = state.guard || {};
    const overrideItems = formatOverrideList();

    const routing = state.subagentRouting || { researchModel: state.settings.model, workerModel: state.settings.model };
    const formatEffectiveRole = value => {
      if (value === 'auto') return t('effective.roleAuto');
      if (isCustomSlug(value)) return t('effective.roleCustom', { slug: value });
      return value;
    };

    let workerLine;
    if (guard.lite) {
      workerLine = t('effective.nativeLite');
    } else if (overrideItems) {
      workerLine = t('effective.envOverride', { items: overrideItems });
    } else if (routing.researchModel !== 'auto' || routing.workerModel !== 'auto') {
      if (routing.researchModel === routing.workerModel && EFFECTIVE_MODEL_KEYS[routing.workerModel]) {
        workerLine = t(EFFECTIVE_MODEL_KEYS[routing.workerModel]);
      } else {
        workerLine = t('effective.dualRoute', {
          research: formatEffectiveRole(routing.researchModel),
          worker: formatEffectiveRole(routing.workerModel),
        });
      }
    } else if (text(rt.hydrogenId)) {
      const envName = text(state.envVarNames?.hydrogenId) ? state.envVarNames.hydrogenId : 'BATON_HYDROGEN_ID';
      workerLine = t('effective.hydrogenId', { envName, id: rt.hydrogenId });
    } else if (rt.hasHydrogen === true) {
      const worker = t('effective.hydrogenWorker');
      workerLine = text(rt.capabilitySource) ? t('effective.withSource', { worker, source: rt.capabilitySource }) : worker;
    } else if (rt.hasHydrogen === false) {
      const worker = t('effective.flashFallback');
      workerLine = text(rt.capabilitySource) ? t('effective.withSource', { worker, source: rt.capabilitySource }) : worker;
    } else {
      workerLine = t('effective.autoPending');
    }
    write('effective-worker', workerLine);

    const envTier = text(guard.taskTierOverride) ? guard.taskTierOverride : null;
    const tierPart = envTier
      ? t('effective.tierEnv', { tier: envTier })
      : state.settings.taskTier === 'auto'
        ? t('effective.tierAuto', { tier: 'M' })
        : t('effective.tierFixed', { tier: state.settings.taskTier });

    const envFanout = text(state.overrides?.maxFanout) ? state.overrides.maxFanout : null;
    const fanoutPart = envFanout
      ? t('effective.fanoutEnv', { cap: state.effectiveFanoutCap ?? envFanout })
      : state.maxFanout === 'auto'
        ? t('effective.fanoutAuto', { cap: state.effectiveFanoutCap ?? 10 })
        : t('effective.fanoutFixed', { cap: state.effectiveFanoutCap ?? state.maxFanout });

    let guardKey = 'effective.guardNormal';
    if (guard.mode === 'off') guardKey = 'effective.guardOff';
    else if (guard.mode === 'shadow') guardKey = 'effective.guardShadow';
    else if (guard.lite) guardKey = 'effective.guardLite';

    let policyLine = t('effective.policyLine', { tierPart, fanoutPart, guardPart: t(guardKey) });
    if (state.externalAgent?.enabled) {
      const extCliLabel = t(`externalAgent.cli.${state.externalAgent.cli}`);
      const extScopeLabel = t(`externalAgent.scope.${state.externalAgent.scope}`);
      policyLine = `${policyLine} · ${t('externalAgent.effectiveSummary', { cli: extCliLabel, scope: extScopeLabel })}`;
    }
    write('effective-policy', policyLine);

    const orch = state.orchestrator;
    const orchActive = Boolean(orch?.active || guard.lite);
    const orchBadge = $('orch-badge');
    if (orchBadge) {
      orchBadge.hidden = !orchActive;
      if (orchActive) {
        const policy = orch?.policy === 'lite-full' ? 'lite-full' : 'coexist';
        orchBadge.dataset.policy = policy;
        const badgeLabel = t(policy === 'lite-full' ? 'orch.badgeLiteFull' : 'orch.badgeCoexist');
        const details = [text(orch?.source) ? orch.source : null, text(orch?.model) ? orch.model : null].filter(Boolean).join(' · ');
        orchBadge.textContent = details ? t('orch.badgeMeta', { badge: badgeLabel, details }) : badgeLabel;
      }
    }

    const fb = state.routeFallback;
    const fbBanner = $('route-fallback-banner');
    if (fbBanner) {
      const fbActive = Boolean(fb?.active);
      fbBanner.hidden = !fbActive;
      if (fbActive) {
        const from = text(fb.from) ? fb.from : 'flash';
        const to = text(fb.to) ? fb.to : 'inherit';
        const isLevel1 = fb.level === 1 || (fb.level !== 2 && to !== 'inherit');
        const msgKey = isLevel1
          ? (text(fb.reason) ? 'fallback.level1Banner' : 'fallback.level1BannerNoReason')
          : (text(fb.reason) ? 'fallback.banner' : 'fallback.bannerNoReason');
        const msg = t(msgKey, { from, to, reason: fb.reason });
        write('route-fallback-text', msg);
      }
      if ($('reset-fallback')) $('reset-fallback').disabled = !editable() || !fbActive;
    }
  }

  function renderOrchModeDesc() {
    if (!state || !draft) {
      write('orchestrator-mode-desc', t('orchMode.desc.pending'));
      return;
    }
    const envMode = text(state.orchestratorModeEnvOverride) ? state.orchestratorModeEnvOverride : null;
    const activeMode = draft.orchestratorMode === 'lite-full' ? 'lite-full' : 'coexist';
    const desc = t(activeMode === 'lite-full' ? 'orchMode.desc.liteFull' : 'orchMode.desc.coexist');
    if (envMode && isOrchMode(envMode)) {
      const envDesc = t(envMode === 'lite-full' ? 'orchMode.desc.liteFull' : 'orchMode.desc.coexist');
      const envName = text(state.envVarNames?.orchestratorMode) ? state.envVarNames.orchestratorMode : 'BATON_ORCHESTRATOR_MODE';
      write('orchestrator-mode-desc', t('orchMode.desc.envOverride', { envName, mode: envMode, desc: envDesc }));
    } else {
      write('orchestrator-mode-desc', desc);
    }
  }

  function formatTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 10_000) return `${(num / 1000).toFixed(1)}k`;
    return num.toLocaleString('en-US');
  }

  function renderTelemetry() {
    for (const btn of roiScopeButtons()) {
      btn.setAttribute('aria-pressed', String(btn.dataset.roiScope === roiScope));
    }
    const bucket = state?.telemetry?.[roiScope] || state?.telemetry?.recent7d || null;
    if (!bucket) {
      write('roi-offloaded', '0');
      write('roi-offloaded-sub', '—');
      write('roi-blocked', '0');
      write('roi-blocked-sub', '—');
      write('roi-glue', '0');
      write('roi-glue-sub', '—');
      write('roi-tokens', '0');
      write('roi-friction', '—');
      if ($('friction-hint')) $('friction-hint').hidden = true;
      return;
    }
    const offloaded = Number(bucket.totalOffloaded) || (Number(bucket.researchDispatched || 0) + Number(bucket.selfDispatched || 0));
    const blocked = Number(bucket.dumpsBlocked || 0) + Number(bucket.shellBypassBlocked || 0)
      + Number(bucket.thrashBlocked || 0) + Number(bucket.buildBlocked || 0);
    const rate = Math.round(Number(bucket.frictionRate || 0));
    write('roi-offloaded', String(offloaded));
    write('roi-offloaded-sub', t('telemetry.offloadedSub', {
      research: Number(bucket.researchDispatched || 0),
      self: Number(bucket.selfDispatched || 0),
    }));
    write('roi-blocked', String(blocked));
    write('roi-blocked-sub', t('telemetry.blockedSub', {
      dumps: Number(bucket.dumpsBlocked || 0),
      shell: Number(bucket.shellBypassBlocked || 0),
      thrash: Number(bucket.thrashBlocked || 0),
    }));
    write('roi-glue', String(Number(bucket.glueExempted || 0)));
    write('roi-glue-sub', t('telemetry.glueSub', {
      direct: Number(bucket.directBypasses || 0),
      fallback: Number(bucket.routeFallbacks || 0),
    }));
    write('roi-tokens', formatTokens(bucket.estimatedTokensSaved || 0));
    write('roi-friction', t('telemetry.frictionSub', {
      rate,
      denied: Number(bucket.totalDenied || 0),
      total: Number(bucket.totalAllowed || 0) + Number(bucket.totalDenied || 0),
    }));
    const hintEl = $('friction-hint');
    if (hintEl) {
      hintEl.hidden = !bucket.frictionHint;
      if (bucket.frictionHint) write('friction-hint', t('telemetry.frictionHint', { rate }));
    }
  }

  function renderEmergency() {
    const canAct = editable();
    const bt = state?.bypassTurn;
    const armed = Boolean(bt?.armed && Number(bt?.remainingMs || 0) > 0);
    const bypassBtn = $('bypass-turn-btn');
    if (bypassBtn) {
      bypassBtn.disabled = !canAct;
      bypassBtn.classList.toggle('armed', armed);
      const mins = Math.max(1, Math.ceil(Number(bt?.remainingMs || 0) / 60000));
      write('bypass-turn-label', armed ? t('emergency.bypassArmed', { mins }) : t('emergency.bypassArm'));
    }

    const lh = state?.lockHealth;
    const cleanBtn = $('clean-locks-btn');
    if (cleanBtn) {
      cleanBtn.disabled = !canAct;
      write('clean-locks-label', t('emergency.cleanLocks', { count: Number(lh?.totalLocks || 0) }));
    }
    if ($('lock-health-desc')) {
      if (!state || !lh) {
        write('lock-health-desc', t('emergency.locksPending'));
      } else {
        write('lock-health-desc', t('emergency.locksSummary', {
          total: Number(lh.totalLocks || 0),
          stale: Number(lh.staleLocks || 0),
          build: t(lh.buildLockActive ? 'emergency.buildActive' : 'emergency.buildIdle'),
          claims: Number(lh.activeBatchClaimsSessions || 0),
        }));
      }
    }
    const emEl = $('emergency-feedback');
    if (emEl) {
      if (emergencyStatus) {
        const msg = emergencyStatus.key === 'feedback.actionFailed'
          ? t('feedback.actionFailed', { message: resolveError(emergencyStatus.error) })
          : t(emergencyStatus.key, emergencyStatus.vars);
        emEl.hidden = false;
        write('emergency-feedback', msg, emergencyStatus.tone || '');
      } else {
        emEl.hidden = true;
        write('emergency-feedback', '', '');
      }
    }
  }

  function syncSelectWithModel(selectEl, value) {
    if (!selectEl) return;
    const existingCustom = selectEl.querySelector('option[data-custom-slug="true"]');
    if (isCustomSlug(value)) {
      const opt = existingCustom || document.createElement('option');
      opt.value = value;
      opt.dataset.customSlug = 'true';
      opt.textContent = t('routing.opt.custom', { slug: value });
      if (!existingCustom) selectEl.appendChild(opt);
      selectEl.value = value;
    } else {
      if (existingCustom) existingCustom.remove();
      selectEl.value = isModel(value) ? value : 'auto';
    }
  }

  function syncSlugInputsFromDraft() {
    const rInput = $('experimental-research-slug');
    const wInput = $('experimental-worker-slug');
    if (rInput && draft) rInput.value = isCustomSlug(draft.researchModel) ? draft.researchModel : '';
    if (wInput && draft) wInput.value = isCustomSlug(draft.workerModel) ? draft.workerModel : '';
  }

  function renderSubagentRouting(canEdit) {
    const researchSelect = $('research-model');
    const workerSelect = $('worker-model');
    if (researchSelect) {
      researchSelect.disabled = !canEdit;
      syncSelectWithModel(researchSelect, draft?.researchModel ?? 'auto');
    }
    if (workerSelect) {
      workerSelect.disabled = !canEdit;
      syncSelectWithModel(workerSelect, draft?.workerModel ?? 'auto');
    }

    const rInput = $('experimental-research-slug');
    const wInput = $('experimental-worker-slug');
    if (rInput) {
      rInput.disabled = !canEdit;
      rInput.setAttribute('aria-invalid', String(slugErrors.research));
      if (document.activeElement !== rInput && !slugErrors.research && draft) {
        const expected = isCustomSlug(draft.researchModel) ? draft.researchModel : '';
        if (rInput.value !== expected) rInput.value = expected;
      }
    }
    if (wInput) {
      wInput.disabled = !canEdit;
      wInput.setAttribute('aria-invalid', String(slugErrors.worker));
      if (document.activeElement !== wInput && !slugErrors.worker && draft) {
        const expected = isCustomSlug(draft.workerModel) ? draft.workerModel : '';
        if (wInput.value !== expected) wInput.value = expected;
      }
    }

    const rErr = $('experimental-research-error');
    if (rErr) {
      rErr.hidden = !slugErrors.research;
      if (slugErrors.research) write('experimental-research-error', t('experimental.slugInvalid'));
    }
    const wErr = $('experimental-worker-error');
    if (wErr) {
      wErr.hidden = !slugErrors.worker;
      if (slugErrors.worker) write('experimental-worker-error', t('experimental.slugInvalid'));
    }

    for (const btn of presetTargetButtons()) {
      btn.disabled = !canEdit;
      btn.setAttribute('aria-pressed', String(btn.dataset.presetTarget === presetTarget));
    }

    const presetsContainer = $('experimental-presets');
    if (presetsContainer) {
      const presets = Array.isArray(state?.experimentalModelPresets) && state.experimentalModelPresets.length > 0
        ? state.experimentalModelPresets
        : DEFAULT_EXPERIMENTAL_PRESETS;
      const currentButtons = [...presetsContainer.querySelectorAll('button[data-preset-slug]')];
      const matches = currentButtons.length === presets.length
        && currentButtons.every((b, idx) => b.dataset.presetSlug === presets[idx]);
      if (!matches) {
        presetsContainer.textContent = '';
        for (const slug of presets) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'button quiet small preset-btn';
          btn.dataset.presetSlug = slug;
          btn.textContent = slug;
          presetsContainer.appendChild(btn);
        }
      }
      for (const btn of presetsContainer.querySelectorAll('button[data-preset-slug]')) {
        btn.disabled = !canEdit;
      }
    }
  }

  function renderModelDesc() {
    if (!state || !draft) {
      write('model-desc', t('effort.pending'));
      return;
    }
    if (draft.researchModel !== 'auto' || draft.workerModel !== 'auto') {
      if (draft.researchModel === draft.workerModel && MODEL_DESC_KEYS[draft.workerModel]) {
        write('model-desc', t(MODEL_DESC_KEYS[draft.workerModel]));
        return;
      }
      const formatRoleSummary = val => {
        if (val === 'auto') return t('effective.roleAuto');
        if (isCustomSlug(val)) return t('effective.roleCustom', { slug: val });
        return val;
      };
      write('model-desc', t('model.desc.dualSummary', {
        research: formatRoleSummary(draft.researchModel),
        worker: formatRoleSummary(draft.workerModel),
      }));
      return;
    }
    const rt = state.runtime || {};
    const source = text(rt.capabilitySource) ? t('model.desc.source', { source: rt.capabilitySource }) : '';
    if (text(rt.hydrogenId)) {
      const envName = text(state.envVarNames?.hydrogenId) ? state.envVarNames.hydrogenId : 'BATON_HYDROGEN_ID';
      write('model-desc', t('model.desc.autoHydrogenId', { envName, id: rt.hydrogenId }));
    } else if (rt.hasHydrogen === true) {
      write('model-desc', t('model.desc.autoHydrogen', { source }));
    } else if (rt.hasHydrogen === false) {
      write('model-desc', t('model.desc.autoFlash', { source }));
    } else {
      write('model-desc', t('model.desc.autoUnknown'));
    }
  }

  function renderTaskTierDesc() {
    if (!state || !draft) {
      write('task-tier-desc', t('taskTier.desc.pending'));
      return;
    }
    const envTier = text(state.guard?.taskTierOverride) ? state.guard.taskTierOverride : null;
    if (draft.taskTier === 'auto') {
      if (envTier && TIER_DESC_KEYS[envTier]) {
        const envName = text(state.envVarNames?.taskTier) ? state.envVarNames.taskTier : 'BATON_TASK_TIER';
        write('task-tier-desc', t('taskTier.desc.autoEnv', { envName, tier: envTier, quota: t(TIER_DESC_KEYS[envTier]) }));
      } else {
        write('task-tier-desc', t('taskTier.desc.auto'));
      }
      return;
    }
    write('task-tier-desc', t(TIER_DESC_KEYS[draft.taskTier]));
  }

  function renderMaxFanoutDesc() {
    if (!state || !draft) {
      write('max-fanout-desc', t('maxFanout.desc.pending'));
      return;
    }
    const envFanout = text(state.overrides?.maxFanout) ? state.overrides.maxFanout : null;
    if (envFanout) {
      const desc = envFanout === 'auto'
        ? t('maxFanout.desc.auto', { cap: state.effectiveFanoutCap ?? 10 })
        : t('maxFanout.desc.fixed', { cap: state.effectiveFanoutCap ?? envFanout });
      const envName = text(state.envVarNames?.maxFanout) ? state.envVarNames.maxFanout : 'BATON_MAX_FANOUT';
      write('max-fanout-desc', t('maxFanout.desc.envOverride', { envName, value: envFanout, desc }));
      return;
    }
    if (draft.maxFanout === 'auto') {
      write('max-fanout-desc', t('maxFanout.desc.auto', { cap: 10 }));
      return;
    }
    write('max-fanout-desc', t('maxFanout.desc.fixed', { cap: draft.maxFanout }));
  }

  function renderOverrides() {
    if (!state) {
      $('override-badge').hidden = $('override-note').hidden = $('override-banner').hidden = true;
      return;
    }
    const modelItems = formatOverrideList();
    const fanoutOverride = text(state.overrides?.maxFanout) ? state.overrides.maxFanout : null;
    const fanoutSource = text(state.envVarNames?.maxFanout) ? ` (${state.envVarNames.maxFanout})` : '';
    const items = [
      modelItems,
      fanoutOverride && t('override.maxFanout', { value: fanoutOverride, source: fanoutSource }),
    ].filter(Boolean).join(lang === 'zh-CN' ? '、' : ', ');
    const hasBannerOverrides = items.length > 0;
    const hasTierOverride = text(state.guard?.taskTierOverride);
    $('override-badge').hidden = !(hasBannerOverrides || hasTierOverride || state.guard?.lite);
    $('override-note').hidden = $('override-banner').hidden = !hasBannerOverrides;
    if (hasBannerOverrides) {
      write('override-banner', t('override.banner', { items }));
      write('override-note', t('override.note', { items }));
    }
  }

  function renderInstallMeta() {
    if (!state) {
      const hasError = !!loadError;
      write('panel-version', t('version.pending'));
      $('panel-version').setAttribute('aria-label', t('version.ariaPending'));
      write('install-kind', t(hasError ? 'installKind.unknown' : 'installKind.detecting'));
      write('install-target', t(hasError ? 'install.targetDisconnected' : 'install.targetDetecting'));
      $('install-target').removeAttribute('title');
      $('copy-path').disabled = true;
      $('latest-release-link').hidden = true;
      return;
    }

    const panelVer = versionLabel(state.version);
    write('panel-version', panelVer);
    $('panel-version').setAttribute('aria-label', t('version.ariaLabel', { version: panelVer }));
    write('install-kind', t(INSTALL_KIND_KEYS[state.install.kind]));

    const rawTarget = text(state.install.target) ? state.install.target.trim() : '';
    if (rawTarget) {
      write('install-target', middleTruncatePath(rawTarget));
      $('install-target').setAttribute('title', rawTarget);
      $('copy-path').disabled = false;
    } else {
      write('install-target', t('install.targetUnknown'));
      $('install-target').removeAttribute('title');
      $('copy-path').disabled = true;
    }

    const latestVer = state.updateCheck?.latestVersion;
    const currentVer = state.install.version || state.version;
    const hasNewer = text(latestVer) && normalizeVersion(latestVer) !== normalizeVersion(currentVer);
    const releaseUrl = state.updateCheck?.releaseUrl;
    const safeUrl = hasNewer && text(releaseUrl) && /^https?:\/\//i.test(releaseUrl.trim()) ? releaseUrl.trim() : null;
    $('latest-release-link').hidden = !safeUrl;
    if (safeUrl) $('latest-release-link').setAttribute('href', safeUrl);
    else $('latest-release-link').removeAttribute('href');
  }

  function renderUnsupportedReason() {
    const code = state.install.reasonCode;
    if (text(code)) {
      const key = `reasonCode.${code}`;
      const dict = I18n.MESSAGES[lang] || I18n.MESSAGES['zh-CN'];
      if (Object.hasOwn(dict, key)) return dict[key];
    }
    if (text(state.install.reason)) return state.install.reason;
    return t('update.unsupportedFallback');
  }

  function syncExternalInputsFromDraft() {
    const ext = draft?.externalAgent || state?.externalAgent || DEFAULT_EXTERNAL_AGENT;
    for (const [field, inputId] of EXTERNAL_AGENT_MODEL_INPUTS) {
      const el = $(inputId);
      if (el) el.value = ext[field] ?? '';
    }
    for (const [field, inputId] of EXTERNAL_AGENT_BASE_URL_INPUTS) {
      const el = $(inputId);
      if (el) el.value = ext[field] ?? '';
    }
  }

  function renderExternalAgent() {
    const canEdit = editable();
    const ext = draft?.externalAgent || state?.externalAgent || DEFAULT_EXTERNAL_AGENT;
    const subDisabled = !ext.enabled;
    const subContainer = $('external-agent-subcontrols');
    if (subContainer) subContainer.classList.toggle('is-disabled', subDisabled);

    for (const radio of extEnabledRadios()) {
      radio.disabled = !canEdit;
      radio.checked = !!draft && radio.value === String(ext.enabled);
    }
    const cliSelect = $('external-agent-cli');
    if (cliSelect) {
      cliSelect.disabled = !canEdit || subDisabled;
      if (cliSelect.value !== ext.cli) cliSelect.value = ext.cli;
    }
    for (const radio of extScopeRadios()) {
      radio.disabled = !canEdit || subDisabled;
      radio.checked = !!draft && radio.value === ext.scope;
    }

    for (const panel of extCliPanels()) {
      panel.hidden = panel.dataset.cliPanel !== ext.cli;
    }

    const allowBypassRow = $('external-agent-allow-bypass-row');
    if (allowBypassRow) allowBypassRow.hidden = ext.cli === 'local';
    const allowBypassEl = $('external-agent-allow-bypass');
    if (allowBypassEl) {
      allowBypassEl.disabled = !canEdit || subDisabled;
      allowBypassEl.checked = Boolean(ext.allowBypass);
    }

    const presetsMap = (state?.externalAgentLocalPresets && typeof state.externalAgentLocalPresets === 'object')
      ? state.externalAgentLocalPresets
      : EXTERNAL_AGENT_LOCAL_PRESETS;
    const comparableLocalUrl = normalizeComparableBaseUrl(ext.localBaseUrl);
    for (const btn of extLocalPresetButtons()) {
      const presetKey = btn.dataset.localPreset;
      const presetUrl = text(presetsMap?.[presetKey]) ? presetsMap[presetKey].trim() : (btn.dataset.localUrl || '');
      if (presetUrl && btn.dataset.localUrl !== presetUrl) btn.dataset.localUrl = presetUrl;
      btn.disabled = !canEdit || subDisabled;
      btn.setAttribute('aria-pressed', String(Boolean(comparableLocalUrl && comparableLocalUrl === normalizeComparableBaseUrl(presetUrl))));
    }

    const agents = state?.externalAgentAvailability?.agents;
    const localInfo = agents?.local;
    const detectedLocalModel = text(localInfo?.detectedModel) ? localInfo.detectedModel.trim() : '';

    for (const [field, inputId, errorId] of EXTERNAL_AGENT_MODEL_INPUTS) {
      const el = $(inputId);
      const hasErr = Boolean(extFieldErrors[field]);
      if (el) {
        el.disabled = !canEdit || subDisabled;
        el.setAttribute('aria-invalid', String(hasErr));
        if (document.activeElement !== el && !hasErr) {
          const expected = ext[field] ?? '';
          if (el.value !== expected) el.value = expected;
        }
        if (field === 'localModel') {
          el.setAttribute('placeholder', detectedLocalModel
            ? t('externalAgent.localModelAutoPlaceholder', { model: detectedLocalModel })
            : t('externalAgent.localModelPlaceholder'));
        }
      }
      const errEl = $(errorId);
      if (errEl) {
        errEl.hidden = !hasErr;
        if (hasErr) write(errorId, t('externalAgent.invalidModel'));
      }
    }

    for (const [field, inputId, errorId] of EXTERNAL_AGENT_BASE_URL_INPUTS) {
      const el = $(inputId);
      const hasErr = Boolean(extFieldErrors[field]);
      if (el) {
        el.disabled = !canEdit || subDisabled;
        el.setAttribute('aria-invalid', String(hasErr));
        if (document.activeElement !== el && !hasErr) {
          const expected = ext[field] ?? '';
          if (el.value !== expected) el.value = expected;
        }
      }
      const errEl = $(errorId);
      if (errEl) {
        errEl.hidden = !hasErr;
        if (hasErr) write(errorId, t('externalAgent.invalidBaseUrl'));
      }
    }

    const localConcEl = $('external-agent-local-concurrency');
    if (localConcEl) {
      localConcEl.disabled = !canEdit || subDisabled;
      const concStr = String(ext.localMaxConcurrency ?? DEFAULT_EXTERNAL_AGENT.localMaxConcurrency);
      if (localConcEl.value !== concStr) localConcEl.value = concStr;
    }
    const localCtxEl = $('external-agent-local-context');
    if (localCtxEl) {
      localCtxEl.disabled = !canEdit || subDisabled;
      const ctxStr = String(ext.localContextTokens ?? DEFAULT_EXTERNAL_AGENT.localContextTokens);
      if (localCtxEl.value !== ctxStr) localCtxEl.value = ctxStr;
    }
    const localStripEl = $('external-agent-local-strip-thinking');
    if (localStripEl) {
      localStripEl.disabled = !canEdit || subDisabled;
      localStripEl.checked = Boolean(ext.localStripThinking);
    }

    const remoteWarnEl = $('external-agent-local-remote-warn');
    if (remoteWarnEl) {
      const showRemoteWarn = ext.cli === 'local'
        && text(ext.localBaseUrl)
        && isValidExternalBaseUrl(ext.localBaseUrl)
        && !isLoopbackBaseUrl(ext.localBaseUrl);
      remoteWarnEl.hidden = !showRemoteWarn;
    }

    const refreshBtn = $('refresh-external-agents');
    if (refreshBtn) {
      refreshBtn.disabled = !state || busy === 'refreshExternal' || busy === 'load' || busy === 'update';
      write('refresh-external-agents-label', t(busy === 'refreshExternal' ? 'externalAgent.refreshing' : 'externalAgent.refresh'));
    }

    const badge = $('external-agent-status-badge');
    if (badge) {
      const info = agents?.[ext.cli];
      if (!info) {
        badge.dataset.available = 'unknown';
        badge.textContent = t('externalAgent.status.pending');
        badge.removeAttribute('title');
      } else if (ext.cli === 'local') {
        if (info.available) {
          badge.dataset.available = 'true';
          const modelLabel = text(info.detectedModel)
            ? info.detectedModel.trim()
            : (text(info.version) && info.version.trim() !== 'ready' ? info.version.trim() : '');
          const ctxTokens = Number(info.contextLength) || 0;
          const ctxK = ctxTokens >= 1024 ? Math.round(ctxTokens / 1024) : 0;
          if (modelLabel && ctxK > 0) {
            badge.textContent = t('externalAgent.status.localOnlineWithCtx', { model: modelLabel, ctxK });
          } else if (modelLabel) {
            badge.textContent = t('externalAgent.status.localOnline', { model: modelLabel });
          } else {
            badge.textContent = t('externalAgent.status.localOnlineSimple');
          }
          const tip = text(info.baseUrl) ? info.baseUrl.trim() : (text(info.path) ? info.path.trim() : '');
          if (tip) badge.setAttribute('title', tip);
          else badge.removeAttribute('title');
        } else {
          badge.dataset.available = 'false';
          badge.textContent = t('externalAgent.status.localOffline');
          if (text(info.error)) badge.setAttribute('title', info.error.trim());
          else badge.removeAttribute('title');
        }
      } else if (info.available) {
        badge.dataset.available = 'true';
        badge.textContent = text(info.version)
          ? t('externalAgent.status.installed', { version: info.version.trim() })
          : t('externalAgent.status.installedNoVersion');
        if (text(info.path)) badge.setAttribute('title', info.path.trim());
        else badge.removeAttribute('title');
      } else {
        badge.dataset.available = 'false';
        badge.textContent = t('externalAgent.status.missing');
        if (text(info.error)) badge.setAttribute('title', info.error.trim());
        else badge.removeAttribute('title');
      }
    }

    if (!state || !draft) {
      write('external-agent-desc', t('externalAgent.desc.pending'));
    } else if (!ext.enabled) {
      write('external-agent-desc', t('externalAgent.desc.off'));
    } else {
      write('external-agent-desc', t('externalAgent.desc.on', {
        scope: t(`externalAgent.scope.${ext.scope}`),
        cli: t(`externalAgent.cli.${ext.cli}`),
        bypass: (ext.allowBypass && ext.cli !== 'local') ? t('externalAgent.desc.bypassSuffix') : '',
      }));
    }
  }

  function render() {
    const count = dirtyCount();
    const dirty = count > 0;
    const canEdit = editable();
    const updatedLocked = release?.status === 'updated';

    if (loadError) {
      write('connection-text', t('connection.error', { message: resolveError(loadError) }));
    } else if (busy === 'load') {
      write('connection-text', t('connection.loading'));
    }

    renderSubagentRouting(canEdit);
    for (const radio of tierRadios()) {
      radio.disabled = !canEdit;
      radio.checked = !!draft && radio.value === draft.taskTier;
    }
    for (const radio of fanoutRadios()) {
      radio.disabled = !canEdit;
      radio.checked = !!draft && radio.value === draft.maxFanout;
    }
    for (const btn of orchModeButtons()) {
      btn.disabled = !canEdit;
      btn.setAttribute('aria-pressed', String(!!draft && btn.dataset.orchMode === draft.orchestratorMode));
    }
    syncAllThumbs();

    if (state) {
      const { research, self } = state.overrides;
      const showGuard = draft.researchModel === 'pro'
        || draft.workerModel === 'pro'
        || research === 'pro'
        || self === 'pro';
      $('pro-guard').hidden = !showGuard;
      const descIds = `model-desc${showGuard ? ' pro-guard' : ''}`;
      $('research-model')?.setAttribute('aria-describedby', descIds);
      $('worker-model')?.setAttribute('aria-describedby', descIds);
    } else {
      $('pro-guard').hidden = true;
      $('research-model')?.setAttribute('aria-describedby', 'model-desc');
      $('worker-model')?.setAttribute('aria-describedby', 'model-desc');
    }

    renderEffectiveStatus();
    renderModelDesc();
    renderTaskTierDesc();
    renderMaxFanoutDesc();
    renderOrchModeDesc();
    renderExternalAgent();
    renderTelemetry();
    renderEmergency();
    renderOverrides();
    renderInstallMeta();

    $('reload-lock-hint').hidden = !updatedLocked;
    if (updatedLocked) write('reload-lock-hint', t('lock.reloadRequired'));

    $('reset').disabled = !canEdit || (
      draft?.researchModel === 'auto'
      && draft?.workerModel === 'auto'
      && draft?.taskTier === 'auto'
      && draft?.maxFanout === 'auto'
      && !hasSlugError()
    );
    $('discard').disabled = !canEdit || (!dirty && !hasFormError());
    $('save').disabled = !canEdit || !dirty || hasFormError();
    $('save-label').textContent = t(busy === 'save' ? 'action.saving' : 'action.save');

    const saveBarVisible = !!state && (dirty || busy === 'save');
    $('save-bar').hidden = !saveBarVisible;
    if (saveBarVisible) {
      write('unsaved-count', t('saveBar.unsaved', { count: Math.max(count, 1) }));
    }

    const saveStateKey = !state ? (busy ? 'state.loading' : 'state.disconnected')
      : busy === 'save' ? 'state.saving'
      : dirty ? 'state.dirty'
      : 'state.saved';
    const saveStateTone = !state ? '' : busy === 'save' ? 'busy' : dirty ? 'dirty' : 'ok';
    write('save-state', t(saveStateKey), saveStateTone);

    const feedbackEl = $('settings-feedback');
    if (settingsStatus) {
      const msg = settingsStatus.key === 'feedback.saveFailed'
        ? t('feedback.saveFailed', { message: resolveError(settingsStatus.error) })
        : t(settingsStatus.key);
      feedbackEl.hidden = false;
      write('settings-feedback', msg, settingsStatus.tone || '');
    } else {
      feedbackEl.hidden = true;
      write('settings-feedback', '', '');
    }

    const latestVer = state?.updateCheck?.latestVersion;
    const currentVer = state?.install?.version || state?.version;
    const hasNewer = text(latestVer) && text(currentVer) && normalizeVersion(latestVer) !== normalizeVersion(currentVer);
    const hasChecked = text(latestVer) && text(currentVer);

    $('update').hidden = updatedLocked;
    $('reload').hidden = !updatedLocked;
    $('update').disabled = !state?.install.canUpdate || !canEdit || dirty;
    $('update-label').textContent = t(
      busy === 'update' ? 'action.updating' : (hasNewer ? 'action.installUpdate' : 'action.update')
    );

    let updateMsg = t('update.default');
    let updateTone = '';
    if (busy === 'update') {
      updateMsg = t('update.checking');
      updateTone = 'busy';
    } else if (release) {
      updateTone = release.tone;
      if (release.status === 'current') {
        updateMsg = t('update.current', { version: versionLabel(release.version) });
      } else if (release.status === 'updated') {
        updateMsg = t('update.updated', {
          previous: versionLabel(release.previousVersion),
          version: versionLabel(release.version),
        });
      } else {
        updateMsg = t('update.failed', { message: resolveError(release.error) });
      }
    } else if (state && !state.install.canUpdate) {
      const reason = renderUnsupportedReason();
      updateMsg = hasNewer
        ? t('update.cachedNewerUnsupported', { version: versionLabel(latestVer), reason })
        : reason;
    } else if (dirty) {
      updateMsg = t('update.dirtyGuard');
    } else if (hasNewer) {
      updateMsg = t('update.cachedNewer', { version: versionLabel(latestVer) });
    } else if (hasChecked) {
      updateMsg = t('update.cachedLatest');
      updateTone = 'ok';
    }
    write('update-feedback', updateMsg, updateTone);

    $('copy-path-label').textContent = t(copiedPath ? 'action.copied' : 'action.copy');
    const copyUse = $('copy-path-icon')?.querySelector('use');
    if (copyUse) copyUse.setAttribute('href', copiedPath ? '#i-check' : '#i-copy');
  }

  function applyLanguage(nextLang, { persist = false } = {}) {
    lang = persist ? I18n.saveLang(nextLang) : (Object.hasOwn(I18n.MESSAGES, nextLang) ? nextLang : I18n.detectLang());
    document.documentElement.lang = lang;
    document.title = t('page.title');
    for (const el of document.querySelectorAll('[data-i18n]')) {
      el.textContent = t(el.dataset.i18n);
    }
    for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
      el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
    }
    for (const el of document.querySelectorAll('[data-i18n-title]')) {
      el.setAttribute('title', t(el.dataset.i18nTitle));
    }
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
      el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
    }
    for (const btn of document.querySelectorAll('.lang-switch button[data-lang]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.lang === lang));
    }
    render();
  }

  async function load() {
    busy = 'load';
    loadError = null;
    $('retry').hidden = true;
    $('retry').disabled = true;
    $('connection').hidden = false;
    $('connection').dataset.tone = '';
    render();
    try {
      const data = await request('/api/state');
      const config = readSettings(data);
      const install = data.install;
      valid(text(data.csrfToken) && text(data.version) && Object.hasOwn(INSTALL_KIND_KEYS, install?.kind) && typeof install.canUpdate === 'boolean');
      state = {
        ...config,
        experimentalModelPresets: Array.isArray(data.experimentalModelPresets) && data.experimentalModelPresets.length > 0
          ? data.experimentalModelPresets.filter(isCustomSlug)
          : DEFAULT_EXPERIMENTAL_PRESETS,
        version: data.version,
        csrfToken: data.csrfToken,
        install,
        runtime: data.runtime || null,
        guard: data.guard || null,
        updateCheck: data.updateCheck || null,
        orchestratorMode: isOrchMode(data.orchestratorMode) ? data.orchestratorMode : 'coexist',
        orchestratorModeEnvOverride: text(data.orchestratorModeEnvOverride) ? data.orchestratorModeEnvOverride : null,
        orchestrator: data.orchestrator || null,
        externalAgent: normalizeExternalAgent(data.externalAgent),
        externalAgentLocalPresets: (data.externalAgentLocalPresets && typeof data.externalAgentLocalPresets === 'object')
          ? data.externalAgentLocalPresets
          : EXTERNAL_AGENT_LOCAL_PRESETS,
        externalAgentLocalConcurrencyChoices: Array.isArray(data.externalAgentLocalConcurrencyChoices)
          ? data.externalAgentLocalConcurrencyChoices
          : EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES,
        externalAgentLocalContextChoices: Array.isArray(data.externalAgentLocalContextChoices)
          ? data.externalAgentLocalContextChoices
          : EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES,
        externalAgentBaseUrlClis: Array.isArray(data.externalAgentBaseUrlClis)
          ? data.externalAgentBaseUrlClis
          : EXTERNAL_AGENT_BASE_URL_CLIS,
        externalAgentAvailability: data.externalAgentAvailability || null,
        routeFallback: data.routeFallback || null,
        bypassTurn: data.bypassTurn || null,
        lockHealth: data.lockHealth || null,
        telemetry: data.telemetry || null,
        envVarNames: data.envVarNames || null,
      };
      draft = {
        ...config.settings,
        researchModel: config.subagentRouting.researchModel,
        workerModel: config.subagentRouting.workerModel,
        maxFanout: state.maxFanout,
        orchestratorMode: state.orchestratorMode,
        externalAgent: { ...state.externalAgent },
      };
      lastStandard = {
        research: isModel(draft.researchModel) ? draft.researchModel : 'auto',
        worker: isModel(draft.workerModel) ? draft.workerModel : 'auto',
      };
      slugErrors = { research: false, worker: false };
      extFieldErrors = {};
      syncSlugInputsFromDraft();
      syncExternalInputsFromDraft();
      const expDetails = $('experimental-model-details');
      if (expDetails && (isCustomSlug(draft.researchModel) || isCustomSlug(draft.workerModel))) {
        expDetails.open = true;
      }
      $('connection').hidden = true;
      settingsStatus = null;
      emergencyStatus = null;
    } catch (err) {
      loadError = toErrorInfo(err);
      $('connection').dataset.tone = 'error';
      $('retry').hidden = false;
      $('retry').disabled = false;
      settingsStatus = null;
    } finally {
      busy = '';
      render();
    }
  }

  async function copyInstallPath() {
    const target = state?.install?.target;
    if (!text(target)) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(target);
        ok = true;
      }
    } catch {}
    if (!ok) {
      const area = document.createElement('textarea');
      area.value = target;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { ok = document.execCommand('copy'); } catch {}
      area.remove();
    }
    if (ok) {
      copiedPath = true;
      if (copyTimer) clearTimeout(copyTimer);
      render();
      copyTimer = setTimeout(() => {
        copiedPath = false;
        copyTimer = null;
        render();
      }, 1500);
    }
  }

  for (const btn of document.querySelectorAll('.lang-switch button[data-lang]')) {
    btn.addEventListener('click', () => applyLanguage(btn.dataset.lang, { persist: true }));
  }

  function updateRoleFromSelect(role, rawValue) {
    if (!editable() || !isSubagentModelValue(rawValue)) return;
    const normalized = normalizeSubagentModel(rawValue);
    const field = role === 'research' ? 'researchModel' : 'workerModel';
    draft = { ...draft, [field]: normalized };
    if (isModel(normalized)) {
      lastStandard[role] = normalized;
      slugErrors[role] = false;
      const slugInput = $(role === 'research' ? 'experimental-research-slug' : 'experimental-worker-slug');
      if (slugInput) slugInput.value = '';
    }
    settingsStatus = null;
    render();
  }

  function updateRoleFromSlugInput(role, rawValue) {
    if (!editable()) return;
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
    const field = role === 'research' ? 'researchModel' : 'workerModel';
    if (!trimmed) {
      slugErrors[role] = false;
      draft = { ...draft, [field]: lastStandard[role] };
      settingsStatus = null;
      render();
      return;
    }
    if (!CUSTOM_MODEL_SLUG_RE.test(trimmed)) {
      slugErrors[role] = true;
      settingsStatus = null;
      render();
      return;
    }
    slugErrors[role] = false;
    const normalized = normalizeSubagentModel(trimmed);
    draft = { ...draft, [field]: normalized };
    if (isModel(normalized)) lastStandard[role] = normalized;
    settingsStatus = null;
    render();
  }

  $('retry').addEventListener('click', () => { if (!busy) void load(); });
  $('research-model')?.addEventListener('change', e => updateRoleFromSelect('research', e.target?.value));
  $('worker-model')?.addEventListener('change', e => updateRoleFromSelect('worker', e.target?.value));
  $('experimental-research-slug')?.addEventListener('input', e => updateRoleFromSlugInput('research', e.target?.value));
  $('experimental-worker-slug')?.addEventListener('input', e => updateRoleFromSlugInput('worker', e.target?.value));
  for (const btn of presetTargetButtons()) {
    btn.addEventListener('click', () => {
      if (!editable()) return;
      const next = btn.dataset.presetTarget;
      if (next !== 'research' && next !== 'worker') return;
      presetTarget = next;
      render();
    });
  }
  $('experimental-presets')?.addEventListener('click', e => {
    const btn = e.target?.closest?.('button[data-preset-slug]');
    if (!btn || !editable()) return;
    const slug = btn.dataset.presetSlug;
    if (!CUSTOM_MODEL_SLUG_RE.test(slug)) return;
    const role = presetTarget === 'research' ? 'research' : 'worker';
    const field = role === 'research' ? 'researchModel' : 'workerModel';
    slugErrors[role] = false;
    draft = { ...draft, [field]: slug };
    const input = $(role === 'research' ? 'experimental-research-slug' : 'experimental-worker-slug');
    if (input) input.value = slug;
    settingsStatus = null;
    render();
  });
  $('task-tier').addEventListener('change', e => {
    if (!editable() || !isTaskTier(e.target?.value)) return;
    draft = { ...draft, taskTier: e.target.value };
    settingsStatus = null;
    render();
  });
  $('max-fanout').addEventListener('change', e => {
    if (!editable() || !isMaxFanout(e.target?.value)) return;
    draft = { ...draft, maxFanout: e.target.value };
    settingsStatus = null;
    render();
  });
  for (const btn of orchModeButtons()) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.orchMode;
      if (!editable() || !isOrchMode(next)) return;
      draft = { ...draft, orchestratorMode: next };
      settingsStatus = null;
      render();
    });
  }
  $('external-agent-enabled')?.addEventListener('change', e => {
    if (!editable()) return;
    const enabled = e.target?.value === 'true';
    draft = { ...draft, externalAgent: { ...draft.externalAgent, enabled } };
    settingsStatus = null;
    render();
  });
  $('external-agent-cli')?.addEventListener('change', e => {
    if (!editable() || !isExtCli(e.target?.value)) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, cli: e.target.value } };
    settingsStatus = null;
    render();
  });
  $('external-agent-scope')?.addEventListener('change', e => {
    if (!editable() || !isExtScope(e.target?.value)) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, scope: e.target.value } };
    settingsStatus = null;
    render();
  });
  $('external-agent-allow-bypass')?.addEventListener('change', e => {
    if (!editable()) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, allowBypass: Boolean(e.target?.checked) } };
    settingsStatus = null;
    render();
  });
  for (const [field, inputId] of EXTERNAL_AGENT_MODEL_INPUTS) {
    $(inputId)?.addEventListener('input', e => {
      if (!editable()) return;
      const trimmed = String(e.target?.value || '').trim();
      const validModel = trimmed === '' || EXTERNAL_AGENT_MODEL_RE.test(trimmed);
      extFieldErrors[field] = !validModel;
      if (validModel) {
        draft = { ...draft, externalAgent: { ...draft.externalAgent, [field]: trimmed } };
      }
      settingsStatus = null;
      render();
    });
  }
  for (const [field, inputId] of EXTERNAL_AGENT_BASE_URL_INPUTS) {
    $(inputId)?.addEventListener('input', e => {
      if (!editable()) return;
      const raw = String(e.target?.value || '');
      const trimmed = raw.trim();
      const validUrl = isValidExternalBaseUrl(raw);
      extFieldErrors[field] = !validUrl;
      if (validUrl) {
        const nextVal = field === 'localBaseUrl' && trimmed === ''
          ? DEFAULT_EXTERNAL_AGENT.localBaseUrl
          : trimmed;
        draft = { ...draft, externalAgent: { ...draft.externalAgent, [field]: nextVal } };
      }
      settingsStatus = null;
      render();
    });
  }
  $('external-agent-local-presets')?.addEventListener('click', e => {
    const btn = e.target?.closest?.('button[data-local-preset]');
    if (!btn || !editable() || !draft?.externalAgent?.enabled) return;
    const presetKey = btn.dataset.localPreset;
    const presetsMap = state?.externalAgentLocalPresets || EXTERNAL_AGENT_LOCAL_PRESETS;
    const presetUrl = text(presetsMap?.[presetKey]) ? presetsMap[presetKey].trim() : (btn.dataset.localUrl || '');
    if (!presetUrl) return;
    extFieldErrors.localBaseUrl = false;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, localBaseUrl: presetUrl } };
    const inputEl = $('external-agent-local-base-url');
    if (inputEl) inputEl.value = presetUrl;
    settingsStatus = { key: 'externalAgent.localPresetApplied', tone: '' };
    render();
  });
  $('external-agent-local-concurrency')?.addEventListener('change', e => {
    if (!editable()) return;
    const parsed = Number.parseInt(String(e.target?.value || ''), 10);
    if (!EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES.includes(parsed)) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, localMaxConcurrency: parsed } };
    settingsStatus = null;
    render();
  });
  $('external-agent-local-context')?.addEventListener('change', e => {
    if (!editable()) return;
    const parsed = Number.parseInt(String(e.target?.value || ''), 10);
    if (!EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES.includes(parsed)) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, localContextTokens: parsed } };
    settingsStatus = null;
    render();
  });
  $('external-agent-local-strip-thinking')?.addEventListener('change', e => {
    if (!editable()) return;
    draft = { ...draft, externalAgent: { ...draft.externalAgent, localStripThinking: Boolean(e.target?.checked) } };
    settingsStatus = null;
    render();
  });
  $('refresh-external-agents')?.addEventListener('click', async () => {
    if (!state || busy) return;
    busy = 'refreshExternal';
    settingsStatus = null;
    render();
    try {
      const refreshBody = { csrfToken: state.csrfToken };
      const candidateLocalUrl = draft?.externalAgent?.localBaseUrl;
      if (!extFieldErrors.localBaseUrl && text(candidateLocalUrl) && isValidExternalBaseUrl(candidateLocalUrl)) {
        refreshBody.localBaseUrl = candidateLocalUrl.trim();
      }
      const res = await request('/api/refresh-external-agents', refreshBody);
      if (res.externalAgentAvailability) {
        state.externalAgentAvailability = res.externalAgentAvailability;
      }
      settingsStatus = { key: 'externalAgent.refreshOk', tone: 'ok' };
    } catch (err) {
      settingsStatus = { key: 'feedback.saveFailed', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
    }
  });
  for (const btn of roiScopeButtons()) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.roiScope;
      if (next !== 'latestSession' && next !== 'recent7d') return;
      roiScope = next;
      renderTelemetry();
    });
  }
  $('reset').addEventListener('click', () => {
    if (!editable()) return;
    draft = {
      model: 'auto',
      researchModel: 'auto',
      workerModel: 'auto',
      taskTier: 'auto',
      maxFanout: 'auto',
      orchestratorMode: state.orchestratorMode,
      externalAgent: { ...state.externalAgent },
    };
    lastStandard = { research: 'auto', worker: 'auto' };
    slugErrors = { research: false, worker: false };
    syncSlugInputsFromDraft();
    settingsStatus = isDirty() ? null : { key: 'feedback.resetClean', tone: '' };
    render();
  });
  $('discard').addEventListener('click', () => {
    if (!editable()) return;
    draft = {
      ...state.settings,
      researchModel: state.subagentRouting.researchModel,
      workerModel: state.subagentRouting.workerModel,
      maxFanout: state.maxFanout,
      orchestratorMode: state.orchestratorMode,
      externalAgent: { ...state.externalAgent },
    };
    lastStandard = {
      research: isModel(draft.researchModel) ? draft.researchModel : 'auto',
      worker: isModel(draft.workerModel) ? draft.workerModel : 'auto',
    };
    slugErrors = { research: false, worker: false };
    extFieldErrors = {};
    syncSlugInputsFromDraft();
    syncExternalInputsFromDraft();
    settingsStatus = { key: 'feedback.discarded', tone: '' };
    render();
    $('research-model')?.focus();
  });
  $('save').addEventListener('click', async () => {
    if (!editable() || !isDirty() || hasFormError()) return;
    busy = 'save';
    settingsStatus = { key: 'feedback.saving', tone: 'busy' };
    render();
    try {
      const standardTierOrAuto = isModel(draft.workerModel)
        ? draft.workerModel
        : (isModel(state.settings.model) ? state.settings.model : 'auto');
      const payload = {
        csrfToken: state.csrfToken,
        researchModel: draft.researchModel,
        workerModel: draft.workerModel,
        model: standardTierOrAuto,
        taskTier: draft.taskTier,
        maxFanout: draft.maxFanout,
      };
      if (draft.orchestratorMode !== state.orchestratorMode) {
        payload.orchestratorMode = draft.orchestratorMode;
      }
      if (isExternalAgentDirty()) {
        payload.externalAgent = { ...draft.externalAgent };
      }
      const resData = await request('/api/settings', payload);
      const config = readSettings(resData);
      Object.assign(state, config);
      if (resData.envVarNames) state.envVarNames = { ...(state.envVarNames || {}), ...resData.envVarNames };
      if (isOrchMode(resData.orchestratorMode)) {
        state.orchestratorMode = resData.orchestratorMode;
      }
      if (resData.externalAgent) {
        state.externalAgent = normalizeExternalAgent(resData.externalAgent);
      }
      if (resData.externalAgentAvailability) {
        state.externalAgentAvailability = resData.externalAgentAvailability;
      }
      draft = {
        ...config.settings,
        researchModel: config.subagentRouting.researchModel,
        workerModel: config.subagentRouting.workerModel,
        maxFanout: state.maxFanout,
        orchestratorMode: state.orchestratorMode,
        externalAgent: { ...state.externalAgent },
      };
      lastStandard = {
        research: isModel(draft.researchModel) ? draft.researchModel : 'auto',
        worker: isModel(draft.workerModel) ? draft.workerModel : 'auto',
      };
      slugErrors = { research: false, worker: false };
      extFieldErrors = {};
      syncSlugInputsFromDraft();
      syncExternalInputsFromDraft();
      settingsStatus = { key: standalone ? 'feedback.savedPreview' : 'feedback.saved', tone: 'ok' };
    } catch (err) {
      settingsStatus = { key: 'feedback.saveFailed', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
    }
  });
  $('reset-fallback')?.addEventListener('click', async () => {
    if (!editable()) return;
    busy = 'action';
    emergencyStatus = null;
    render();
    try {
      const res = await request('/api/reset-fallback', { csrfToken: state.csrfToken });
      state.routeFallback = res.routeFallback ?? null;
      emergencyStatus = {
        key: 'feedback.fallbackReset',
        vars: { count: Number(res.result?.clearedSessions || 0) },
        tone: 'ok',
      };
    } catch (err) {
      emergencyStatus = { key: 'feedback.actionFailed', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
    }
  });
  $('bypass-turn-btn')?.addEventListener('click', async () => {
    if (!editable()) return;
    const armed = Boolean(state?.bypassTurn?.armed && Number(state?.bypassTurn?.remainingMs || 0) > 0);
    const action = armed ? 'clear' : 'arm';
    busy = 'action';
    emergencyStatus = null;
    render();
    try {
      const res = await request('/api/bypass-turn', { csrfToken: state.csrfToken, action });
      state.bypassTurn = res.bypassTurn || null;
      if (action === 'arm') {
        const mins = Math.max(1, Math.ceil(Number(state.bypassTurn?.remainingMs || 600000) / 60000));
        emergencyStatus = { key: 'emergency.bypassArmedToast', vars: { mins }, tone: 'ok' };
      } else {
        emergencyStatus = { key: 'emergency.bypassClearedToast', tone: '' };
      }
    } catch (err) {
      emergencyStatus = { key: 'feedback.actionFailed', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
    }
  });
  $('clean-locks-btn')?.addEventListener('click', async () => {
    if (!editable()) return;
    busy = 'action';
    emergencyStatus = null;
    render();
    try {
      const res = await request('/api/clean-locks', { csrfToken: state.csrfToken, includeBatchClaims: false });
      if (res.lockHealth) state.lockHealth = res.lockHealth;
      emergencyStatus = {
        key: 'emergency.locksCleanedToast',
        vars: {
          removed: Number(res.result?.removedLocks || 0),
          remaining: Number(res.result?.remainingLocks ?? res.lockHealth?.totalLocks ?? 0),
        },
        tone: 'ok',
      };
    } catch (err) {
      emergencyStatus = { key: 'feedback.actionFailed', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
    }
  });
  $('update').addEventListener('click', async () => {
    if (!editable() || !state.install.canUpdate || isDirty()) return;
    busy = 'update';
    render();
    try {
      const data = await request('/api/update', { csrfToken: state.csrfToken });
      valid(['current', 'updated'].includes(data.status) && text(data.version) && text(data.previousVersion));
      state.install.version = data.version;
      release = {
        status: data.status,
        version: data.version,
        previousVersion: data.previousVersion,
        tone: 'ok',
      };
    } catch (err) {
      release = { status: 'error', error: toErrorInfo(err), tone: 'error' };
    } finally {
      busy = '';
      render();
      if (release?.status === 'updated') $('reload').focus();
    }
  });
  $('reload').addEventListener('click', () => {
    if (release?.status === 'updated') window.location.reload();
  });
  $('copy-path').addEventListener('click', () => { void copyInstallPath(); });

  initHostThemeSync();

  window.addEventListener('resize', syncAllThumbs);
  if (typeof ResizeObserver === 'function') {
    const segObserver = new ResizeObserver(() => syncAllThumbs());
    if ($('task-tier')) segObserver.observe($('task-tier'));
    if ($('max-fanout')) segObserver.observe($('max-fanout'));
    if ($('external-agent-enabled')) segObserver.observe($('external-agent-enabled'));
    if ($('external-agent-scope')) segObserver.observe($('external-agent-scope'));
  }

  applyLanguage(lang);
  void load();
})();
