import * as vscode from 'vscode';
import { UsbDevice, Platform } from '../core/types';
import { TerminalRunner } from '../execution/terminal-runner';

export class DeviceUnmounter {
    constructor(
        private platform: Platform,
        private runner: TerminalRunner
    ) {}

    public async unmountAll(device: UsbDevice): Promise<void> {
        const mountpoints = this.getMountpoints(device);
        
        if (mountpoints.length === 0) {
            return; // Nothing to unmount
        }

        const confirm = await vscode.window.showInformationMessage(
            `${mountpoints.length} Partition(en) sind gemountet und werden jetzt getrennt.`,
            'OK',
            'Abbrechen'
        );

        if (confirm !== 'OK') {
            throw new Error('Unmount abgebrochen');
        }

        switch (this.platform) {
            case 'windows':
                await this.unmountWindows(device);
                break;
            case 'linux':
                await this.unmountLinux(device);
                break;
            case 'macos':
                await this.unmountMac(device);
                break;
        }
    }

    private getMountpoints(device: UsbDevice): string[] {
        if (!device.partitions) return [];
        return device.partitions.flatMap(p => p.mountpoints);
    }

    private async unmountWindows(device: UsbDevice): Promise<void> {
        // Windows: We need to eject the drive letter(s)
        // This is tricky because we need the drive letters, not partitions
        // Let's try using mountvol or a simple PowerShell script
        const mountpoints = this.getMountpoints(device);
        
        for (const mp of mountpoints) {
            // mp is like "E:\" on Windows
            const driveLetter = mp.replace(':', '').replace('\\', '');
            await this.runner.run(`Unmount ${driveLetter}`, [
                `$drv = Get-WmiObject -Class Win32_Volume -Filter "DriveLetter='${driveLetter}:'"; if($drv) { $drv.DriveLetter = $null; $drv.Put() }`
            ], {});
        }
    }

    private async unmountLinux(device: UsbDevice): Promise<void> {
        const commands = [`sudo umount ${device.devicePath}* 2>/dev/null || true`];
        await this.runner.run(`Unmount ${device.label}`, commands, {});
    }

    private async unmountMac(device: UsbDevice): Promise<void> {
        const commands = [`diskutil unmountDisk ${device.devicePath}`];
        await this.runner.run(`Unmount ${device.label}`, commands, {});
    }

    public async checkBusyProcesses(device: UsbDevice): Promise<string[]> {
        if (this.platform !== 'windows') {
            // Linux/Mac: use lsof or fuser
            // This is complex and would need proper implementation
            return [];
        }

        // Windows: Use handle.exe if available or PowerShell
        // For MVP, we skip this
        return [];
    }
}
