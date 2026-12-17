export const BRAND_NAME = 'BatonHook';
export const PLUGIN_SLUG = 'batonhook';
export const LEGACY_PLUGIN_SLUG = 'pro-flash-orchestrator';
export const GITHUB_REPO = 'https://github.com/demgkp1/BatonHook';
export const GITHUB_REPO_GIT = 'https://github.com/demgkp1/BatonHook.git';
export const GITHUB_LATEST_API = 'https://api.github.com/repos/demgkp1/BatonHook/releases/latest';
export const CODEX_MARKETPLACE_NAME = 'batonhook-local';
export const LEGACY_CODEX_MARKETPLACE_NAME = 'pro-flash-local';
export const CODEX_PLUGIN_ID = 'batonhook@batonhook-local';
export const LEGACY_CODEX_PLUGIN_ID = 'pro-flash-orchestrator@pro-flash-local';
export const CODEX_BRIDGE_MARKER = 'BATONHOOK_NATIVE_BRIDGE';
export const LEGACY_CODEX_BRIDGE_MARKER = 'PFO_NATIVE_BRIDGE';

export function readBatonEnvMeta(suffix, { env = process.env, legacy = [] } = {}) {
  if (!env || typeof env !== 'object') return { value: undefined, name: null };
  const keys = [`BATON_${suffix}`, `PRO_${suffix}`, ...legacy];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(env, key) && env[key] !== undefined) {
      const val = String(env[key]);
      if (val === '') continue;
      return { value: val, name: key };
    }
  }
  return { value: undefined, name: null };
}

export function readBatonEnv(suffix, opts = {}) {
  return readBatonEnvMeta(suffix, opts).value;
}
