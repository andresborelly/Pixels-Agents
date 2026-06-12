import * as vscode from 'vscode';

import type { ChatAttachment } from '../../core/src/messages.js';
import type { AgentDefinition } from '../../core/src/provider.js';
import { AgentStateStore } from '../../server/src/agentStateStore.js';
import { copilotProvider, M365Client } from '../../server/src/providers/index.js';
import type { AgentState } from '../../server/src/types.js';
import { launchCopilotAgent } from './agentManager.js';
import { CONFIG_KEY_M365_TOKEN_ENDPOINT } from './constants.js';

/** Callback type for sending messages to the Pixel Agents webview */
type WebviewSender = (message: Record<string, unknown>) => void;

/**
 * CopilotBridge: registers Chat Participants for the RH multi-agent system
 * and wires their lifecycle events to Pixel Agents agent states.
 *
 * Each Chat Participant (@LIA, @LIA-HV, @LIA-DISC, @SOPORTE-TI, @LOGIX)
 * maps to one Pixel Agents character. LIA orchestrates by detecting intent
 * and routing to sub-agents.
 */
export class CopilotBridge {
  private webviewSender: WebviewSender | null = null;
  private m365Client: M365Client | null = null;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: AgentStateStore,
    private readonly nextAgentId: { current: number },
    private readonly activeAgentId: { current: number | null },
    private readonly persistAgents: () => void,
  ) {}

  /** Set the callback for sending messages to the Pixel Agents webview */
  setWebviewSender(sender: WebviewSender): void {
    this.webviewSender = sender;
  }

  /** Register all RH Chat Participants */
  initialize(): void {
    const agents = copilotProvider.getAgentDefinitions();
    for (const def of agents) {
      this.registerParticipant(def);
    }
    console.log(`[CopilotBridge] Registered ${agents.length} Chat Participants`);
  }

  private sendToWebview(message: Record<string, unknown>): void {
    this.webviewSender?.(message);
  }

  /** Get or create a Pixel Agents agent for a Chat Participant */
  private resolveAgent(def: AgentDefinition): AgentState | undefined {
    // Find existing agent by agentName
    for (const [, agent] of this.store) {
      if (agent.agentName === def.name) {
        return agent;
      }
    }
    return undefined;
  }

  private async ensureAgent(def: AgentDefinition): Promise<number> {
    const existing = this.resolveAgent(def);
    if (existing) return existing.id;

    // Import launchCopilotAgent and create a new agent
    const prevIds = new Set(this.store.keys());
    await launchCopilotAgent(
      this.nextAgentId,
      this.store,
      this.activeAgentId,
      this.persistAgents,
      def.id,
    );

    // Find the newly created agent
    for (const [id] of this.store) {
      if (!prevIds.has(id)) {
        return id;
      }
    }
    throw new Error(`Failed to create agent for ${def.id}`);
  }

  /** Notify webview of a tool/activity start for a character */
  private notifyToolStart(agentId: number, toolName: string, status: string): void {
    const toolId = `copilot-${Date.now()}`;
    this.sendToWebview({
      type: 'agentToolStart',
      id: agentId,
      toolId,
      status,
      toolName,
    });
  }

  private notifyToolDone(agentId: number): void {
    this.sendToWebview({
      type: 'agentToolDone',
      id: agentId,
    });
  }

  private notifyStatus(agentId: number, status: string): void {
    this.sendToWebview({
      type: 'agentStatus',
      id: agentId,
      status,
    });
  }

  private registerParticipant(def: AgentDefinition): void {
    const participantId = def.id.toLowerCase();

    const participant = vscode.chat.createChatParticipant(
      participantId,
      async (
        request: vscode.ChatRequest,
        _context: vscode.ChatContext,
        stream: vscode.ChatResponseStream,
        _token: vscode.CancellationToken,
      ) => {
        await this.handleChatRequest(def, participantId, request, stream);
      },
    );

    participant.iconPath = vscode.Uri.joinPath(
      this.context.extensionUri,
      'dist',
      'assets',
      'rh',
      `${def.id.toLowerCase()}.png`,
    );

    this.context.subscriptions.push(participant);
    console.log(`[CopilotBridge] Registered @${participantId} (${def.name})`);
  }

  private async getM365AccessToken(): Promise<string> {
    const session = await vscode.authentication.getSession('microsoft', [
      'https://api.powerplatform.com/.default',
    ], { createIfNone: true });
    return session.accessToken;
  }

  private async ensureM365Client(): Promise<M365Client | null> {
    const config = vscode.workspace.getConfiguration();
    const endpoint = config.get<string>(CONFIG_KEY_M365_TOKEN_ENDPOINT, '');
    if (!endpoint) return null;

    if (!this.m365Client) {
      this.m365Client = new M365Client({
        tokenEndpoint: endpoint,
        getAccessToken: () => this.getM365AccessToken(),
      });
    }
    return this.m365Client;
  }

  private async handleChatRequest(
    def: AgentDefinition,
    participantId: string,
    request: vscode.ChatRequest,
    stream: vscode.ChatResponseStream,
  ): Promise<void> {
    // 1. Ensure agent exists in Pixel Agents
    let agentId: number;
    try {
      agentId = await this.ensureAgent(def);
    } catch (err) {
      stream.markdown(`Error al crear el agente: ${err}`);
      return;
    }

    // 2. Mark agent active
    this.activeAgentId.current = agentId;
    this.notifyToolStart(agentId, 'chat', `Procesando solicitud...`);

    // 3. LIA orchestrator: detect intent and route
    if (def.id === 'LIA') {
      await this.handleLiaRequest(agentId, participantId, request, stream);
    } else {
      // Sub-agents: process the request directly
      await this.handleSubAgentRequest(def, agentId, request, stream);
    }

    // 4. Mark complete
    this.notifyToolDone(agentId);
  }

  private async handleLiaRequest(
    agentId: number,
    _participantId: string,
    request: vscode.ChatRequest,
    stream: vscode.ChatResponseStream,
  ): Promise<void> {
    const m365 = await this.ensureM365Client();

    if (m365) {
      // Forward to M365 Copilot agent
      try {
        this.notifyStatus(agentId, 'Consultando a LIA - Recursos Humanos...');
        stream.markdown(`_Consultando a LIA en Microsoft 365 Copilot..._\n\n`);

        await m365.startConversation();
        await m365.sendMessage(request.prompt);

        // Poll for response (DirectLine returns activities)
        const waitForResponse = async (maxAttempts = 30, delayMs = 1000): Promise<string[]> => {
          for (let i = 0; i < maxAttempts; i++) {
            await new Promise((r) => setTimeout(r, delayMs));
            const messages = await m365.getResponses();
            if (messages.length > 0) return messages;
          }
          return [];
        };

        const responses = await waitForResponse();

        if (responses.length > 0) {
          for (const msg of responses) {
            stream.markdown(msg);
          }
        } else {
          stream.markdown(
            'No se recibió respuesta del agente de M365 Copilot. Intenta de nuevo.',
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        stream.markdown(
          `Error al conectar con M365 Copilot: ${msg}\n\n` +
            `Verifica que el **Token Endpoint** esté configurado correctamente en ` +
            `la configuración de Pixel Agents.`,
        );
      }
      return;
    }

    // Fallback: local intent detection when M365 is not configured
    const prompt = request.prompt;
    const intent = copilotProvider.detectIntent(prompt, {
      filePath: undefined,
      workspaceFolder: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    });

    if (intent && intent.agentId !== 'LIA') {
      const subDef = copilotProvider
        .getAgentDefinitions()
        .find((a) => a.id === intent.agentId);

      if (subDef) {
        this.notifyStatus(agentId, `Delegando a ${subDef.name}...`);
        stream.markdown(
          `Detecto que necesitas ayuda de **${subDef.name}**. ` +
            `Usa **@${subDef.id.toLowerCase()}** directamente para recibir asistencia especializada.\n\n` +
            `*Confianza: ${Math.round(intent.confidence * 100)}%*`,
        );
        return;
      }
    }

    this.notifyStatus(agentId, 'Procesando consulta general...');
    stream.markdown(
      `Soy **LIA (HR Orchestrator)**. Puedo ayudarte con:\n\n` +
        `- **@LIA-HV**: Análisis de hojas de vida y matching con vacantes\n` +
        `- **@LIA-DISC**: Procesos disciplinarios y políticas internas\n` +
        `- **@SOPORTE-TI**: Tickets y soporte técnico Rsales\n` +
        `- **@LOGIX**: Auditoría logística y validación de trazabilidad\n\n` +
        `Usa **@** seguido del nombre del agente para hablar directamente con el especialista.`,
    );
  }

  private async handleSubAgentRequest(
    def: AgentDefinition,
    agentId: number,
    _request: vscode.ChatRequest,
    stream: vscode.ChatResponseStream,
  ): Promise<void> {
    this.notifyStatus(agentId, `Analizando como ${def.name}...`);

    // In Phase 2, sub-agents respond with their system prompt context.
    // In Phase 4, this will use MCP tools for actual processing.
    stream.markdown(
      `**${def.name}** listo para procesar tu solicitud.\n\n` +
        `${def.description}\n\n` +
        `*Las herramientas MCP estarán disponibles en la próxima fase.*`,
    );
  }

  /** Handle a chat message from the webview ChatPanel (e.g. CORA). Routes to M365 Copilot. */
  async handleWebviewChatMessage(
    agentId: number,
    text: string,
    onResponse: (message: Record<string, unknown>) => void,
    attachments?: ChatAttachment[],
  ): Promise<void> {
    console.log(`[CopilotBridge] handleWebviewChatMessage called: agentId=${agentId}, text="${text}"`);
    if (attachments?.length) {
      console.log(`[CopilotBridge] Attachments not yet supported via webview chat, sending text only`);
    }

    const m365 = await this.ensureM365Client();
    console.log(`[CopilotBridge] M365 client available: ${m365 !== null}`);
    if (!m365) {
      console.log(`[CopilotBridge] M365 not configured, sending fallback response`);
      onResponse({
        type: 'messageResponse',
        agentId,
        text: 'CORA está en modo demostración. Conecta el Token Endpoint de M365 en Settings → Extension Settings → Pixel Agents → M365 Token Endpoint para activar la IA en el chat.',
        done: true,
      });
      return;
    }

    try {
      console.log(`[CopilotBridge] Starting M365 conversation...`);
      this.notifyToolStart(agentId, 'chat', 'Enviando mensaje a CORA...');

      console.log(`[CopilotBridge] Conversation started, sending message...`);
      await m365.sendMessage(text);
      console.log(`[CopilotBridge] Message sent, polling for response...`);

      // Poll for response (DirectLine returns activities)
      const maxAttempts = 30;
      const delayMs = 1000;
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((r) => setTimeout(r, delayMs));
        const messages = await m365.getResponses();
        console.log(`[CopilotBridge] Poll attempt ${i + 1}/${maxAttempts}: ${messages.length} messages`);
        if (messages.length > 0) {
          console.log(`[CopilotBridge] Got ${messages.length} messages, sending to webview`);
          for (const msg of messages) {
            onResponse({
              type: 'messageResponse',
              agentId,
              text: msg,
              done: false,
            });
          }
          onResponse({
            type: 'messageResponse',
            agentId,
            text: '',
            done: true,
          });
          return;
        }
      }

      console.log(`[CopilotBridge] No response after ${maxAttempts} polling attempts`);
      onResponse({
        type: 'messageResponse',
        agentId,
        text: 'No se recibió respuesta del agente CORA. Intenta de nuevo.',
        done: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[CopilotBridge] Error in M365 chat: ${msg}`);
      onResponse({
        type: 'messageResponse',
        agentId,
        text: `Error al conectar con CORA: ${msg}\n\nVerifica que el Token Endpoint esté configurado correctamente en la configuración de Pixel Agents.`,
        done: true,
      });
    } finally {
      console.log(`[CopilotBridge] handleWebviewChatMessage done for agent ${agentId}`);
      this.notifyToolDone(agentId);
    }
  }
}
