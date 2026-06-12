const STORAGE_KEY_ENDPOINT = 'pixel-agents-m365-endpoint';
const STORAGE_KEY_TOKEN = 'pixel-agents-m365-token';

export interface M365Config {
  endpoint: string;
  accessToken: string;
}

export function saveM365Config(cfg: M365Config): void {
  localStorage.setItem(STORAGE_KEY_ENDPOINT, cfg.endpoint);
  localStorage.setItem(STORAGE_KEY_TOKEN, cfg.accessToken);
}

export function loadM365Config(): M365Config {
  return {
    endpoint: localStorage.getItem(STORAGE_KEY_ENDPOINT) ?? '',
    accessToken: localStorage.getItem(STORAGE_KEY_TOKEN) ?? '',
  };
}

export function isM365Configured(): boolean {
  const cfg = loadM365Config();
  // Direct Line Secret (EP5) does not need the endpoint URL
  if (cfg.accessToken.startsWith('EP5')) return true;
  return !!cfg.endpoint && !!cfg.accessToken;
}

// ── Proxy helper ──────────────────────────────────────────────
// In browser dev mode, direct fetch to external APIs is blocked by CORS.
// Instead, we route through the Vite dev server middleware at /api/m365/proxy
// (see vite.config.ts m365ProxyMiddleware). The middleware runs in Node.js
// where CORS does not apply, and returns the real response to the browser.

async function proxyFetch(url: string, options?: RequestInit): Promise<Response> {
  const proxyBody = JSON.stringify({
    url,
    method: options?.method || 'GET',
    headers:
      options?.headers instanceof Headers
        ? Object.fromEntries(options.headers.entries())
        : (options?.headers as Record<string, string>) || {},
    body: options?.body || undefined,
  });

  return fetch('/api/m365/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: proxyBody,
  });
}

interface DirectLineToken {
  token: string;
  conversationId: string;
}

async function getDirectLineToken(config: M365Config): Promise<DirectLineToken> {
  const response = await proxyFetch(config.endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `Token request failed (${response.status})${body ? `: ${body.slice(0, 200)}` : ''}`,
    );
  }

  const data = (await response.json()) as Record<string, unknown>;
  const token = String(data.token ?? data.accessToken ?? '');
  const conversationId = String(data.conversationId ?? data.conversation_id ?? data.conversationIdentifier ?? '');

  if (!token) {
    throw new Error('No Direct Line token in response');
  }

  return { token, conversationId };
}

async function discoverRegionalEndpoint(
  endpoint: string,
  accessToken: string,
): Promise<string> {
  const baseUrl = endpoint.includes('/copilotstudio')
    ? endpoint.slice(0, endpoint.indexOf('/copilotstudio'))
    : endpoint.includes('/powervirtualagents')
      ? endpoint.slice(0, endpoint.indexOf('/powervirtualagents'))
      : '';

  if (!baseUrl) return 'https://directline.botframework.com';

  const apiVersion = '2022-03-01-preview';
  const settingsUrl = `${baseUrl}/powervirtualagents/regionalchannelsettings?api-version=${apiVersion}`;

  try {
    const res = await proxyFetch(settingsUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const settings = (await res.json()) as { channelUrlsById?: { directline?: string } };
      if (settings.channelUrlsById?.directline) {
        return settings.channelUrlsById.directline.replace(/\/$/, '');
      }
    }
  } catch {
    // fallback to default Direct Line URL
  }

  return 'https://directline.botframework.com';
}

async function startConversation(
  dlToken: string,
  dlDomain: string,
  conversationId?: string,
): Promise<string> {
  if (conversationId) return conversationId;

  const res = await proxyFetch(`${dlDomain}/v3/directline/conversations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${dlToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    throw new Error(`Failed to create conversation (${res.status})`);
  }

  const data = (await res.json()) as { conversationId?: string };
  if (!data.conversationId) {
    throw new Error('No conversationId in response');
  }

  return data.conversationId;
}

// ── Dataverse-backed conversation API ─────────────────────────
// Used when the endpoint URL contains '/dataverse-backed/'.
// POST to the conversations endpoint to create a conversation,
// then send/receive activities via the same base URL.

async function startDataverseConversation(
  endpoint: string,
  accessToken: string,
): Promise<{ conversationId: string; activitiesUrl: string }> {
  const res = await proxyFetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(
      `Failed to start conversation (${res.status})${body ? `: ${body.slice(0, 200)}` : ''}`,
    );
  }

  const data = (await res.json()) as { conversationId?: string };
  if (!data.conversationId) {
    throw new Error('No conversationId in Dataverse response');
  }

  const activitiesUrl = endpoint.replace(
    '/conversations?',
    `/conversations/${data.conversationId}/activities?`,
  );
  if (activitiesUrl === endpoint) {
    throw new Error('Invalid endpoint: missing /conversations? in URL');
  }

  return { conversationId: data.conversationId, activitiesUrl };
}

export interface M365ChatOptions {
  agentId: number;
  text: string;
  onResponse: (msg: { type: 'messageResponse'; agentId: number; text: string; done: boolean }) => void;
}

export async function sendM365Message(options: M365ChatOptions): Promise<void> {
  const config = loadM365Config();
  if (!config.accessToken) {
    options.onResponse({
      type: 'messageResponse',
      agentId: options.agentId,
      text: 'M365 no está configurado. Abre Settings → configura el Token Endpoint y Access Token.',
      done: true,
    });
    return;
  }

  try {
    // ── Protocol detection ──────────────────────────────────────
    const isDataverse = config.endpoint.includes('/dataverse-backed/');
    const isDirectLineSecret = config.accessToken.startsWith('EP5');

    if (!config.endpoint && !isDirectLineSecret) {
      options.onResponse({
        type: 'messageResponse',
        agentId: options.agentId,
        text: 'El Token Endpoint es requerido. Si usas Direct Line Secret (EP5...) no necesitas endpoint.',
        done: true,
      });
      return;
    }

    // ── Create conversation ─────────────────────────────────────
    let conversationId: string;
    let apiBase: string;
    let authToken: string;

    if (isDataverse) {
      const dv = await startDataverseConversation(config.endpoint, config.accessToken);
      conversationId = dv.conversationId;
      apiBase = dv.activitiesUrl;
      authToken = config.accessToken;
    } else if (isDirectLineSecret) {
      authToken = config.accessToken;
      conversationId = await startConversation(authToken, 'https://directline.botframework.com', '');
      apiBase = `https://directline.botframework.com/v3/directline/conversations/${conversationId}/activities`;
    } else {
      const dlTokenInfo = await getDirectLineToken(config);
      authToken = dlTokenInfo.token;
      const dlDomain = await discoverRegionalEndpoint(config.endpoint, config.accessToken);
      conversationId = await startConversation(authToken, dlDomain, dlTokenInfo.conversationId);
      apiBase = `${dlDomain}/v3/directline/conversations/${conversationId}/activities`;
    }

    // ── Send message ────────────────────────────────────────────
    const sendRes = await proxyFetch(apiBase, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'message',
        from: { id: 'user', name: 'Pixel Agents User' },
        text: options.text,
      }),
    });

    if (!sendRes.ok) {
      throw new Error(`Send message failed (${sendRes.status})`);
    }

    // ── Poll for response ───────────────────────────────────────
    const maxAttempts = 30;
    const delayMs = 1000;
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, delayMs));

      const pollRes = await proxyFetch(apiBase, {
        headers: { Authorization: `Bearer ${authToken}` },
      });

      if (!pollRes.ok) continue;

      const data = (await pollRes.json()) as { activities?: Array<{ type: string; from?: { role?: string }; text?: string }> };
      const botMessages = (data.activities ?? [])
        .filter((a) => a.from?.role === 'bot' && a.type === 'message')
        .map((a) => a.text ?? '')
        .filter(Boolean);

      if (botMessages.length > 0) {
        for (const msgText of botMessages) {
          options.onResponse({
            type: 'messageResponse',
            agentId: options.agentId,
            text: msgText,
            done: false,
          });
        }
        options.onResponse({
          type: 'messageResponse',
          agentId: options.agentId,
          text: '',
          done: true,
        });
        return;
      }
    }

    options.onResponse({
      type: 'messageResponse',
      agentId: options.agentId,
      text: 'No se recibió respuesta del agente. Intenta de nuevo.',
      done: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    options.onResponse({
      type: 'messageResponse',
      agentId: options.agentId,
      text: `Error al conectar con M365: ${msg}`,
      done: true,
    });
  }
}
