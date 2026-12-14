#!/usr/bin/env node

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { EXECUTION_CONFIRMATION } from '../src/options.js';
import { startFixtureServer } from './fixture-server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readBrowserId(argv) {
  const index = argv.indexOf('--browser-id');
  if (index >= 0 && argv[index + 1]) {
    return argv[index + 1];
  }
  return process.env.BITBROWSER_TEST_ID || process.env.BITBROWSER_ID || '';
}

function run(command, args, cwd, stdinLine = '') {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdinLine);
  });
}

const browserId = readBrowserId(process.argv.slice(2));
if (!browserId) {
  console.error('Provide --browser-id <test profile id> or BITBROWSER_TEST_ID');
  process.exit(2);
}

const fixtureCredentials = {
  email: 'fixture-login@example.com',
  password: 'fixture-password-not-a-real-secret',
  totpSecret: 'JBSWY3DPEHPK3PXP',
};
const fixture = await startFixtureServer({
  requireLogin: true,
  requireBirthday: true,
  expectedBirthday: '1990-01-01',
  expectedCredentials: fixtureCredentials,
});
const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, 'Z');
const artifactsDir = path.join(root, 'artifacts', `bitbrowser-integration-${stamp}`);

try {
  const result = await run(
    process.execPath,
    [
      'src/cli.js',
      '--browser-id',
      browserId,
      '--execute',
      '--credentials-stdin',
      '--birthday',
      '1990-01-01',
      '--confirm',
      EXECUTION_CONFIRMATION,
      '--linked-apps-url',
      `${fixture.origin}/linkedapps`,
      '--appeal-url',
      `${fixture.origin}/appeal`,
      '--screenshots',
      '--close-tab',
      '--artifacts-dir',
      artifactsDir,
    ],
    root,
    `${JSON.stringify(fixtureCredentials)}\n`,
  );

  if (result.code !== 0) {
    throw new Error(`Automation child exited with status ${result.code}`);
  }
  if (
    !fixture.state.loggedIn ||
    fixture.state.birthday !== '1990-01-01' ||
    !fixture.state.removed ||
    !fixture.state.appealed
  ) {
    throw new Error(`Fixture state mismatch: ${JSON.stringify(fixture.state)}`);
  }

  const summary = JSON.parse(await fs.readFile(path.join(artifactsDir, 'summary.json'), 'utf8'));
  if (
    summary.status !== 'completed' ||
    summary.linkedApps.accessRemoved !== true ||
    summary.appeal.submitted !== true
  ) {
    throw new Error(`Summary mismatch: ${JSON.stringify(summary)}`);
  }

  console.log(
    `BITBROWSER_INTEGRATION_RESULT=${JSON.stringify({
      status: 'passed',
      browserId,
      fixtureState: fixture.state,
      artifactsDir,
    })}`,
  );
} finally {
  await fixture.close();
}
