import { useCallback, useEffect, useState } from 'react';

import {
  isM365Configured,
  loadM365Config,
  saveM365Config,
} from '../m365Chat.js';
import { isSoundEnabled, setSoundEnabled } from '../notificationSound.js';
import { isBrowserRuntime } from '../runtime.js';
import { transport } from '../transport/index.js';
import { Button } from './ui/Button.js';
import { Checkbox } from './ui/Checkbox.js';
import { MenuItem } from './ui/MenuItem.js';
import { Modal } from './ui/Modal.js';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDebugMode: boolean;
  onToggleDebugMode: () => void;
  alwaysShowOverlay: boolean;
  onToggleAlwaysShowOverlay: () => void;
  externalAssetDirectories: string[];
  watchAllSessions: boolean;
  onToggleWatchAllSessions: () => void;
  hooksEnabled: boolean;
  onToggleHooksEnabled: () => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  isDebugMode,
  onToggleDebugMode,
  alwaysShowOverlay,
  onToggleAlwaysShowOverlay,
  externalAssetDirectories,
  watchAllSessions,
  onToggleWatchAllSessions,
  hooksEnabled,
  onToggleHooksEnabled,
}: SettingsModalProps) {
  const [soundLocal, setSoundLocal] = useState(isSoundEnabled);
  const [m365Endpoint, setM365Endpoint] = useState('');
  const [m365Token, setM365Token] = useState('');
  const [m365Status, setM365Status] = useState('');

  useEffect(() => {
    if (isBrowserRuntime) {
      const cfg = loadM365Config();
      setM365Endpoint(cfg.endpoint);
      setM365Token(cfg.accessToken);
      setM365Status(isM365Configured() ? '✅ Configurado' : '⚠️ No configurado');
    }
  }, [isOpen]);

  const handleSaveM365 = useCallback(() => {
    saveM365Config({ endpoint: m365Endpoint, accessToken: m365Token });
    setM365Status('✅ Guardado');
    setTimeout(() => {
      setM365Status(isM365Configured() ? '✅ Configurado' : '⚠️ No configurado');
    }, 2000);
  }, [m365Endpoint, m365Token]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Settings">
      <MenuItem
        onClick={() => {
          transport.send({ type: 'openSessionsFolder' });
          onClose();
        }}
      >
        Open Sessions Folder
      </MenuItem>
      <MenuItem
        onClick={() => {
          transport.send({ type: 'exportLayout' });
          onClose();
        }}
      >
        Export Layout
      </MenuItem>
      <MenuItem
        onClick={() => {
          transport.send({ type: 'importLayout' });
          onClose();
        }}
      >
        Import Layout
      </MenuItem>
      <MenuItem
        onClick={() => {
          transport.send({ type: 'addExternalAssetDirectory' });
          onClose();
        }}
      >
        Add Asset Directory
      </MenuItem>
      {externalAssetDirectories.map((dir) => (
        <div key={dir} className="flex items-center justify-between py-4 px-10 gap-8">
          <span
            className="text-xs text-text-muted overflow-hidden text-ellipsis whitespace-nowrap"
            title={dir}
          >
            {dir.split(/[/\\]/).pop() ?? dir}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => transport.send({ type: 'removeExternalAssetDirectory', path: dir })}
            className="shrink-0"
          >
            x
          </Button>
        </div>
      ))}
      <Checkbox
        label="Sound Notifications"
        checked={soundLocal}
        onChange={() => {
          const newVal = !isSoundEnabled();
          setSoundEnabled(newVal);
          setSoundLocal(newVal);
          transport.send({ type: 'setSoundEnabled', enabled: newVal });
        }}
      />
      <Checkbox
        label="Watch All Sessions"
        checked={watchAllSessions}
        onChange={onToggleWatchAllSessions}
      />
      <Checkbox
        label="Instant Detection (Hooks)"
        checked={hooksEnabled}
        onChange={onToggleHooksEnabled}
      />
      <Checkbox
        label="Always Show Labels"
        checked={alwaysShowOverlay}
        onChange={onToggleAlwaysShowOverlay}
      />
      <Checkbox label="Debug View" checked={isDebugMode} onChange={onToggleDebugMode} />
      {isBrowserRuntime && (
        <>
          <hr className="my-3 border-gray-300" />
          <div className="px-4 py-2 space-y-3">
            <div className="text-sm font-bold text-gray-700">M365 Copilot (Modo Navegador)</div>
            <div className="text-xs text-gray-500 mb-2">
              Direct Line Secret (EP5...): solo Access Token. Dataverse autenticado: Token Endpoint + Azure AD token.
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-gray-600 w-28 shrink-0">Token Endpoint:</label>
              <input
                type="text"
                value={m365Endpoint}
                onChange={(e) => setM365Endpoint(e.target.value)}
                placeholder="https://... (opcional con EP5)"
                className="flex-1 px-2 py-1 text-xs border border-gray-300 rounded"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-gray-600 w-28 shrink-0">Access Token:</label>
              <input
                type="password"
                value={m365Token}
                onChange={(e) => setM365Token(e.target.value)}
                placeholder="EP5... o eyJ..."
                className="flex-1 px-2 py-1 text-xs border border-gray-300 rounded"
              />
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={handleSaveM365}>
                Guardar
              </Button>
              <span className="text-xs text-gray-500">{m365Status}</span>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
