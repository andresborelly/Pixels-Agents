import { useCallback, useEffect, useRef, useState } from 'react';

import { transport } from '../../transport/index.js';

interface ChatAttachment {
  contentType: string;
  contentBase64: string;
  name: string;
}

interface ChatMessage {
  agentId: number;
  text: string;
  sender: 'user' | 'bot';
  attachments?: ChatAttachment[];
}

interface ChatPanelProps {
  agentId: number;
  agentName: string;
  messages: ChatMessage[];
  onClose: () => void;
  onSendMessage?: (agentId: number, text: string, sender: 'user' | 'bot') => void;
}

function fileToBase64(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve({ contentType: file.type || 'application/octet-stream', contentBase64: base64, name: file.name });
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export function ChatPanel({ agentId, agentName, messages, onClose, onSendMessage }: ChatPanelProps) {
  const [inputText, setInputText] = useState('');
  const [waitingResponse, setWaitingResponse] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (messages.length > 0 && messages[messages.length - 1].sender === 'bot') {
      setWaitingResponse(false);
    }
  }, [messages]);

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    const newAttachments: ChatAttachment[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_SIZE) {
        alert(`Archivo "${file.name}" excede 10MB. Intenta con uno más pequeño.`);
        continue;
      }
      try {
        newAttachments.push(await fileToBase64(file));
      } catch {
        alert(`Error al leer "${file.name}"`);
      }
    }
    setPendingAttachments((prev) => [...prev, ...newAttachments]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const removeAttachment = useCallback((index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleSend = useCallback(() => {
    const text = inputText.trim();
    if (!text && pendingAttachments.length === 0) return;
    console.log(`[ChatPanel] handleSend: agentId=${agentId}, text="${text}"`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (transport.send as any)({
      type: 'sendMessage',
      agentId,
      text: text || '(archivo adjunto)',
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
    });
    console.log(`[ChatPanel] transport.send called, calling onSendMessage...`);
    onSendMessage?.(agentId, text || '(archivo adjunto)', 'user');
    setInputText('');
    setPendingAttachments([]);
    setWaitingResponse(true);
    console.log(`[ChatPanel] waitingResponse set to true`);
  }, [inputText, agentId, onSendMessage, pendingAttachments]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend]);

  const getAttachmentIcon = (contentType: string): string => {
    if (contentType.startsWith('image/')) return '🖼️';
    if (contentType === 'application/pdf') return '📄';
    if (contentType.includes('word') || contentType.includes('document')) return '📝';
    if (contentType.includes('sheet') || contentType.includes('excel')) return '📊';
    return '📎';
  };

  return (
    <div className="fixed bottom-6 right-6 z-50 w-[420px] h-[520px] bg-white border-2 border-gray-300 flex flex-col shadow-2xl rounded-lg" style={{ imageRendering: 'pixelated' }}>
      <div className="flex items-center justify-between px-4 py-3 bg-accent text-white rounded-t-lg shrink-0">
        <span className="text-base font-bold tracking-wide">{agentName}</span>
        <button onClick={onClose} className="text-xl leading-none cursor-pointer hover:opacity-70 bg-transparent border-none text-white">✕</button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 min-h-0">
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-3/4 px-3 py-2 text-sm leading-snug ${
                msg.sender === 'user'
                  ? 'bg-accent text-white rounded-t-lg rounded-bl-lg'
                  : 'bg-gray-100 text-gray-800 rounded-t-lg rounded-br-lg'
              }`}
            >
              {msg.text && <div>{msg.text}</div>}
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="mt-1 space-y-1">
                  {msg.attachments.map((att, j) => (
                    <div key={j} className={`flex items-center gap-1 text-xs px-2 py-1 rounded ${msg.sender === 'user' ? 'bg-white/20' : 'bg-gray-200'}`}>
                      <span>{getAttachmentIcon(att.contentType)}</span>
                      <span className="truncate max-w-[200px]">{att.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {waitingResponse && (
          <div className="flex justify-start">
            <div className="bg-gray-100 text-gray-500 text-sm px-3 py-2 rounded-t-lg rounded-br-lg italic">
              CORA está escribiendo<span className="animate-pulse">...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {pendingAttachments.length > 0 && (
        <div className="px-3 py-1 border-t border-gray-200 flex flex-wrap gap-1 shrink-0">
          {pendingAttachments.map((att, i) => (
            <div key={i} className="flex items-center gap-1 text-xs bg-gray-100 px-2 py-1 rounded">
              <span>{getAttachmentIcon(att.contentType)}</span>
              <span className="truncate max-w-[120px]">{att.name}</span>
              <button
                onClick={() => removeAttachment(i)}
                className="ml-1 text-gray-500 hover:text-red-500 cursor-pointer bg-transparent border-none text-xs"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="border-t-2 border-gray-200 px-3 py-2 flex gap-2 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileSelect}
          className="hidden"
          accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.png,.jpg,.jpeg,.gif"
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          className="px-2 py-2 bg-gray-100 text-gray-600 text-sm border-2 border-gray-300 cursor-pointer hover:bg-gray-200"
          title="Adjuntar archivo"
        >
          📎
        </button>
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Escribe un mensaje..."
          className="flex-1 px-3 py-2 text-sm border-2 border-gray-300 outline-none focus:border-accent text-gray-900 bg-white"
        />
        <button
          onClick={handleSend}
          disabled={!inputText.trim() && pendingAttachments.length === 0}
          className="px-3 py-2 bg-accent text-white text-sm border-2 border-accent cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          Enviar
        </button>
      </div>
    </div>
  );
}
