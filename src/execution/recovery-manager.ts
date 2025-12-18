import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface RecoveryCheckpoint {
  id: string;
  timestamp: Date;
  operation: string;
  state: RecoveryState;
  canRollback: boolean;
}

export interface RecoveryState {
  device?: string;
  sourceFile?: string;
  backupPath?: string;
  progress?: number;
  metadata?: Record<string, any>;
}

export class RecoveryManager {
  private checkpoints: Map<string, RecoveryCheckpoint> = new Map();
  private recoveryDir: string;
  private readonly MAX_CHECKPOINTS = 10;

  constructor(private context: vscode.ExtensionContext) {
    this.recoveryDir = path.join(context.globalStorageUri.fsPath, 'recovery');
    this.ensureRecoveryDir();
    this.loadCheckpoints();
  }

  private ensureRecoveryDir(): void {
    if (!fs.existsSync(this.recoveryDir)) {
      fs.mkdirSync(this.recoveryDir, { recursive: true });
    }
  }

  private loadCheckpoints(): void {
    const checkpointFile = path.join(this.recoveryDir, 'checkpoints.json');
    if (fs.existsSync(checkpointFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(checkpointFile, 'utf-8'));
        this.checkpoints = new Map(Object.entries(data).map(([k, v]: [string, any]) => [
          k,
          { ...v, timestamp: new Date(v.timestamp) }
        ]));
      } catch (error) {
        console.error('Failed to load recovery checkpoints:', error);
      }
    }
  }

  private saveCheckpoints(): void {
    const checkpointFile = path.join(this.recoveryDir, 'checkpoints.json');
    const data = Object.fromEntries(this.checkpoints);
    fs.writeFileSync(checkpointFile, JSON.stringify(data, null, 2));
  }

  /**
   * Create a recovery checkpoint before a potentially dangerous operation
   */
  async createCheckpoint(operation: string, state: RecoveryState): Promise<string> {
    const id = `chk_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    const checkpoint: RecoveryCheckpoint = {
      id,
      timestamp: new Date(),
      operation,
      state,
      canRollback: !!state.backupPath
    };

    this.checkpoints.set(id, checkpoint);
    this.pruneOldCheckpoints();
    this.saveCheckpoints();

    return id;
  }

  /**
   * Update an existing checkpoint with progress
   */
  async updateCheckpoint(id: string, updates: Partial<RecoveryState>): Promise<void> {
    const checkpoint = this.checkpoints.get(id);
    if (checkpoint) {
      checkpoint.state = { ...checkpoint.state, ...updates };
      this.saveCheckpoints();
    }
  }

  /**
   * Mark checkpoint as completed (successful operation)
   */
  async completeCheckpoint(id: string): Promise<void> {
    this.checkpoints.delete(id);
    this.saveCheckpoints();
  }

  /**
   * Rollback to a checkpoint (restore from backup)
   */
  async rollback(id: string): Promise<boolean> {
    const checkpoint = this.checkpoints.get(id);
    if (!checkpoint || !checkpoint.canRollback || !checkpoint.state.backupPath) {
      return false;
    }

    try {
      const { device, backupPath } = checkpoint.state;
      
      // Show confirmation
      const confirm = await vscode.window.showWarningMessage(
        `Rollback operation "${checkpoint.operation}"?\n\nThis will restore ${device} from backup.`,
        { modal: true },
        'Rollback'
      );

      if (confirm !== 'Rollback') {
        return false;
      }

      // Perform rollback using dd or similar
      const terminal = vscode.window.createTerminal('USB Commander - Recovery');
      terminal.show();

      if (device && backupPath && fs.existsSync(backupPath)) {
        if (process.platform === 'win32') {
          terminal.sendText(`# Rollback not yet implemented for Windows`);
          vscode.window.showErrorMessage('Rollback not yet implemented for Windows. Please restore manually from: ' + backupPath);
          return false;
        } else {
          terminal.sendText(`sudo dd if="${backupPath}" of="${device}" bs=4M status=progress`);
        }
      }

      this.checkpoints.delete(id);
      this.saveCheckpoints();

      return true;
    } catch (error) {
      vscode.window.showErrorMessage(`Rollback failed: ${error}`);
      return false;
    }
  }

  /**
   * Show recovery UI for pending checkpoints
   */
  async showRecoveryUI(): Promise<void> {
    const items = Array.from(this.checkpoints.values()).map(cp => ({
      label: cp.operation,
      description: cp.timestamp.toLocaleString(),
      detail: cp.canRollback ? `Can rollback (backup: ${cp.state.backupPath})` : 'No rollback available',
      checkpoint: cp
    }));

    if (items.length === 0) {
      vscode.window.showInformationMessage('No recovery checkpoints found.');
      return;
    }

    const selected = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select checkpoint to recover'
    });

    if (selected && selected.checkpoint.canRollback) {
      const action = await vscode.window.showQuickPick(
        ['Rollback', 'Delete Checkpoint'],
        { placeHolder: 'Choose action' }
      );

      if (action === 'Rollback') {
        await this.rollback(selected.checkpoint.id);
      } else if (action === 'Delete Checkpoint') {
        this.checkpoints.delete(selected.checkpoint.id);
        this.saveCheckpoints();
      }
    }
  }

  /**
   * Auto-recovery on extension activation (check for crashed operations)
   */
  async autoRecover(): Promise<void> {
    const pendingCheckpoints = Array.from(this.checkpoints.values())
      .filter(cp => {
        const age = Date.now() - cp.timestamp.getTime();
        return age > 5 * 60 * 1000; // Older than 5 minutes
      });

    if (pendingCheckpoints.length > 0) {
      const message = `Found ${pendingCheckpoints.length} incomplete operation(s). Would you like to review them?`;
      const action = await vscode.window.showWarningMessage(message, 'Review', 'Dismiss');
      
      if (action === 'Review') {
        await this.showRecoveryUI();
      }
    }
  }

  private pruneOldCheckpoints(): void {
    if (this.checkpoints.size > this.MAX_CHECKPOINTS) {
      const sorted = Array.from(this.checkpoints.entries())
        .sort(([, a], [, b]) => a.timestamp.getTime() - b.timestamp.getTime());
      
      const toRemove = sorted.slice(0, sorted.length - this.MAX_CHECKPOINTS);
      toRemove.forEach(([id]) => this.checkpoints.delete(id));
    }
  }

  /**
   * Clean up old backup files
   */
  async cleanupOldBackups(maxAgeDays: number = 7): Promise<void> {
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    
    for (const [id, checkpoint] of this.checkpoints) {
      if (checkpoint.timestamp.getTime() < cutoff) {
        // Remove backup file if exists
        if (checkpoint.state.backupPath && fs.existsSync(checkpoint.state.backupPath)) {
          try {
            fs.unlinkSync(checkpoint.state.backupPath);
          } catch (error) {
            console.error(`Failed to delete backup: ${checkpoint.state.backupPath}`, error);
          }
        }
        this.checkpoints.delete(id);
      }
    }
    
    this.saveCheckpoints();
  }
}
