import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { exec } from 'child_process';
import { Platform, UsbDevice } from '../core/types';
import { TerminalRunner } from '../execution/terminal-runner';

const execAsync = require('util').promisify(exec);

export class DiskManager {
    constructor(private platform: Platform, private runner: TerminalRunner) {}

    /**
     * Reclaims space on a USB device by wiping the partition table
     * and creating a single clean exFAT partition.
     */
    public async reclaimSpace(device: UsbDevice): Promise<void> {
        switch (this.platform) {
            case 'windows':
                await this.reclaimWindows(device);
                break;
            case 'linux':
                await this.reclaimLinux(device);
                break;
            case 'macos':
                await this.reclaimMac(device);
                break;
        }
    }

    private async reclaimWindows(device: UsbDevice): Promise<void> {
        // On Windows, we use diskpart with a temporary script
        const scriptContent = `
select disk ${device.id}
clean
create partition primary
select partition 1
format fs=exfat quick label="USB_STICK"
active
assign
exit
`;
        const scriptPath = path.join(os.tmpdir(), `diskpart_${Date.now()}.txt`);
        await fs.promises.writeFile(scriptPath, scriptContent);

        try {
            // We need to run this via the terminal runner to show progress/output
            // But diskpart requires admin. The user must run VS Code as Admin or the terminal must be elevated.
            // We'll try to run it.
            await this.runner.run(`Factory Reset ${device.label}`, [`diskpart /s "${scriptPath}"`], {
                deviceId: device.id
            });
        } finally {
            // Cleanup
            try { await fs.promises.unlink(scriptPath); } catch {}
        }
    }

    private async reclaimLinux(device: UsbDevice): Promise<void> {
        // 1. Wipe signatures
        // 2. Create MBR label
        // 3. Create primary partition
        // 4. Format exFAT
        const commands = [
            `sudo wipefs --all --force ${device.devicePath}`,
            `sudo parted ${device.devicePath} --script mklabel msdos`,
            `sudo parted ${device.devicePath} --script mkpart primary 0% 100%`,
            `sudo mkfs.exfat ${device.devicePath}1 -n "USB_STICK"`
        ];

        await this.runner.run(`Factory Reset ${device.label}`, commands, {
            deviceId: device.id
        });
    }

    private async reclaimMac(device: UsbDevice): Promise<void> {
        // diskutil is very friendly
        const commands = [
            `diskutil eraseDisk ExFAT "USB_STICK" MBR ${device.devicePath}`
        ];

        await this.runner.run(`Factory Reset ${device.label}`, commands, {
            deviceId: device.id
        });
    }
}
