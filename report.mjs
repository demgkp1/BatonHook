#!/usr/bin/env node
// Set the harness before importing shared state paths from lib.mjs.
process.env.BATON_HARNESS = 'codex';
process.env.PRO_HARNESS = 'codex';
const { runCli } = await import('./plugins/batonhook/scripts/report.mjs');
runCli();
