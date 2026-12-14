import assert from 'node:assert/strict';
import test from 'node:test';
import { EXECUTION_CONFIRMATION, parseArgs, validateOptions } from '../src/options.js';
import { internal } from '../src/automation.js';
import { generateTotp } from '../src/google-login.js';

test('preview is the default mode', () => {
  const options = parseArgs(['--browser-id', 'profile-1'], {}, '/tmp/project');
  validateOptions(options);
  assert.equal(options.mode, 'preview');
  assert.equal(options.browserId, 'profile-1');
});

test('execute requires the exact confirmation phrase', () => {
  const options = parseArgs(['--browser-id', 'profile-1', '--execute'], {}, '/tmp/project');
  assert.throws(() => validateOptions(options), /requires --confirm/);

  const confirmed = parseArgs(
    ['--browser-id', 'profile-1', '--execute', '--confirm', EXECUTION_CONFIRMATION],
    {},
    '/tmp/project',
  );
  assert.doesNotThrow(() => validateOptions(confirmed));
});

test('birthday accepts only a real past YYYY-MM-DD date', () => {
  const valid = parseArgs(['--browser-id', 'profile-1', '--birthday', '1990-01-01'], {}, '/tmp/project');
  assert.doesNotThrow(() => validateOptions(valid));

  const malformed = parseArgs(['--browser-id', 'profile-1', '--birthday', '01/01/1990'], {}, '/tmp/project');
  assert.throws(() => validateOptions(malformed), /YYYY-MM-DD/);

  const impossible = parseArgs(['--browser-id', 'profile-1', '--birthday', '1990-02-31'], {}, '/tmp/project');
  assert.throws(() => validateOptions(impossible), /valid date/);
});

test('Google account login URLs are detected without logging query data', () => {
  assert.equal(internal.isLoginPage('https://accounts.google.com/v3/signin/identifier?continue=x'), true);
  assert.equal(internal.isLoginPage('https://myaccount.google.com/linkedapps'), false);
  assert.equal(
    internal.safeUrl('https://accounts.google.com/v3/signin/identifier?continue=secret#fragment'),
    'https://accounts.google.com/v3/signin/identifier',
  );
});

test('TOTP generation matches the RFC 6238 SHA-1 test vector', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(generateTotp(secret, 59_000, { digits: 8 }), '94287082');
});
