#!/usr/bin/env node

import { runAutomation } from './automation.js';
import { parseArgs, usage, validateOptions } from './options.js';

async function readCredentialsLine() {
  process.stdin.setEncoding('utf8');
  let buffer = '';
  for await (const chunk of process.stdin) {
    buffer += chunk;
    const newline = buffer.indexOf('\n');
    if (newline < 0) {
      continue;
    }
    const line = buffer.slice(0, newline).trim();
    if (!line) {
      buffer = buffer.slice(newline + 1);
      continue;
    }
    let credentials;
    try {
      credentials = JSON.parse(line);
    } catch {
      throw new Error('Credential input must be one JSON object on a single line');
    }
    if (!credentials.email || !credentials.password || !credentials.totpSecret) {
      throw new Error('Credential input requires email, password, and totpSecret');
    }
    return Object.freeze({
      email: String(credentials.email),
      password: String(credentials.password),
      totpSecret: String(credentials.totpSecret),
    });
  }
  throw new Error('No credentials were received on standard input');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  validateOptions(options);
  if (options.help) {
    console.log(usage());
    return 0;
  }
  if (options.credentialsStdin) {
    options.credentials = await readCredentialsLine();
  }

  const summary = await runAutomation(options);
  console.log(`AUTOMATION_RESULT=${JSON.stringify(summary)}`);
  return 0;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((error) => {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
