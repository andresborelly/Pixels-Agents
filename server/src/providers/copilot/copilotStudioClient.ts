import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const CONFIG_FILE_DIR = '.pixel-agents';
const CONFIG_FILE_NAME = 'config.json';

const DIRECT_LINE_BASE = 'https://directline.botframework.com/v3/directline';

export interface ChatAttachment {
  contentType: string;
  contentBase64: string;
  name: string;
}

interface DirectLineAttachment {
  contentType: string;
  contentUrl: string;
  name: string;
}

interface DirectLineActivity {
  type: string;
  from: { id: string; name?: string };
  text?: string;
  speak?: string;
  attachments?: DirectLineAttachment[];
  [key: string]: unknown;
}

export class CopilotStudioClient {
  private token: string;
  private conversationId: string | null = null;
  private watermark: string | null = null;
  private tokenCreatedAt: number = Date.now();

  private static readonly TOKEN_TTL_MS = 20 * 60 * 60 * 1000; // 20 hours (refresh before 24h expiry)

  constructor(token: string) {
    this.token = token;
    console.log('[CORA] CopilotStudioClient created');
  }

  static loadTokenFromConfig(): string | null {
    try {
      const configPath = path.join(os.homedir(), CONFIG_FILE_DIR, CONFIG_FILE_NAME);
      if (!fs.existsSync(configPath)) return null;
      const raw = fs.readFileSync(configPath, 'utf-8');
      const config = JSON.parse(raw);
      // Check top-level first (after writeConfig), then standalone namespace (original location)
      return config.coraDirectLineToken ?? config.standalone?.coraDirectLineToken ?? null;
    } catch {
      return null;
    }
  }

  private async request<T>(method: string, url: string, body?: string): Promise<T> {
    console.log(`[CORA] ${method} ${url}`);
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body,
    });
    console.log(`[CORA] Response: ${res.status} ${res.statusText}`);
    if (!res.ok) {
      const errText = await res.text();
      console.error(`[CORA] API error ${res.status}:`, errText);
      throw new Error(`DirectLine API error ${res.status}: ${errText}`);
    }
    return res.json() as Promise<T>;
  }

  async startConversation(): Promise<string> {
    console.log('[CORA] Starting new conversation...');
    const data = await this.request<{ conversationId: string; token?: string }>(
      'POST',
      `${DIRECT_LINE_BASE}/conversations`,
    );
    this.conversationId = data.conversationId;
    if (data.token) this.token = data.token;
    console.log('[CORA] Conversation started, id:', this.conversationId);
    return this.conversationId;
  }

  async sendMessage(text: string, attachments?: ChatAttachment[]): Promise<string> {
    if (!this.conversationId) await this.startConversation();
    const activity: DirectLineActivity = {
      type: 'message',
      from: { id: 'user', name: 'User' },
      text,
    };
    if (attachments && attachments.length > 0) {
      activity.attachments = attachments.map((a) => ({
        contentType: a.contentType,
        contentUrl: `data:${a.contentType};base64,${a.contentBase64}`,
        name: a.name,
      }));
      console.log(`[CORA] Including ${attachments.length} attachment(s):`, attachments.map((a) => a.name));
    }
    console.log(`[CORA] Sending message: "${text.substring(0, 80)}${text.length > 80 ? '...' : ''}"`);
    const data = await this.request<{ id: string }>(
      'POST',
      `${DIRECT_LINE_BASE}/conversations/${this.conversationId}/activities`,
      JSON.stringify(activity),
    );
    console.log('[CORA] Message sent, activity id:', data.id);
    return data.id;
  }

  async getResponses(): Promise<{ text: string; attachments: DirectLineAttachment[] }[]> {
    if (!this.conversationId) return [];
    const query = this.watermark ? `?watermark=${this.watermark}` : '';
    const data = await this.request<{
      activities: DirectLineActivity[];
      watermark?: string;
    }>(
      'GET',
      `${DIRECT_LINE_BASE}/conversations/${this.conversationId}/activities${query}`,
    );
    this.watermark = data.watermark ?? null;
    const responses = (data.activities || [])
      .filter((a) => a.from?.id !== 'user' && a.type === 'message')
      .map((a) => ({
        text: a.text ?? '',
        attachments: (a.attachments as DirectLineAttachment[]) ?? [],
      }));
    if (responses.length > 0) {
      console.log(`[CORA] Got ${responses.length} response(s):`, responses.map((r) => r.text.substring(0, 60)));
    }
    return responses;
  }

  async refreshToken(): Promise<void> {
    console.log('[CORA] Refreshing token...');
    const data = await this.request<{ token: string }>(
      'POST',
      `${DIRECT_LINE_BASE}/tokens/refresh`,
    );
    this.token = data.token;
    this.tokenCreatedAt = Date.now();
    console.log('[CORA] Token refreshed successfully');
  }

  async ensureValidToken(): Promise<void> {
    // Direct Line Secrets (start with EP5) don't expire — skip refresh
    if (this.token.startsWith('EP5')) return;
    if (Date.now() - this.tokenCreatedAt > CopilotStudioClient.TOKEN_TTL_MS) {
      console.log('[CORA] Token expiring soon, refreshing...');
      await this.refreshToken();
    }
  }

  async validateToken(): Promise<boolean> {
    try {
      await this.startConversation();
      console.log('[CORA] Token validation passed');
      return true;
    } catch (err) {
      console.error('[CORA] Token validation failed:', err);
      return false;
    }
  }
}
