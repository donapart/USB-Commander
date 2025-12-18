import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

export interface BackupInfo {
  id: string;
  devicePath: string;
  deviceName: string;
  timestamp: Date;
  filePath: string;
  sizeBytes: number;
  compressed: boolean;
  verified: boolean;
}

export class BackupManager {
  private backups: Map<string, BackupInfo> = new Map();
  private backupDir: string;

  constructor(private context: vscode.ExtensionContext) {
    this.backupDir = path.join(context.globalStorageUri.fsPath, 'backups');
    this.ensureBackupDir();
    this.loadBackupIndex();
  }

  private ensureBackupDir(): void {
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  private loadBackupIndex(): void {
    const indexFile = path.join(this.backupDir, 'index.json');
    if (fs.existsSync(indexFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(indexFile, 'utf-8'));
        this.backups = new Map(Object.entries(data).map(([k, v]: [string, any]) => [
          k,
          { ...v, timestamp: new Date(v.timestamp) }
        ]));
      } catch (error) {
        console.error('Failed to load backup index:', error);
      }
    }
  }

  private saveBackupIndex(): void {
    const indexFile = path.join(this.backupDir, 'index.json');
    const data = Object.fromEntries(this.backups);
    fs.writeFileSync(indexFile, JSON.stringify(data, null, 2));
  }

  /**
   * Create a backup of a device before destructive operations
   */
  async createBackup(
    devicePath: string,
    deviceName: string,
    compress: boolean = false
  ): Promise<BackupInfo | null> {
    const id = `backup_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const fileName = `${deviceName.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}${compress ? '.img.gz' : '.img'}`;
    const backupPath = path.join(this.backupDir, fileName);

    try {
      // Show progress
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Backing up ${deviceName}...`,
        cancellable: true
      }, async (progress, token) => {
        
        if (process.platform === 'win32') {
          // Windows: Use Win32DiskImager or similar (not implemented yet)
          vscode.window.showWarningMessage(
            'Automatic backup not yet implemented for Windows. Please backup manually using Win32DiskImager.'
          );
          return null;
        } else {
          // Linux/macOS: Use dd with compression if requested
          return new Promise<BackupInfo | null>((resolve, reject) => {
            const ddCmd = compress
              ? `sudo dd if=${devicePath} bs=4M status=progress | gzip -c > "${backupPath}"`
              : `sudo dd if=${devicePath} of="${backupPath}" bs=4M status=progress`;

            const proc = spawn('bash', ['-c', ddCmd]);
            
            let stderr = '';
            
            proc.stderr.on('data', (data) => {
              stderr += data.toString();
              // Parse dd progress output
              const match = stderr.match(/(\d+)\s+bytes/);
              if (match) {
                const bytes = parseInt(match[1]);
                progress.report({ 
                  message: `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB copied`
                });
              }
            });

            proc.on('close', (code) => {
              if (code === 0) {
                const stats = fs.statSync(backupPath);
                const info: BackupInfo = {
                  id,
                  devicePath,
                  deviceName,
                  timestamp: new Date(),
                  filePath: backupPath,
                  sizeBytes: stats.size,
                  compressed: compress,
                  verified: false
                };
                
                this.backups.set(id, info);
                this.saveBackupIndex();
                
                vscode.window.showInformationMessage(
                  `Backup created: ${(stats.size / 1024 / 1024 / 1024).toFixed(2)} GB`
                );
                resolve(info);
              } else {
                vscode.window.showErrorMessage(`Backup failed: ${stderr}`);
                reject(new Error(stderr));
              }
            });

            token.onCancellationRequested(() => {
              proc.kill();
              // Clean up partial backup
              if (fs.existsSync(backupPath)) {
                fs.unlinkSync(backupPath);
              }
              reject(new Error('Backup cancelled'));
            });
          });
        }
      });

      // Return the backup info from the map
      return this.backups.get(id) || null;
    } catch (error) {
      vscode.window.showErrorMessage(`Backup failed: ${error}`);
      return null;
    }
  }

  /**
   * Restore a device from backup
   */
  async restoreBackup(backupId: string, targetDevice: string): Promise<boolean> {
    const backup = this.backups.get(backupId);
    if (!backup || !fs.existsSync(backup.filePath)) {
      vscode.window.showErrorMessage('Backup not found');
      return false;
    }

    const confirm = await vscode.window.showWarningMessage(
      `Restore backup to ${targetDevice}?\n\nThis will ERASE all data on the target device!`,
      { modal: true },
      'Restore'
    );

    if (confirm !== 'Restore') {
      return false;
    }

    try {
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Restoring ${backup.deviceName}...`,
        cancellable: true
      }, async (progress, token) => {
        
        if (process.platform === 'win32') {
          vscode.window.showWarningMessage(
            'Automatic restore not yet implemented for Windows. Please restore manually.'
          );
          return false;
        } else {
          return new Promise<boolean>((resolve, reject) => {
            const ddCmd = backup.compressed
              ? `gunzip -c "${backup.filePath}" | sudo dd of=${targetDevice} bs=4M status=progress`
              : `sudo dd if="${backup.filePath}" of=${targetDevice} bs=4M status=progress`;

            const proc = spawn('bash', ['-c', ddCmd]);
            
            let stderr = '';
            
            proc.stderr.on('data', (data) => {
              stderr += data.toString();
              const match = stderr.match(/(\d+)\s+bytes/);
              if (match) {
                const bytes = parseInt(match[1]);
                progress.report({ 
                  message: `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB restored`
                });
              }
            });

            proc.on('close', (code) => {
              if (code === 0) {
                vscode.window.showInformationMessage('Restore completed successfully');
                resolve(true);
              } else {
                vscode.window.showErrorMessage(`Restore failed: ${stderr}`);
                reject(new Error(stderr));
              }
            });

            token.onCancellationRequested(() => {
              proc.kill();
              reject(new Error('Restore cancelled'));
            });
          });
        }
      });

      return true;
    } catch (error) {
      vscode.window.showErrorMessage(`Restore failed: ${error}`);
      return false;
    }
  }

  /**
   * List all available backups
   */
  getBackups(): BackupInfo[] {
    return Array.from(this.backups.values())
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }

  /**
   * Delete a backup
   */
  async deleteBackup(backupId: string): Promise<boolean> {
    const backup = this.backups.get(backupId);
    if (!backup) {
      return false;
    }

    try {
      if (fs.existsSync(backup.filePath)) {
        fs.unlinkSync(backup.filePath);
      }
      this.backups.delete(backupId);
      this.saveBackupIndex();
      return true;
    } catch (error) {
      vscode.window.showErrorMessage(`Failed to delete backup: ${error}`);
      return false;
    }
  }

  /**
   * Show backup management UI
   */
  async showBackupUI(): Promise<void> {
    const backups = this.getBackups();
    
    if (backups.length === 0) {
      vscode.window.showInformationMessage('No backups found.');
      return;
    }

    const items = backups.map(b => ({
      label: b.deviceName,
      description: b.timestamp.toLocaleString(),
      detail: `${(b.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB${b.compressed ? ' (compressed)' : ''}`,
      backup: b
    }));

    const selected = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select backup'
    });

    if (selected) {
      const action = await vscode.window.showQuickPick(
        ['Restore', 'Delete', 'Show Details'],
        { placeHolder: 'Choose action' }
      );

      if (action === 'Restore') {
        const device = await vscode.window.showInputBox({
          prompt: 'Enter target device path (e.g., /dev/sdb)',
          placeHolder: '/dev/sdX'
        });
        if (device) {
          await this.restoreBackup(selected.backup.id, device);
        }
      } else if (action === 'Delete') {
        const confirm = await vscode.window.showWarningMessage(
          `Delete backup "${selected.backup.deviceName}"?`,
          'Delete'
        );
        if (confirm === 'Delete') {
          await this.deleteBackup(selected.backup.id);
        }
      } else if (action === 'Show Details') {
        const info = `
Backup Details:
- Device: ${selected.backup.deviceName}
- Path: ${selected.backup.devicePath}
- Created: ${selected.backup.timestamp.toLocaleString()}
- Size: ${(selected.backup.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB
- Compressed: ${selected.backup.compressed ? 'Yes' : 'No'}
- File: ${selected.backup.filePath}
        `.trim();
        vscode.window.showInformationMessage(info);
      }
    }
  }

  /**
   * Clean up old backups to save space
   */
  async cleanupOldBackups(maxAgeDays: number = 30): Promise<void> {
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    let deletedCount = 0;

    for (const [id, backup] of this.backups) {
      if (backup.timestamp.getTime() < cutoff) {
        if (await this.deleteBackup(id)) {
          deletedCount++;
        }
      }
    }

    if (deletedCount > 0) {
      vscode.window.showInformationMessage(`Deleted ${deletedCount} old backup(s)`);
    }
  }
}
