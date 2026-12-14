#!/usr/bin/env node

import { listBrowserProfiles } from './bitbrowser.js';

const apiBase = process.env.BITBROWSER_API || 'http://127.0.0.1:54345';

try {
  const profiles = await listBrowserProfiles(apiBase);
  console.table(profiles);
} catch (error) {
  console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
