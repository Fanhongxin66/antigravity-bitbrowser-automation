function endpoint(baseUrl, pathname) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return new URL(pathname.replace(/^\//, ''), base);
}

export async function postJson(url, payload, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`BitBrowser API returned non-JSON data (${response.status})`);
    }
    if (!response.ok || body.success !== true) {
      const message = body?.msg || body?.message || `HTTP ${response.status}`;
      throw new Error(`BitBrowser API request failed: ${message}`);
    }
    return body.data;
  } finally {
    clearTimeout(timer);
  }
}

export async function openBrowserProfile({ apiBase, browserId, timeoutMs = 30_000 }) {
  const data = await postJson(endpoint(apiBase, '/browser/open'), { id: browserId }, timeoutMs);
  if (!data?.http && !data?.ws) {
    throw new Error('BitBrowser did not return a CDP endpoint');
  }
  return {
    cdpUrl: data.http ? `http://${data.http.replace(/^https?:\/\//, '')}` : data.ws,
    profile: {
      id: browserId,
      name: data.name || '',
      seq: data.seq ?? null,
      coreVersion: data.coreVersion || '',
    },
  };
}

export async function listBrowserProfiles(apiBase, pageSize = 100) {
  const data = await postJson(endpoint(apiBase, '/browser/list'), { page: 0, pageSize });
  return (data?.list || []).map((profile) => ({
    id: profile.id,
    seq: profile.seq,
    name: profile.name,
    status: profile.status === 1 ? 'open' : 'closed',
    group: profile.groupName || '',
    remark: profile.remark || '',
  }));
}

export function parseProxyConfig(proxyInput) {
  if (!proxyInput) {
    return { proxyType: 'noproxy' };
  }
  if (typeof proxyInput === 'object') {
    const rawType = String(proxyInput.type || proxyInput.proxyType || 'http').toLowerCase();
    const proxyType = rawType.startsWith('socks5')
      ? 'socks5'
      : rawType === 'https'
        ? 'https'
        : rawType === 'noproxy'
          ? 'noproxy'
          : 'http';
    if (proxyType === 'noproxy' || !proxyInput.host) {
      return { proxyType: 'noproxy' };
    }
    return {
      proxyType,
      host: String(proxyInput.host),
      port: Number(proxyInput.port),
      proxyUserName: String(proxyInput.username || proxyInput.proxyUserName || ''),
      proxyPassword: String(proxyInput.password || proxyInput.proxyPassword || ''),
    };
  }
  const raw = String(proxyInput).trim();
  if (!raw) {
    return { proxyType: 'noproxy' };
  }
  if (/^[a-z0-9+.-]+:\/\//i.test(raw)) {
    const parsed = new URL(raw);
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    const proxyType = scheme.startsWith('socks5')
      ? 'socks5'
      : scheme === 'https'
        ? 'https'
        : 'http';
    return {
      proxyType,
      host: parsed.hostname,
      port: Number(parsed.port || (proxyType === 'https' ? 443 : 80)),
      proxyUserName: decodeURIComponent(parsed.username || ''),
      proxyPassword: decodeURIComponent(parsed.password || ''),
    };
  }
  const parts = raw.split(':');
  if (parts.length >= 2) {
    return {
      proxyType: 'http',
      host: parts[0].trim(),
      port: Number(parts[1].trim()),
      proxyUserName: parts[2] ? parts[2].trim() : '',
      proxyPassword: parts.length >= 4 ? parts.slice(3).join(':').trim() : '',
    };
  }
  return { proxyType: 'noproxy' };
}

export async function createBrowserProfile({
  apiBase,
  name,
  remark = 'Antigravity unban headed profile',
  proxy = null,
  coreVersion = '148',
  timeoutMs = 30_000,
}) {
  const proxyCfg = parseProxyConfig(proxy);
  const payload = {
    platform: 'https://myaccount.google.com',
    platformIcon: 'myaccount.google.com',
    url: '',
    name: name || `UNBAN-${Date.now()}`,
    remark,
    userName: '',
    password: '',
    cookie: '',
    proxyMethod: 2,
    proxyType: proxyCfg.proxyType,
    isGlobalProxyInfo: false,
    disableTranslatePopup: true,
    browserFingerPrint: {
      coreProduct: 'chrome',
      coreVersion: String(coreVersion || '148'),
      ostype: 'PC',
      os: 'MacIntel',
    },
  };
  if (proxyCfg.proxyType !== 'noproxy') {
    payload.host = proxyCfg.host;
    payload.port = proxyCfg.port;
    payload.proxyUserName = proxyCfg.proxyUserName || '';
    payload.proxyPassword = proxyCfg.proxyPassword || '';
    payload.ipCheckService = 'DB-IP';
  }
  const data = await postJson(endpoint(apiBase, '/browser/update'), payload, timeoutMs);
  const id = typeof data === 'string' ? data : data?.id || data?.browserId || '';
  if (!id) {
    throw new Error('BitBrowser did not return a created profile id');
  }
  return { id, name: payload.name, proxyType: proxyCfg.proxyType };
}

export async function closeBrowserProfile({ apiBase, browserId, timeoutMs = 15_000 }) {
  if (!browserId) return false;
  try {
    await postJson(endpoint(apiBase, '/browser/close'), { id: browserId }, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

export async function deleteBrowserProfile({ apiBase, browserId, timeoutMs = 15_000 }) {
  if (!browserId) return false;
  try {
    await postJson(endpoint(apiBase, '/browser/delete'), { id: browserId }, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

export async function checkBitBrowserHealth(apiBase, timeoutMs = 5_000) {
  try {
    await postJson(endpoint(apiBase, '/health'), {}, timeoutMs);
    return true;
  } catch {
    return false;
  }
}
