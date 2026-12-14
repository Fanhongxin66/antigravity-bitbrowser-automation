import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { openBrowserProfile } from './bitbrowser.js';
import { looksLikeGoogleLogin, performGoogleLogin } from './google-login.js';

const LABELS = {
  antigravity: [/^(Google )?Antigravity$/i],
  seeDetails: [/^See details$/i, /^View details$/i, /查看(详细信息|详情)/, /檢視詳情/],
  removeAll: [
    /^Remove all access$/i,
    /^Remove access$/i,
    /^Delete all$/i,
    /移除所有访问权限/,
    /移除所有存取權/,
    /删除所有访问权限/,
    /撤销所有访问权限/,
  ],
  confirmRemoval: [
    /^Confirm$/i,
    /^确认$/,
    /^確認$/,
    /^Remove$/i,
    /^Remove all access$/i,
    /^Delete all$/i,
    /^Delete$/i,
    /^Continue$/i,
    /^移除$/,
    /^删除$/,
    /^撤销$/,
    /^继续$/,
  ],
  agreement: [
    /I agree to the Antigravity Terms of Service/i,
    /I agree.*Antigravity/i,
    /我同意.*Antigravity.*服务条款/i,
    /我同意.*Antigravity.*服務條款/i,
  ],
  submitAppeal: [/^Submit Appeal$/i, /^Submit appeal$/i, /提交申诉/, /提交申訴/],
  removalSuccess: [
    /no longer has access to your Google Account/i,
    /no longer has access/i,
    /access (was )?removed/i,
    /connection (was )?removed/i,
    /不再有权访问/i,
    /不再擁有.*存取權/i,
    /已移除.*访问权限/i,
    /已撤销.*访问权限/i,
    /已刪除.*存取權/i,
  ],
  appealSuccess: [
    /Your appeal has been approved/i,
    /appeal has been approved/i,
    /申诉已通过/i,
    /申訴已通過/i,
  ],
  appealUnderReview: [
    /Your appeal is under review/i,
    /appeal is under review/i,
    /We will review your request and get back to you/i,
    /申诉正在审核/i,
    /申訴正在審核/i,
  ],
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}`;
  } catch {
    return rawUrl;
  }
}

function isLoginPage(rawUrl) {
  try {
    const { hostname } = new URL(rawUrl);
    return hostname === 'accounts.google.com' || hostname.endsWith('.accounts.google.com');
  } catch {
    return false;
  }
}

function locatorCandidates(scope, patterns, roles) {
  const candidates = [];
  for (const pattern of patterns) {
    for (const role of roles) {
      candidates.push(scope.getByRole(role, { name: pattern }));
    }
    candidates.push(scope.getByText(pattern, { exact: false }));
  }
  return candidates;
}

async function firstVisible(candidates, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      try {
        const count = Math.min(await candidate.count(), 6);
        for (let index = 0; index < count; index += 1) {
          const item = candidate.nth(index);
          if (await item.isVisible()) {
            return item;
          }
        }
      } catch {
        // Navigation can invalidate a locator while the page is settling.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

async function findControl(page, patterns, roles, timeoutMs, scope = null) {
  const roots = scope ? [scope] : page.frames();
  const perRootTimeout = Math.max(500, Math.floor(timeoutMs / Math.max(roots.length, 1)));
  for (const root of roots) {
    const match = await firstVisible(locatorCandidates(root, patterns, roles), perRootTimeout);
    if (match) {
      return match;
    }
  }
  return null;
}

async function findRoleControl(page, patterns, roles, timeoutMs, scope = null) {
  const roots = scope ? [scope] : page.frames();
  const perRootTimeout = Math.max(500, Math.floor(timeoutMs / Math.max(roots.length, 1)));
  for (const root of roots) {
    const candidates = [];
    for (const pattern of patterns) {
      for (const role of roles) {
        candidates.push(root.getByRole(role, { name: pattern }));
      }
    }
    const match = await firstVisible(candidates, perRootTimeout);
    if (match) {
      return match;
    }
  }
  return null;
}

async function findClickableText(page, patterns, timeoutMs) {
  const text = await findControl(page, patterns, ['link', 'button'], timeoutMs);
  if (!text) {
    return null;
  }
  try {
    const clickable = text.locator(
      'xpath=ancestor-or-self::*[self::a or self::button or @role="button" or @role="link"][1]',
    );
    if ((await clickable.count()) > 0 && (await clickable.first().isVisible())) {
      return clickable.first();
    }
  } catch {
    // The role-based locator itself is still usable.
  }
  return text;
}

async function highlight(locator) {
  await locator.evaluate((element) => {
    element.dataset.codexPreviousOutline = element.style.outline || '';
    element.style.outline = '4px solid #d93025';
    element.style.outlineOffset = '3px';
    element.scrollIntoView({ block: 'center', inline: 'center' });
  });
}

async function waitForSettledPage(page, timeoutMs) {
  await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs }).catch(() => {});
  await page.waitForTimeout(650);
}

async function waitForLogin(page, { timeoutMs, stopAtLogin, record, credentials }) {
  if (!isLoginPage(page.url()) && !(await looksLikeGoogleLogin(page))) {
    return { loggedIn: true, stopped: false };
  }

  await record('login_required', { url: safeUrl(page.url()) });
  console.log(
    'Google login is required. Complete it manually in the opened BitBrowser window; ' +
      'the script does not read or store the password.',
  );
  if (stopAtLogin) {
    return { loggedIn: false, stopped: true };
  }

  if (credentials) {
    await record('automatic_login_started', { credentialStorage: 'process-memory-only' });
    await performGoogleLogin(page, credentials, timeoutMs);
    await waitForSettledPage(page, Math.min(timeoutMs, 15_000));
    await record('automatic_login_completed', { url: safeUrl(page.url()) });
    return { loggedIn: true, stopped: false };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1_000);
    if (!isLoginPage(page.url())) {
      await waitForSettledPage(page, Math.min(timeoutMs, 15_000));
      await record('login_completed', { url: safeUrl(page.url()) });
      return { loggedIn: true, stopped: false };
    }
  }
  throw new Error('Timed out waiting for manual Google login');
}

async function completeBirthdayIfRequired(page, birthday, timeoutMs, record) {
  const birthdayControls = [
    page.locator('input[aria-label*="day of birth" i]'),
    page.locator('input[placeholder="DD"]'),
    page.locator('input[aria-label*="year of birth" i]'),
    page.locator('input[placeholder="YYYY"]'),
  ];
  const pathname = (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return '';
    }
  })();
  const required = pathname.includes('/birthday') || Boolean(await firstVisible(birthdayControls, 500));
  if (!required) {
    return false;
  }
  if (!birthday) {
    throw new Error('Google requires a birthday; rerun with --birthday YYYY-MM-DD');
  }

  const [year, month, day] = birthday.split('-').map(Number);
  const monthControl = await firstVisible(
    [page.getByRole('combobox'), page.locator('select')],
    Math.min(timeoutMs, 8_000),
  );
  const dayInput = await firstVisible(
    [
      page.locator('input[aria-label*="day of birth" i]'),
      page.locator('input[placeholder="DD"]'),
      page.getByRole('textbox', { name: /day/i }),
    ],
    Math.min(timeoutMs, 8_000),
  );
  const yearInput = await firstVisible(
    [
      page.locator('input[aria-label*="year of birth" i]'),
      page.locator('input[placeholder="YYYY"]'),
      page.getByRole('textbox', { name: /year/i }),
    ],
    Math.min(timeoutMs, 8_000),
  );
  if (!monthControl || !dayInput || !yearInput) {
    throw new Error('Google requested a birthday, but the date controls were not found');
  }

  const tagName = await monthControl.evaluate((element) => element.tagName);
  if (tagName === 'SELECT') {
    await monthControl.selectOption(String(month));
  } else {
    await monthControl.click();
    await page.keyboard.press('Home');
    for (let index = 1; index < month; index += 1) {
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
  }
  await dayInput.fill(String(day));
  await yearInput.fill(String(year));

  const saveButton = await findRoleControl(
    page,
    [/^Save$/i, /^保存$/, /^儲存$/],
    ['button'],
    Math.min(timeoutMs, 8_000),
  );
  if (!saveButton) {
    throw new Error('Google birthday was entered, but the Save button was not found');
  }
  await saveButton.click();

  const confirmButton = await findRoleControl(
    page,
    [/^Confirm$/i, /^确认$/, /^確認$/],
    ['button'],
    Math.min(timeoutMs, 8_000),
  );
  if (confirmButton) {
    await confirmButton.click();
  }
  const birthdayPath = pathname;
  await page
    .waitForURL(
      (url) => !url.pathname.includes('/birthday') && url.pathname !== birthdayPath,
      { timeout: timeoutMs },
    )
    .catch(() => {});
  await waitForSettledPage(page, Math.min(timeoutMs, 15_000));
  if (new URL(page.url()).pathname.includes('/birthday')) {
    throw new Error('Google birthday confirmation did not complete');
  }
  await record('birthday_completed', { supplied: true });
  return true;
}

async function dismissOptionalInterstitials(page, timeoutMs, record) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let pathname = '';
    try {
      pathname = new URL(page.url()).pathname;
    } catch {
      return false;
    }
    const isSelfieOrPrompt =
      pathname.includes('/verification/selfie') ||
      pathname.includes('/interstitials/') ||
      pathname.includes('/gds/');
    if (!isSelfieOrPrompt) {
      return attempt > 0;
    }
    const skipControl = await findRoleControl(
      page,
      [/^Not now$/i, /^Skip$/i, /^Cancel$/i, /^暂不$/, /^跳过$/, /^以後再說$/],
      ['link', 'button'],
      Math.min(timeoutMs, 4_000),
    );
    if (!skipControl) {
      return attempt > 0;
    }
    const href = await skipControl
      .evaluate((element) => (element instanceof HTMLAnchorElement ? element.href : ''))
      .catch(() => '');
    if (href) {
      await page.goto(href, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    } else {
      await skipControl.click();
      await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs }).catch(() => {});
    }
    await waitForSettledPage(page, Math.min(timeoutMs, 10_000));
    await record('interstitial_skipped', { from: pathname, url: safeUrl(page.url()) });
  }
  return true;
}

async function verifyGoogleAccount(page, email, timeoutMs) {
  let hostname = '';
  try {
    hostname = new URL(page.url()).hostname;
  } catch {
    return { required: false, verified: false };
  }
  if (hostname !== 'myaccount.google.com' && hostname !== 'antigravity.google.com') {
    return { required: false, verified: false };
  }

  const pattern = new RegExp(escapeRegExp(email), 'i');
  const accountControl = await firstVisible(
    [
      page.getByRole('link', { name: pattern }),
      page.getByRole('button', { name: pattern }),
      page.locator(`[aria-label*="${email.replaceAll('"', '\\"')}"]`),
    ],
    timeoutMs,
  );
  if (!accountControl) {
    throw new Error('The signed-in Google account does not match the requested account');
  }
  return { required: true, verified: true };
}

async function createRecorder(artifactsDir, screenshots) {
  await fs.mkdir(artifactsDir, { recursive: true });
  const logPath = path.join(artifactsDir, 'events.jsonl');
  let screenshotIndex = 0;

  async function record(event, details = {}) {
    const entry = { time: new Date().toISOString(), event, ...details };
    await fs.appendFile(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
    console.log(`[${event}] ${JSON.stringify(details)}`);
  }

  async function capture(page, label) {
    if (!screenshots) {
      return null;
    }
    screenshotIndex += 1;
    const fileName = `${String(screenshotIndex).padStart(2, '0')}-${label}.png`;
    const filePath = path.join(artifactsDir, fileName);
    await page.screenshot({ path: filePath, fullPage: true });
    await record('screenshot', { label, path: filePath });
    return filePath;
  }

  return { record, capture, logPath };
}

async function writeSummary(artifactsDir, summary) {
  const summaryPath = path.join(artifactsDir, 'summary.json');
  summary.artifacts.summary = summaryPath;
  await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return summaryPath;
}

async function hasVisibleRemovalToast(page) {
  for (const pattern of LABELS.removalSuccess) {
    try {
      const match = page.getByText(pattern).first();
      if (await match.isVisible()) {
        return true;
      }
    } catch {
      // Ignore transient DOM detachment
    }
  }
  const control = await findControl(page, LABELS.removalSuccess, ['status', 'alert', 'heading'], 250);
  return Boolean(control);
}

async function tryClickConfirmButton(page) {
  const candidates = [
    page.locator('[role="dialog"] button, [role="alertdialog"] button').filter({
      hasText: /^\s*(Confirm|确认|確認|Remove|Remove all access|移除|删除|撤销)\s*$/i,
    }),
    page.locator('button[jsname="czYADc"]'),
    page.getByRole('button', { name: /^(Confirm|确认|確認)$/i }),
  ];
  const btn = await firstVisible(candidates, 300);
  if (!btn) {
    return false;
  }
  try {
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    await btn.click({ timeout: 4_000 });
    return true;
  } catch {
    try {
      await btn.click({ force: true, timeout: 3_000 });
      return true;
    } catch {
      try {
        await btn.evaluate((el) => el.click());
        return true;
      } catch {
        return false;
      }
    }
  }
}

async function verifyRemoval(page, removeButton, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastConfirmClickAt = 0;
  while (Date.now() < deadline) {
    if (isLoginPage(page.url())) {
      return false;
    }
    if (await hasVisibleRemovalToast(page)) {
      return true;
    }
    if (Date.now() - lastConfirmClickAt > 1_500) {
      const clickedConfirm = await tryClickConfirmButton(page);
      if (clickedConfirm) {
        lastConfirmClickAt = Date.now();
        await page.waitForTimeout(600);
        continue;
      }
    }
    await page.waitForTimeout(300);
  }
  return false;
}

async function matchVisibleText(page, patterns) {
  for (const pattern of patterns) {
    try {
      const match = page.getByText(pattern).first();
      if (await match.isVisible()) {
        return (await match.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      }
    } catch {
      // Ignore transient DOM detachment
    }
  }
  return '';
}

async function verifyAppeal(page, submitButton, previousUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const approvedText = await matchVisibleText(page, LABELS.appealSuccess);
    if (approvedText) {
      return { approved: true, underReview: false, message: approvedText };
    }
    const reviewText = await matchVisibleText(page, LABELS.appealUnderReview);
    if (reviewText) {
      return { approved: false, underReview: true, message: reviewText };
    }
    await page.waitForTimeout(300);
  }
  return { approved: false, underReview: false, message: '' };
}

export async function runAutomation(options) {
  const { record, capture, logPath } = await createRecorder(
    options.artifactsDir,
    options.screenshots,
  );
  const progress = async (step) => {
    if (typeof options.onProgress === 'function') {
      try {
        await options.onProgress(step);
      } catch {
        // Ignore progress callback failures
      }
    }
  };
  const summary = {
    mode: options.mode,
    browser: null,
    linkedApps: { antigravityOpened: false, detailsOpened: false, accessRemoved: false },
    appeal: { agreementLocated: false, agreementChecked: false, submitted: false, message: '' },
    authentication: {
      automatic: Boolean(options.credentials),
      birthdayCompleted: false,
      targetAccountVerified: false,
    },
    status: 'started',
    artifacts: { directory: options.artifactsDir, events: logPath, summary: '' },
  };

  let cdpUrl = options.cdpUrl;
  if (!cdpUrl) {
    const opened = await openBrowserProfile({
      apiBase: options.bitbrowserApi,
      browserId: options.browserId,
      timeoutMs: options.actionTimeoutMs,
    });
    cdpUrl = opened.cdpUrl;
    summary.browser = opened.profile;
  } else {
    summary.browser = { id: options.browserId || '', name: '', seq: null, coreVersion: '' };
  }
  await record('browser_connected', { profile: summary.browser, cdp: safeUrl(cdpUrl) });

  const browser = await chromium.connectOverCDP(cdpUrl, { timeout: options.actionTimeoutMs });
  const context = browser.contexts()[0];
  if (!context) {
    throw new Error('BitBrowser CDP connection has no browser context');
  }
  const page = await context.newPage();
  page.setDefaultTimeout(options.actionTimeoutMs);

  try {
    await progress('打开 Linked Apps 并登录 Google');
    await record('navigate_linked_apps', { url: safeUrl(options.linkedAppsUrl) });
    await page.goto(options.linkedAppsUrl, {
      waitUntil: 'domcontentloaded',
      timeout: options.actionTimeoutMs,
    });
    await waitForSettledPage(page, options.actionTimeoutMs);

    const firstLogin = await waitForLogin(page, {
      timeoutMs: options.loginTimeoutMs,
      stopAtLogin: options.stopAtLogin,
      record,
      credentials: options.credentials,
    });
    if (firstLogin.stopped) {
      summary.status = 'login_required';
      summary.artifacts.summary = await writeSummary(options.artifactsDir, summary);
      return summary;
    }

    await progress('处理登录中间页');
    await dismissOptionalInterstitials(page, options.actionTimeoutMs, record);

    summary.authentication.birthdayCompleted = await completeBirthdayIfRequired(
      page,
      options.birthday,
      options.actionTimeoutMs,
      record,
    );
    await dismissOptionalInterstitials(page, options.actionTimeoutMs, record);

    if (!page.url().includes('myaccount.google.com/linkedapps') && options.linkedAppsUrl.includes('myaccount.google.com')) {
      await page.goto(options.linkedAppsUrl, {
        waitUntil: 'domcontentloaded',
        timeout: options.actionTimeoutMs,
      });
      await waitForSettledPage(page, options.actionTimeoutMs);
    }

    if (options.credentials) {
      const verification = await verifyGoogleAccount(
        page,
        options.credentials.email,
        Math.min(options.actionTimeoutMs, 10_000),
      );
      summary.authentication.targetAccountVerified = verification.verified;
      if (verification.required) {
        await record('target_account_verified', { matched: true });
      }
    }

    await progress('定位 Google Antigravity 并撤销授权');
    const antigravity = await findClickableText(page, LABELS.antigravity, options.actionTimeoutMs);
    if (!antigravity) {
      throw new Error('Could not find Antigravity in Google linked apps');
    }
    await antigravity.click();
    summary.linkedApps.antigravityOpened = true;
    await record('antigravity_opened', { url: safeUrl(page.url()) });
    await waitForSettledPage(page, options.actionTimeoutMs);

    const seeDetails = await findRoleControl(
      page,
      LABELS.seeDetails,
      ['link', 'button'],
      Math.min(options.actionTimeoutMs, 8_000),
    );
    if (seeDetails) {
      const targetUrl = await seeDetails
        .evaluate((element) => (element instanceof HTMLAnchorElement ? element.href : ''))
        .catch(() => '');
      if (targetUrl) {
        await page.goto(targetUrl, {
          waitUntil: 'domcontentloaded',
          timeout: options.actionTimeoutMs,
        });
      } else {
        await seeDetails.click();
      }
      summary.linkedApps.detailsOpened = true;
      await record('details_opened', { url: safeUrl(page.url()) });
      await waitForSettledPage(page, options.actionTimeoutMs);
    } else {
      summary.linkedApps.detailsOpened = true;
      await record('details_already_open', { url: safeUrl(page.url()) });
    }

    const removeButton = await findControl(
      page,
      LABELS.removeAll,
      ['button', 'link'],
      options.actionTimeoutMs,
    );

    if (!removeButton) {
      throw new Error('Could not find Remove all access in Antigravity details');
    }

    if (options.mode === 'preview') {
      await highlight(removeButton);
      await record('remove_access_ready', { executed: false });
      await capture(page, 'remove-access-ready');
    } else {
      let removed = false;
      for (let attempt = 0; attempt < 2 && !removed; attempt += 1) {
        const activeRemoveBtn =
          attempt === 0
            ? removeButton
            : await findControl(page, LABELS.removeAll, ['button', 'link'], options.actionTimeoutMs);
        if (!activeRemoveBtn) {
          if (await hasVisibleRemovalToast(page)) {
            removed = true;
            break;
          }
          throw new Error('Could not find Remove all access button after re-authentication');
        }
        await activeRemoveBtn.scrollIntoViewIfNeeded().catch(() => {});
        await activeRemoveBtn.click();
        await page.waitForTimeout(800);

        if (isLoginPage(page.url())) {
          await progress('撤销授权触发二次验证，自动完成 2FA');
          await waitForLogin(page, {
            timeoutMs: options.loginTimeoutMs,
            stopAtLogin: options.stopAtLogin,
            record,
            credentials: options.credentials,
          });
          await waitForSettledPage(page, options.actionTimeoutMs);
          if (await verifyRemoval(page, activeRemoveBtn, 4_000)) {
            removed = true;
            break;
          }
          continue;
        }

        const visibleDialog = await firstVisible(
          [page.getByRole('alertdialog'), page.getByRole('dialog')],
          3_000,
        );
        let confirmButton = null;
        if (visibleDialog) {
          confirmButton = await findRoleControl(
            page,
            LABELS.confirmRemoval,
            ['button'],
            Math.min(options.actionTimeoutMs, 8_000),
            visibleDialog,
          );
        }
        if (!confirmButton) {
          confirmButton = await findRoleControl(
            page,
            [/^Confirm$/i, /^确认$/, /^確認$/],
            ['button'],
            2_500,
          );
        }
        if (confirmButton) {
          await confirmButton.scrollIntoViewIfNeeded().catch(() => {});
          await confirmButton.click();
          await page.waitForTimeout(800);
          if (isLoginPage(page.url())) {
            await progress('确认撤销触发二次验证，自动完成 2FA');
            await waitForLogin(page, {
              timeoutMs: options.loginTimeoutMs,
              stopAtLogin: options.stopAtLogin,
              record,
              credentials: options.credentials,
            });
            await waitForSettledPage(page, options.actionTimeoutMs);
            if (await verifyRemoval(page, activeRemoveBtn, 4_000)) {
              removed = true;
              break;
            }
            continue;
          }
        }

        if (await verifyRemoval(page, activeRemoveBtn, options.actionTimeoutMs)) {
          removed = true;
          break;
        }
      }
      if (!removed) {
        throw new Error('Remove all access was clicked, but "no longer has access" confirmation toast was not observed');
      }
      summary.linkedApps.accessRemoved = true;
      await record('access_removed', { executed: true });
      await capture(page, 'access-removed');
    }

    await progress('打开申诉页并提交申诉');
    await record('navigate_appeal', { url: safeUrl(options.appealUrl) });
    await page.goto(options.appealUrl, {
      waitUntil: 'domcontentloaded',
      timeout: options.actionTimeoutMs,
    });
    await waitForSettledPage(page, options.actionTimeoutMs);

    const secondLogin = await waitForLogin(page, {
      timeoutMs: options.loginTimeoutMs,
      stopAtLogin: options.stopAtLogin,
      record,
      credentials: options.credentials,
    });
    if (secondLogin.stopped) {
      summary.status = 'login_required';
      summary.artifacts.summary = await writeSummary(options.artifactsDir, summary);
      return summary;
    }

    const alreadyApproved = await matchVisibleText(page, LABELS.appealSuccess);
    if (alreadyApproved) {
      summary.appeal.submitted = true;
      summary.appeal.message = alreadyApproved;
      summary.status = 'completed';
      await progress('解封成功（已通过）');
      await record('appeal_approved', { executed: true, alreadyApproved: true, url: safeUrl(page.url()) });
      summary.artifacts.summary = await writeSummary(options.artifactsDir, summary);
      return summary;
    }
    const alreadyReview = await matchVisibleText(page, LABELS.appealUnderReview);
    if (alreadyReview) {
      throw new Error(`申诉未通过（进入人工审核）：${alreadyReview}`);
    }

    let agreement = await findControl(
      page,
      LABELS.agreement,
      ['checkbox'],
      Math.min(options.actionTimeoutMs, 4_000),
    );
    if (!agreement) {
      agreement = await findControl(page, [/.+/], ['checkbox'], options.actionTimeoutMs);
    }
    const submitAppeal = await findControl(
      page,
      LABELS.submitAppeal,
      ['button'],
      options.actionTimeoutMs,
    );
    if (!agreement || !submitAppeal) {
      throw new Error('Could not find the Antigravity agreement checkbox and Submit Appeal button');
    }
    summary.appeal.agreementLocated = true;

    if (options.mode === 'preview') {
      await highlight(agreement);
      await highlight(submitAppeal);
      await record('appeal_ready', { executed: false });
      await capture(page, 'appeal-ready');
      summary.status = 'preview_complete';
    } else {
      await agreement.check();
      if (!(await agreement.isChecked())) {
        throw new Error('The Antigravity terms checkbox did not become checked');
      }
      summary.appeal.agreementChecked = true;
      await record('agreement_checked', { executed: true });

      const previousUrl = page.url();
      await submitAppeal.click();
      const appealResult = await verifyAppeal(page, submitAppeal, previousUrl, options.actionTimeoutMs);
      if (appealResult.underReview) {
        throw new Error(`申诉未通过（进入人工审核）：${appealResult.message}`);
      }
      if (!appealResult.approved) {
        throw new Error('Submit Appeal was clicked, but "Your appeal has been approved!" was not observed');
      }
      summary.appeal.submitted = true;
      summary.appeal.message = appealResult.message || 'Your appeal has been approved!';
      summary.status = 'completed';
      await progress('解封成功（申诉已通过）');
      await record('appeal_submitted', { executed: true, approved: true, url: safeUrl(page.url()) });
      await capture(page, 'appeal-submitted');
    }

    summary.artifacts.summary = await writeSummary(options.artifactsDir, summary);
    return summary;
  } catch (error) {
    summary.status = 'failed';
    summary.error = error instanceof Error ? error.message : String(error);
    await record('failed', { error: summary.error, url: safeUrl(page.url()) });
    await capture(page, 'failure').catch(() => {});
    summary.artifacts.summary = await writeSummary(options.artifactsDir, summary);
    throw error;
  } finally {
    if (options.closeTab) {
      await page.close().catch(() => {});
    }
    await browser.close().catch(() => {});
  }
}

export const internal = { isLoginPage, safeUrl };
