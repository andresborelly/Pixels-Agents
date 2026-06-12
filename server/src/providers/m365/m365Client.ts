export interface M365ClientConfig {
  tokenEndpoint: string;
  getAccessToken: () => Promise<string>;
}

interface DirectLineToken {
  token: string;
  conversationId: string;
  expiresIn: number;
}

interface BotActivity {
  type: string;
  from?: { role?: string; id?: string };
  text?: string;
  id?: string;
}

export class M365Client {
  readonly kind = 'm365' as const;
  readonly id = 'm365-copilot' as const;

  private config: M365ClientConfig;
  private token: DirectLineToken | null = null;
  private tokenExpiresAt = 0;
  private directLineDomain = 'https://directline.botframework.com';

  constructor(config: M365ClientConfig) {
    this.config = config;
  }

  private get isConnected(): boolean {
    return this.token !== null && Date.now() < this.tokenExpiresAt;
  }

  private async acquireDirectLineToken(): Promise<DirectLineToken> {
    const accessToken = await this.config.getAccessToken();

    const response = await fetch(this.config.tokenEndpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `M365: token request failed (${response.status})${body ? `: ${body.slice(0, 200)}` : ''}`,
      );
    }

    const data = (await response.json()) as Record<string, unknown>;

    const token = String(data.token ?? data.accessToken ?? '');
    const conversationId = String(data.conversationId ?? data.conversation_id ?? data.conversationIdentifier ?? '');
    const expiresIn = Number(data.expires_in ?? data.expiresIn ?? 3600);

    if (!token) {
      throw new Error('M365: no Direct Line token in response');
    }

    return { token, conversationId, expiresIn };
  }

  private async discoverRegionalEndpoint(accessToken: string): Promise<void> {
    const endpoint = this.config.tokenEndpoint;
    const baseUrl = endpoint.includes('/copilotstudio')
      ? endpoint.slice(0, endpoint.indexOf('/copilotstudio'))
      : endpoint.slice(0, endpoint.indexOf('/powervirtualagents'));

    if (!baseUrl) return;

    const apiVersion = '2022-03-01-preview';
    const settingsUrl = `${baseUrl}/powervirtualagents/regionalchannelsettings?api-version=${apiVersion}`;

    try {
      const res = await fetch(settingsUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const settings = (await res.json()) as { channelUrlsById?: { directline?: string } };
        if (settings.channelUrlsById?.directline) {
          this.directLineDomain = settings.channelUrlsById.directline.replace(/\/$/, '');
        }
      }
    } catch {
      // fallback to default Direct Line URL
    }
  }

  async startConversation(): Promise<void> {
    const accessToken = await this.config.getAccessToken();
    const dlToken = await this.acquireDirectLineToken();

    this.token = dlToken;
    this.tokenExpiresAt = Date.now() + dlToken.expiresIn * 1000;

    await this.discoverRegionalEndpoint(accessToken);

    if (!this.token.conversationId) {
      const convRes = await fetch(`${this.directLineDomain}/v3/directline/conversations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (convRes.ok) {
        const convData = (await convRes.json()) as { conversationId?: string };
        if (convData.conversationId) {
          this.token.conversationId = convData.conversationId;
        }
      } else {
        throw new Error(`M365: failed to create conversation (${convRes.status})`);
      }
    }
  }

  async sendMessage(text: string): Promise<void> {
    if (!this.isConnected && this.token) {
      await this.startConversation();
    } else if (!this.token) {
      await this.startConversation();
    }

    const url = `${this.directLineDomain}/v3/directline/conversations/${this.token!.conversationId}/activities`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token!.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'message',
        from: { id: 'user', name: 'Pixel Agents User' },
        text,
      }),
    });

    if (!res.ok) {
      throw new Error(`M365: send message failed (${res.status})`);
    }
  }

  async getResponses(): Promise<string[]> {
    if (!this.token?.conversationId) {
      throw new Error('M365: conversation not started');
    }

    const url = `${this.directLineDomain}/v3/directline/conversations/${this.token.conversationId}/activities`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.token.token}` },
    });

    if (!res.ok) {
      throw new Error(`M365: get responses failed (${res.status})`);
    }

    const data = (await res.json()) as { activities?: BotActivity[] };
    return (data.activities ?? [])
      .filter((a) => a.from?.role === 'bot' && a.type === 'message')
      .map((a) => a.text ?? '')
      .filter(Boolean);
  }

  dispose(): void {
    this.token = null;
    this.tokenExpiresAt = 0;
  }
}
