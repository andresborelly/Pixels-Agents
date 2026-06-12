import type { ServerMessage } from '../../../core/src/messages.js';
import { isBrowserRuntime } from '../runtime.js';
import { PostMessageTransport } from './postMessageTransport.js';
import type { MessageTransport } from './types.js';
import { WebSocketTransport } from './webSocketTransport.js';

function createTransport(): MessageTransport {
  if (!isBrowserRuntime) {
    return new PostMessageTransport();
  }

  // Browser dev mode: use window message events (browserMock dispatches here)
  if (import.meta.env.DEV) {
    const handlers: Array<(msg: ServerMessage) => void> = [];
    const listener = (e: MessageEvent) => {
      for (const handler of handlers) handler(e.data as ServerMessage);
    };
    window.addEventListener('message', listener);
    return {
      send: (msg) => {
        window.dispatchEvent(new MessageEvent('message', { data: msg }));
      },
      onMessage: (handler) => {
        handlers.push(handler);
        return () => {
          const idx = handlers.indexOf(handler);
          if (idx >= 0) handlers.splice(idx, 1);
        };
      },
      dispose: () => {
        window.removeEventListener('message', listener);
        handlers.length = 0;
      },
    };
  }

  // Standalone browser (production): connect via WebSocket to the same host
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;
  const ws = new WebSocketTransport(wsUrl);
  ws.connect();
  return ws;
}

/** Singleton transport instance. Import this everywhere instead of vscodeApi. */
export const transport: MessageTransport = createTransport();
export type { MessageTransport } from './types.js';
