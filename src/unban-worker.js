#!/usr/bin/env node

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runAutomation } from './automation.js';
import {
  checkBitBrowserHealth,
  closeBrowserProfile,
  createBrowserProfile,
  deleteBrowserProfile,
} from './bitbrowser.js';
import { EXECUTION_CONFIRMATION } from './options.js';

function parseCliArgs(argv) {
  const result = { configPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--config' && argv[i + 1]) {
      result.configPath = argv[i + 1];
      i += 1;
    }
  }
  return result;
}

async function loadConfig(configPath) {
  let fileCfg = {};
  if (configPath) {
    const raw = await fs.readFile(configPath, 'utf8');
    fileCfg = JSON.parse(raw);
  }
  const agpanelUrl = String(
    process.env.AGPANEL_URL || fileCfg.agpanel_url || '',
  ).replace(/\/+$/, '');
  if (!agpanelUrl) {
    throw new Error('Missing agpanel_url in config or AGPANEL_URL env');
  }
  const agpanelSso = String(process.env.AGPANEL_SSO || fileCfg.agpanel_sso || '');
  if (!agpanelSso) {
    throw new Error('Missing agpanel_sso in config or AGPANEL_SSO env');
  }
  return {
    agpanelUrl,
    agpanelSso,
    bitbrowserApi: String(
      process.env.BITBROWSER_API || fileCfg.bitbrowser_api || 'http://127.0.0.1:54345',
    ).replace(/\/+$/, ''),
    coreVersion: String(fileCfg.core_version || '148'),
    workerId: String(fileCfg.worker_id || `mac-unban-${os.hostname()}`),
    pollIntervalMs: Math.max(1500, Number(fileCfg.poll_interval_ms || 3000)),
    actionTimeoutMs: Math.max(15_000, Number(fileCfg.action_timeout_sec || 60) * 1000),
    loginTimeoutMs: Math.max(30_000, Number(fileCfg.login_timeout_sec || 180) * 1000),
    cleanupProfile: fileCfg.cleanup_profile !== false,
    artifactsRoot: path.resolve(
      fileCfg.artifacts_root || path.join(os.homedir(), '.agpanel-helper', 'unban-artifacts'),
    ),
  };
}

async function apiPost(cfg, endpointPath, body, timeoutMs = 20_000) {
  const url = `${cfg.agpanelUrl}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ag-sso': cfg.agpanelSso,
      },
      body: JSON.stringify(body || {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Non-JSON response (${response.status}) from ${endpointPath}`);
    }
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status} from ${endpointPath}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message, extra = null) {
  const ts = new Date().toISOString();
  if (extra) {
    console.log(`[${ts}] [unban-worker] ${message} ${JSON.stringify(extra)}`);
  } else {
    console.log(`[${ts}] [unban-worker] ${message}`);
  }
}

async function executeJob(cfg, job) {
  let browserId = '';
  const jobArtifactsDir = path.join(cfg.artifactsRoot, `job-${job.id}-${Date.now()}`);
  const reportProgress = async (step) => {
    try {
      await apiPost(cfg, '/api/unban/worker/progress', {
        id: job.id,
        worker_id: cfg.workerId,
        step,
        browser_id: browserId,
      });
    } catch {
      // Best effort progress update
    }
  };

  try {
    await reportProgress('创建有头比特浏览器环境');
    const created = await createBrowserProfile({
      apiBase: cfg.bitbrowserApi,
      name: `UNBAN-${job.id}-${String(Date.now()).slice(-5)}`,
      remark: `Antigravity unban job #${job.id}`,
      proxy: job.proxy || null,
      coreVersion: cfg.coreVersion,
      timeoutMs: 30_000,
    });
    browserId = created.id;
    await reportProgress('启动有头比特浏览器窗口');

    const summary = await runAutomation({
      mode: 'execute',
      confirmation: EXECUTION_CONFIRMATION,
      browserId,
      bitbrowserApi: cfg.bitbrowserApi,
      cdpUrl: '',
      linkedAppsUrl: 'https://myaccount.google.com/linkedapps',
      appealUrl: 'https://antigravity.google.com/appeal',
      credentials: Object.freeze({
        email: String(job.email || ''),
        password: String(job.password || ''),
        totpSecret: String(job.totp_secret || ''),
      }),
      birthday: String(job.birthday || '1990-01-01'),
      loginTimeoutMs: cfg.loginTimeoutMs,
      actionTimeoutMs: cfg.actionTimeoutMs,
      stopAtLogin: false,
      screenshots: false,
      closeTab: true,
      artifactsDir: jobArtifactsDir,
      onProgress: reportProgress,
    });

    await apiPost(cfg, '/api/unban/worker/complete', {
      id: job.id,
      worker_id: cfg.workerId,
      status: 'succeeded',
      step: '解封成功',
      appeal_message: summary?.appeal?.message || 'Your appeal is under review.',
      last_error: '',
      browser_id: browserId,
    });
    log('Job succeeded', { id: job.id, browserId });
  } catch (error) {
    const rawErr = error instanceof Error ? error.message : String(error);
    const errMsg = rawErr.split('\nCall log:')[0].replace(/\s+/g, ' ').trim().slice(0, 260);
    log('Job failed', { id: job.id, browserId, error: errMsg });
    try {
      await apiPost(cfg, '/api/unban/worker/complete', {
        id: job.id,
        worker_id: cfg.workerId,
        status: 'failed',
        step: '解封失败',
        last_error: errMsg,
        browser_id: browserId,
      });
    } catch (reportErr) {
      log('Failed to report job failure', {
        id: job.id,
        error: reportErr instanceof Error ? reportErr.message : String(reportErr),
      });
    }
  } finally {
    if (browserId) {
      await closeBrowserProfile({ apiBase: cfg.bitbrowserApi, browserId });
      if (cfg.cleanupProfile) {
        await sleep(800);
        await deleteBrowserProfile({ apiBase: cfg.bitbrowserApi, browserId });
      }
    }
  }
}

async function main() {
  const { configPath } = parseCliArgs(process.argv.slice(2));
  const cfg = await loadConfig(configPath);
  await fs.mkdir(cfg.artifactsRoot, { recursive: true });

  const activeJobs = new Map();
  let stopping = false;
  let serverConcurrency = 3;

  const handleSignal = (sig) => {
    log(`Received ${sig}, stopping after active jobs finish`);
    stopping = true;
  };
  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  log('Mac headed BitBrowser unban worker started', {
    workerId: cfg.workerId,
    agpanelUrl: cfg.agpanelUrl,
    bitbrowserApi: cfg.bitbrowserApi,
  });

  while (!stopping) {
    try {
      const bitbrowserOk = await checkBitBrowserHealth(cfg.bitbrowserApi, 4000);
      const hb = await apiPost(cfg, '/api/unban/worker/heartbeat', {
        worker_id: cfg.workerId,
        host: os.hostname(),
        active: activeJobs.size,
        active_ids: Array.from(activeJobs.keys()),
        bitbrowser_ok: bitbrowserOk,
        concurrency: serverConcurrency,
      });
      serverConcurrency = Math.max(1, Math.min(20, Number(hb.concurrency || 3)));
      const running = Boolean(hb.running);

      if (running && bitbrowserOk && activeJobs.size < serverConcurrency) {
        const capacity = serverConcurrency - activeJobs.size;
        const claimed = await apiPost(cfg, '/api/unban/worker/claim', {
          worker_id: cfg.workerId,
          limit: capacity,
        });
        const items = Array.isArray(claimed.items) ? claimed.items : [];
        for (const item of items) {
          if (activeJobs.has(item.id)) continue;
          const promise = executeJob(cfg, item).finally(() => {
            activeJobs.delete(item.id);
          });
          activeJobs.set(item.id, promise);
        }
      }
    } catch (error) {
      log('Poll cycle error', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    await sleep(cfg.pollIntervalMs);
  }

  if (activeJobs.size > 0) {
    await Promise.allSettled(Array.from(activeJobs.values()));
  }
  log('Unban worker exited cleanly');
}

main().catch((error) => {
  console.error(`FATAL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
