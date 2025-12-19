import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import { UsbDevice } from '../core/types';
import { TerminalRunner } from '../execution/terminal-runner';
import { DownloaderEngine } from './downloader';

export class NetbootEngine {
    private static readonly NETBOOT_URL = "https://boot.netboot.xyz/ipxe/netboot.xyz.img";

    constructor(
        private runner: TerminalRunner,
        private downloader: DownloaderEngine
    ) {}

    public async createNetbootStick(device: UsbDevice, downloadDir: string): Promise<void> {
        const targetPath = path.join(downloadDir, "netboot.xyz.img");

        // 1. Download
        if (!fs.existsSync(targetPath)) {
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: "Downloading netboot.xyz...",
                cancellable: true
            }, async (progress, token) => {
                await this.downloader.download(NetbootEngine.NETBOOT_URL, {
                    directory: downloadDir,
                    filename: "netboot.xyz.img",
                    onProgress: (p) => {
                        progress.report({ message: `${p.percent.toFixed(1)}%` });
                    }
                });
            });
        }

        // 2. Flash
        // We can use dd (Linux/Mac) or RawDeviceHandler (Windows)
        // Since we are in the engine, let's generate commands for the runner
        // or use the existing flash logic.
        // For simplicity, we'll assume the caller (Command) handles the flashing using the standard Flash mechanism
        // OR we return the path to the image so the caller can pass it to the Flash Job.
        
        // Actually, let's return the path. The command handler is better suited to orchestrate the job.
        return;
    }

    public getImageUrl(): string {
        return NetbootEngine.NETBOOT_URL;
    }
}
