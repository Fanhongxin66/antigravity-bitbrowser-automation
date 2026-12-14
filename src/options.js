import path from 'node:path';

export const EXECUTION_CONFIRMATION = 'REMOVE-AND-APPEAL';

export function usage() {
  return `
Antigravity BitBrowser automation

Usage:
  npm start -- --browser-id <BitBrowser profile id> [options]

Required for a real run:
  --browser-id <id>              BitBrowser profile ID (or BITBROWSER_ID)

Modes:
  --preview                      Locate every control but do not change the account (default)
  --execute                      Remove access, accept the terms, and submit the appeal
  --confirm ${EXECUTION_CONFIRMATION}
                                 Required together with --execute

Options:
  --bitbrowser-api <url>         Default: http://127.0.0.1:54345
  --cdp <url>                    Connect directly to an existing CDP endpoint
  --linked-apps-url <url>        Override the Google linked-apps URL
  --appeal-url <url>             Override the Antigravity appeal URL
  --credentials-stdin            Read one JSON credentials object from standard input
  --birthday <YYYY-MM-DD>        Complete Google's missing-birthday interstitial
  --login-timeout <seconds>      Time allowed for manual Google login (default: 600)
  --action-timeout <seconds>     Time allowed for each UI step (default: 30)
  --stop-at-login                Return successfully when Google asks for login
  --screenshots                  Save screenshots in the artifacts directory
  --artifacts-dir <path>         Override the run-artifact directory
  --close-tab                    Close the tab created by this script
  --help                         Show this help

The script never reads or stores a Google password. If the profile is signed out,
complete the Google login manually in the opened BitBrowser window.
`.trim();
}

function requireValue(argv, index, option) {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${option} requires a value`);
  }
  return value;
}

function parsePositiveSeconds(value, option) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`${option} must be a positive number of seconds`);
  }
  return Math.round(seconds * 1000);
}

export function parseArgs(argv, env = process.env, cwd = process.cwd()) {
  const options = {
    mode: 'preview',
    browserId: env.BITBROWSER_ID || '',
    bitbrowserApi: env.BITBROWSER_API || 'http://127.0.0.1:54345',
    cdpUrl: '',
    linkedAppsUrl: 'https://myaccount.google.com/linkedapps',
    appealUrl: 'https://antigravity.google.com/appeal',
    credentialsStdin: false,
    credentials: null,
    birthday: '',
    loginTimeoutMs: 600_000,
    actionTimeoutMs: 30_000,
    stopAtLogin: false,
    screenshots: false,
    closeTab: false,
    confirmation: '',
    artifactsDir: '',
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case '--browser-id':
        options.browserId = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--bitbrowser-api':
        options.bitbrowserApi = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--cdp':
        options.cdpUrl = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--linked-apps-url':
        options.linkedAppsUrl = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--appeal-url':
        options.appealUrl = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--credentials-stdin':
        options.credentialsStdin = true;
        break;
      case '--birthday':
        options.birthday = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--login-timeout':
        options.loginTimeoutMs = parsePositiveSeconds(requireValue(argv, index, arg), arg);
        index += 1;
        break;
      case '--action-timeout':
        options.actionTimeoutMs = parsePositiveSeconds(requireValue(argv, index, arg), arg);
        index += 1;
        break;
      case '--artifacts-dir':
        options.artifactsDir = path.resolve(cwd, requireValue(argv, index, arg));
        index += 1;
        break;
      case '--confirm':
        options.confirmation = requireValue(argv, index, arg);
        index += 1;
        break;
      case '--execute':
        options.mode = 'execute';
        break;
      case '--preview':
        options.mode = 'preview';
        break;
      case '--stop-at-login':
        options.stopAtLogin = true;
        break;
      case '--screenshots':
        options.screenshots = true;
        break;
      case '--close-tab':
        options.closeTab = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!options.artifactsDir) {
    const stamp = new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, 'Z');
    options.artifactsDir = path.resolve(cwd, 'artifacts', stamp);
  }

  return options;
}

export function validateOptions(options) {
  if (options.help) {
    return;
  }
  if (!options.cdpUrl && !options.browserId) {
    throw new Error('Provide --browser-id, BITBROWSER_ID, or --cdp');
  }
  if (options.mode === 'execute' && options.confirmation !== EXECUTION_CONFIRMATION) {
    throw new Error(
      `--execute requires --confirm ${EXECUTION_CONFIRMATION}. ` +
        'This prevents accidental account revocation or appeal submission.',
    );
  }
  if (options.birthday) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(options.birthday);
    if (!match) {
      throw new Error('--birthday must use YYYY-MM-DD');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day ||
      date.getTime() >= Date.now()
    ) {
      throw new Error('--birthday must be a valid date in the past');
    }
  }
  for (const [name, value] of [
    ['--bitbrowser-api', options.bitbrowserApi],
    ['--linked-apps-url', options.linkedAppsUrl],
    ['--appeal-url', options.appealUrl],
  ]) {
    try {
      new URL(value);
    } catch {
      throw new Error(`${name} must be a valid URL`);
    }
  }
}
