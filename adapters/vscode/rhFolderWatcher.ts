import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { RH_INBOX_DIR, RH_RESULTS_DIR, RH_ROOT_DIR } from '../../server/src/providers/copilot/constants.js';

/** Callback when a new document is detected in the inbox */
export type NewDocumentCallback = (filePath: string, fileName: string) => void;

/**
 * RhFolderWatcher: monitors ~/.pixel-agents/rh/inbox/ for new documents
 * (HVs, curricula, etc.) and triggers the LIA-HV workflow.
 *
 * In Phase 4, this will invoke MCP tools for OCR and analysis.
 * For now, it detects files and logs them.
 */
export class RhFolderWatcher {
  private watcher: fs.FSWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private knownFiles = new Set<string>();
  private onNewDocument: NewDocumentCallback | null = null;

  private readonly inboxPath: string;

  constructor() {
    this.inboxPath = path.join(os.homedir(), RH_ROOT_DIR, RH_INBOX_DIR);
  }

  /** Register callback for new documents */
  setOnNewDocument(callback: NewDocumentCallback): void {
    this.onNewDocument = callback;
  }

  /** Get the inbox directory path */
  getInboxPath(): string {
    return this.inboxPath;
  }

  /** Get the results directory path */
  getResultsPath(): string {
    return path.join(os.homedir(), RH_ROOT_DIR, RH_RESULTS_DIR);
  }

  /** Initialize directory structure and start watching */
  initialize(): void {
    this.ensureDirectories();
    this.seedKnownFiles();
    this.startWatching();
    console.log(`[RH Watcher] Monitoring: ${this.inboxPath}`);
  }

  /** Create directory structure if it doesn't exist */
  private ensureDirectories(): void {
    for (const sub of [RH_INBOX_DIR, RH_RESULTS_DIR]) {
      const dir = path.join(os.homedir(), RH_ROOT_DIR, sub);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
        console.log(`[RH Watcher] Created directory: ${dir}`);
      }
    }
  }

  /** Seed the known files set with existing files */
  private seedKnownFiles(): void {
    try {
      if (fs.existsSync(this.inboxPath)) {
        const files = fs.readdirSync(this.inboxPath);
        for (const file of files) {
          this.knownFiles.add(file);
        }
        console.log(`[RH Watcher] Found ${files.length} existing file(s) in inbox`);
      }
    } catch {
      console.warn('[RH Watcher] Could not seed known files');
    }
  }

  /** Start file system watcher + polling backup (for Windows compatibility) */
  private startWatching(): void {
    // Polling backup (500ms)
    this.pollTimer = setInterval(() => {
      this.scanForNewFiles();
    }, 500);

    // fs.watch (unreliable on Windows, so polling is the primary mechanism)
    try {
      if (fs.existsSync(this.inboxPath)) {
        this.watcher = fs.watch(this.inboxPath, (_event, fileName) => {
          if (fileName && !this.knownFiles.has(fileName)) {
            this.knownFiles.add(fileName);
            const filePath = path.join(this.inboxPath, fileName);
            if (fs.existsSync(filePath)) {
              this.onDocumentDetected(filePath, fileName);
            }
          }
        });
      }
    } catch {
      console.warn('[RH Watcher] fs.watch not available, using polling only');
    }
  }

  /** Scan for new files (polling) */
  private scanForNewFiles(): void {
    try {
      if (!fs.existsSync(this.inboxPath)) return;
      const files = fs.readdirSync(this.inboxPath);
      for (const file of files) {
        if (!this.knownFiles.has(file)) {
          this.knownFiles.add(file);
          const filePath = path.join(this.inboxPath, file);
          this.onDocumentDetected(filePath, file);
        }
      }
    } catch {
      /* ignore scan errors */
    }
  }

  /** Handle a newly detected document */
  private onDocumentDetected(filePath: string, fileName: string): void {
    console.log(`[RH Watcher] New document detected: ${fileName}`);
    this.onNewDocument?.(filePath, fileName);
  }

  /** Clean up watcher */
  dispose(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
