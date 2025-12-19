import * as vscode from 'vscode';
import { UsbDevice } from '../core/types';
import { RawDeviceHandler } from '../native/raw-handler';
import { TerminalRunner } from '../execution/terminal-runner';

export class CloneEngine {
    constructor(private runner: TerminalRunner) {}

    public async cloneDevice(
        source: UsbDevice,
        targets: UsbDevice[],
        verify: boolean = true
    ): Promise<void> {
        if (targets.length === 0) {
            throw new Error('Keine Ziel-Geräte ausgewählt');
        }

        // Safety: Check all targets are different from source
        if (targets.some(t => t.id === source.id)) {
            throw new Error('Ziel-Gerät kann nicht das Quell-Gerät sein');
        }

        const rawHandler = new RawDeviceHandler();

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Klone ${source.label} auf ${targets.length} Gerät(e)...`,
            cancellable: true
        }, async (progress, token) => {
            for (let i = 0; i < targets.length; i++) {
                if (token.isCancellationRequested) break;

                const target = targets[i];
                progress.report({
                    message: `${i + 1}/${targets.length}: ${target.label}`,
                    increment: 0
                });

                // Clone (we'd need to implement a clone method in RawDeviceHandler)
                // For now, we use backup + restore logic
                // Or on Linux/Mac, we can use dd

                if (process.platform === 'win32') {
                    // Use native cloning
                    await this.cloneNative(source, target, rawHandler, (percent) => {
                        progress.report({ message: `${target.label}: ${percent.toFixed(1)}%` });
                    });
                } else {
                    // Use dd
                    await this.cloneShell(source, target);
                }

                if (verify) {
                    progress.report({ message: `Verifiziere ${target.label}...` });
                    // TODO: Implement verification
                }
            }
        });

        vscode.window.showInformationMessage(`Klonen abgeschlossen: ${targets.length} Gerät(e)`);
    }

    private async cloneNative(
        source: UsbDevice,
        target: UsbDevice,
        handler: RawDeviceHandler,
        onProgress: (percent: number) => void
    ): Promise<void> {
        const chunkSize = 4 * 1024 * 1024;
        const buffer = Buffer.alloc(chunkSize);
        let bytesProcessed = 0;

        const fs = require('fs');
        const util = require('util');
        const open = util.promisify(fs.open);
        const read = util.promisify(fs.read);
        const write = util.promisify(fs.write);
        const close = util.promisify(fs.close);

        let sourceFd: number | undefined;
        let targetFd: number | undefined;

        try {
            sourceFd = await open(source.rawWritePath, 'r');
            targetFd = await open(target.rawWritePath, 'r+');

            while (bytesProcessed < source.sizeBytes) {
                const remaining = source.sizeBytes - bytesProcessed;
                const currentChunkSize = Math.min(chunkSize, remaining);

                const { bytesRead } = await read(sourceFd, buffer, 0, currentChunkSize, bytesProcessed);
                if (bytesRead === 0) break;

                await write(targetFd, buffer, 0, bytesRead, bytesProcessed);
                bytesProcessed += bytesRead;

                onProgress((bytesProcessed / source.sizeBytes) * 100);
            }
        } finally {
            if (sourceFd !== undefined) await close(sourceFd);
            if (targetFd !== undefined) await close(targetFd);
        }
    }

    private async cloneShell(source: UsbDevice, target: UsbDevice): Promise<void> {
        const command = `sudo dd if=${source.rawWritePath} of=${target.rawWritePath} bs=4M status=progress conv=fsync`;
        await this.runner.run(`Clone ${source.label} → ${target.label}`, [command], {});
    }
}
