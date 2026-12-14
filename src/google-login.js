import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input) {
  const normalized = input.toUpperCase().replace(/[\s=-]/g, '');
  if (!normalized) {
    throw new Error('TOTP secret is empty');
  }

  let bits = '';
  for (const character of normalized) {
    const value = BASE32_ALPHABET.indexOf(character);
    if (value < 0) {
      throw new Error('TOTP secret contains an invalid Base32 character');
    }
    bits += value.toString(2).padStart(5, '0');
  }

  const bytes = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  return Buffer.from(bytes);
}

export function generateTotp(secret, timeMs = Date.now(), options = {}) {
  const period = options.period || 30;
  const digits = options.digits || 6;
  const counter = Math.floor(timeMs / 1000 / period);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));

  const digest = crypto.createHmac('sha1', decodeBase32(secret)).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

async function firstVisible(locators, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const locator of locators) {
      try {
        const count = Math.min(await locator.count(), 5);
        for (let index = 0; index < count; index += 1) {
          const candidate = locator.nth(index);
          if (await candidate.isVisible()) {
            return candidate;
          }
        }
      } catch {
        // Page navigation can invalidate locators during sign-in.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

async function clickNamedButton(page, patterns, timeoutMs) {
  const locators = [];
  for (const pattern of patterns) {
    locators.push(page.getByRole('button', { name: pattern }));
    locators.push(page.getByRole('link', { name: pattern }));
  }
  const button = await firstVisible(locators, timeoutMs);
  if (!button) {
    return false;
  }
  try {
    await button.click({ timeout: 5_000 });
    return true;
  } catch {
    try {
      await button.click({ force: true, timeout: 3_000 });
      return true;
    } catch {
      return false;
    }
  }
}

async function waitForTransition(page, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return true;
    }
    await page.waitForTimeout(250);
  }
  return false;
}

export async function looksLikeGoogleLogin(page) {
  const rawUrl = page.url() || '';
  if (!rawUrl || rawUrl === 'about:blank' || !/^https?:\/\//i.test(rawUrl)) {
    return true;
  }
  try {
    const host = new URL(rawUrl).hostname;
    if (host === 'accounts.google.com' || host.endsWith('.accounts.google.com')) {
      return true;
    }
  } catch {
    return true;
  }

  const field = await firstVisible(
    [
      page.locator('input[type="email"]'),
      page.locator('input[type="password"]'),
      page.locator('input[name="totpPin"]'),
      page.locator('input[autocomplete="one-time-code"]'),
    ],
    350,
  );
  return Boolean(field);
}

async function clickAuthenticatorOption(page, timeoutMs) {
  const pattern = /Google Authenticator|Authenticator app|verification code.*Authenticator|身份验证器|身份驗證器|动态口令|動態密碼/i;
  const locators = [
    page.locator('[data-challengetype="6"]'),
    page.getByRole('link', { name: pattern }),
    page.getByRole('button', { name: pattern }),
    page.locator('li, [role="listitem"], div[tabindex], div[data-challengetype]').filter({ hasText: pattern }),
    page.getByText(pattern),
  ];
  const option = await firstVisible(locators, timeoutMs);
  if (!option) {
    return false;
  }
  try {
    await option.click({ timeout: 5_000 });
    return true;
  } catch {
    try {
      await option.click({ force: true, timeout: 3_000 });
      return true;
    } catch {
      return false;
    }
  }
}

async function hasVisibleError(page, pattern) {
  const errEl = await firstVisible(
    [
      page.locator('[aria-live="assertive"], [role="alert"], .o6cuMc, .OyEIQ').filter({ hasText: pattern }),
      page.getByText(pattern),
    ],
    200,
  );
  return Boolean(errEl);
}

export async function performGoogleLogin(page, credentials, timeoutMs) {
  const stepTimeout = Math.min(timeoutMs, 30_000);
  const deadline = Date.now() + timeoutMs;
  let lastTotpCode = '';
  let lastTotpAt = 0;
  let emailSubmitCount = 0;
  let passwordSubmitCount = 0;

  while (Date.now() < deadline) {
    if (!(await looksLikeGoogleLogin(page))) {
      return;
    }

    // 1. Account chooser only (never click the email pill on a 2FA challenge page)
    let isAccountChooser = false;
    try {
      isAccountChooser = new URL(page.url()).pathname.includes('accountchooser');
    } catch {
      isAccountChooser = false;
    }
    if (isAccountChooser) {
      const emailTile = await firstVisible(
        [page.locator(`[data-identifier="${credentials.email.replaceAll('"', '\\"')}"]`)],
        250,
      );
      if (emailTile) {
        await emailTile.click({ timeout: 5_000 }).catch(() => {});
        await page.waitForTimeout(1_000);
        continue;
      }

      const useAnother = await clickNamedButton(
        page,
        [/Use another account/i, /使用其他账号/, /使用其他帳戶/],
        250,
      );
      if (useAnother) {
        await page.waitForTimeout(800);
        continue;
      }
    }

    // 2. Password input (check BEFORE email so #hiddenEmail on /challenge/pwd never blocks password entry)
    const passwordField = await firstVisible(
      [
        page.locator('input[type="password"]:not([aria-hidden="true"]):not([tabindex="-1"])'),
        page.locator('input[name="Passwd"]:not([aria-hidden="true"]):not([tabindex="-1"])'),
        page.getByLabel(/password|密码|密碼/i),
      ],
      400,
    );
    if (passwordField) {
      if (await hasVisibleError(page, /Wrong password|密码错误|密碼錯誤|Try again or click Forgot password/i)) {
        throw new Error('Google rejected the password (Wrong password)');
      }
      if (passwordSubmitCount >= 3) {
        throw new Error('Google password step did not advance after multiple attempts');
      }
      passwordSubmitCount += 1;
      const beforeUrl = page.url();
      try {
        await passwordField.click({ timeout: 5_000 }).catch(() => {});
        await passwordField.fill('', { timeout: 5_000 });
        await passwordField.fill(credentials.password, { timeout: 5_000 });
      } catch {
        await page.waitForTimeout(500);
        continue;
      }
      const clicked = await clickNamedButton(page, [/^Next$/i, /^下一步$/, /^繼續$/, /^继续$/], 5_000);
      if (!clicked) {
        await passwordField.press('Enter').catch(() => {});
      }
      const advanced = await waitForTransition(
        page,
        async () => {
          if (page.url() !== beforeUrl) return true;
          if (!(await passwordField.isVisible().catch(() => false))) return true;
          if (await hasVisibleError(page, /Wrong password|密码错误|密碼錯誤|Try again/i)) return true;
          return false;
        },
        15_000,
      );
      if (!advanced && passwordSubmitCount < 3) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: stepTimeout }).catch(() => {});
        await page.waitForTimeout(1_500);
        continue;
      }
      await page.waitForTimeout(600);
      continue;
    }

    // 3. TOTP verification code input
    const totpField = await firstVisible(
      [
        page.locator('input[name="totpPin"]:not([aria-hidden="true"])'),
        page.locator('input[id="totpPin"]:not([aria-hidden="true"])'),
        page.locator('input[autocomplete="one-time-code"]:not([aria-hidden="true"])'),
        page.locator('input[inputmode="numeric"]:not([aria-hidden="true"])'),
        page.getByRole('textbox', { name: /authenticator|verification code|enter code|验证码|驗證碼/i }),
      ],
      400,
    );
    if (totpField) {
      const code = generateTotp(credentials.totpSecret);
      if (code === lastTotpCode && Date.now() - lastTotpAt < 15_000) {
        await page.waitForTimeout(1500);
        continue;
      }
      try {
        await totpField.click({ timeout: 5_000 }).catch(() => {});
        await totpField.fill(code, { timeout: 5_000 });
      } catch {
        await page.waitForTimeout(500);
        continue;
      }
      lastTotpCode = code;
      lastTotpAt = Date.now();
      if (!(await clickNamedButton(page, [/^Next$/i, /^Verify$/i, /^下一步$/, /^验证$/, /^驗證$/], 5_000))) {
        await totpField.press('Enter').catch(() => {});
      }
      const completed = await waitForTransition(
        page,
        () => looksLikeGoogleLogin(page).then((value) => !value),
        Math.min(stepTimeout, 12_000),
      );
      if (completed) {
        return;
      }
      continue;
    }

    // 4. Email input (strictly exclude #hiddenEmail and aria-hidden inputs)
    const emailField = await firstVisible(
      [
        page.locator('input[type="email"]:not(#hiddenEmail):not([aria-hidden="true"]):not([tabindex="-1"])'),
        page.locator('input[name="identifier"]:not(#hiddenEmail):not([aria-hidden="true"]):not([tabindex="-1"])'),
        page.getByRole('textbox', { name: /email|phone|电子邮件|電話|邮箱/i }),
      ],
      400,
    );
    if (emailField) {
      if (await hasVisibleError(page, /Couldn.?t find your Google Account|找不到您的 Google 账号|找不到您的 Google 帳戶/i)) {
        throw new Error('Google rejected the email address (account not found)');
      }
      if (emailSubmitCount >= 3) {
        throw new Error('Google email step did not advance after multiple attempts');
      }
      emailSubmitCount += 1;
      const beforeUrl = page.url();
      try {
        await emailField.click({ timeout: 5_000 }).catch(() => {});
        await emailField.fill('', { timeout: 5_000 });
        await emailField.fill(credentials.email, { timeout: 5_000 });
      } catch {
        await page.waitForTimeout(500);
        continue;
      }
      const clicked = await clickNamedButton(page, [/^Next$/i, /^下一步$/, /^繼續$/, /^继续$/], 5_000);
      if (!clicked) {
        await emailField.press('Enter').catch(() => {});
      }
      const advanced = await waitForTransition(
        page,
        async () => {
          if (page.url() !== beforeUrl) return true;
          if (!(await emailField.isVisible().catch(() => false))) return true;
          if (await hasVisibleError(page, /Couldn.?t find|Enter a valid|找不到|无效/i)) return true;
          return false;
        },
        12_000,
      );
      if (!advanced && emailSubmitCount < 3) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: stepTimeout }).catch(() => {});
        await page.waitForTimeout(1_500);
        continue;
      }
      await page.waitForTimeout(500);
      continue;
    }

    // 5. 2-Step Verification chooser ("Get a verification code from the Google Authenticator app")
    if (await clickAuthenticatorOption(page, 600)) {
      await page.waitForTimeout(800);
      continue;
    }

    // 6. Fallback to "Try another way" to reveal Authenticator option
    const alternateChosen = await clickNamedButton(
      page,
      [/Try another way/i, /Choose another option/i, /换一种方式|改用其他方式|選擇其他選項/i],
      500,
    );
    if (alternateChosen) {
      await page.waitForTimeout(800);
      continue;
    }

    // 7. CAPTCHA check
    const captcha = await firstVisible(
      [page.locator('iframe[title*="reCAPTCHA"]'), page.locator('input[name*="captcha" i]')],
      250,
    );
    if (captcha) {
      throw new Error('Google requested a CAPTCHA; manual completion is required');
    }

    await page.waitForTimeout(500);
  }

  throw new Error('Google automatic login did not complete before the timeout');
}
