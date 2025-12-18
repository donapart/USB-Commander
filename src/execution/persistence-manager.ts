import * as vscode from 'vscode';
import * as cp from 'child_process';
import { Platform } from '../core/types';

export class PersistenceManager {
    constructor(private platform: Platform) {}

    public async createPersistenceFile(filePath: string, sizeMB: number, onProgress?: (percent: number) => void): Promise<void> {
        const sizeBytes = sizeMB * 1024 * 1024;
        
        if (this.platform === 'windows') {
            // Use fsutil for instant file creation
            // fsutil file createnew <filename> <length>
            // This is instant, so progress is 0 -> 100
            if (onProgress) onProgress(10);
            const command = `fsutil file createnew "${filePath}" ${sizeBytes}`;
            await this.exec(command);
            if (onProgress) onProgress(100);
        } else {
            // Use dd
            // dd if=/dev/zero of=file bs=1M count=size status=progress
            const command = `dd if=/dev/zero of="${filePath}" bs=1M count=${sizeMB} status=progress`;
            await this.exec(command);
            if (onProgress) onProgress(100);
        }
    }

    private exec(command: string): Promise<void> {
        return new Promise((resolve, reject) => {
            cp.exec(command, (err, stdout, stderr) => {
                if (err) {
                    reject(err);
                } else {
                    resolve();
                }
            });
        });
    }
}
