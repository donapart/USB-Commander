import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { UsbDevice } from '../core/types';

export interface TrustedDevice {
    serial: string;
    vendor?: string;
    model?: string;
    label: string;
    addedAt: string;
    notes?: string;
}

export class DeviceTrustStore {
    private trustFilePath: string;
    private trustedDevices: TrustedDevice[] = [];

    constructor(storagePath: string) {
        this.trustFilePath = path.join(storagePath, 'trusted-devices.json');
        this.load();
    }

    private load(): void {
        try {
            if (fs.existsSync(this.trustFilePath)) {
                const content = fs.readFileSync(this.trustFilePath, 'utf-8');
                this.trustedDevices = JSON.parse(content);
            }
        } catch (error) {
            console.error('Failed to load trusted devices:', error);
            this.trustedDevices = [];
        }
    }

    private save(): void {
        try {
            const dir = path.dirname(this.trustFilePath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            fs.writeFileSync(this.trustFilePath, JSON.stringify(this.trustedDevices, null, 2));
        } catch (error) {
            console.error('Failed to save trusted devices:', error);
        }
    }

    public isTrusted(device: UsbDevice): boolean {
        if (!device.serial) return false;
        return this.trustedDevices.some(t => t.serial === device.serial);
    }

    public async addTrustedDevice(device: UsbDevice): Promise<void> {
        if (!device.serial) {
            throw new Error('Gerät hat keine Seriennummer und kann nicht als vertrauenswürdig markiert werden.');
        }

        if (this.isTrusted(device)) {
            throw new Error('Gerät ist bereits als vertrauenswürdig markiert.');
        }

        const notes = await vscode.window.showInputBox({
            prompt: 'Notiz (optional)',
            placeHolder: 'z.B. "Büro-Stick", "Backup-Stick 1"'
        });

        this.trustedDevices.push({
            serial: device.serial,
            vendor: device.vendor,
            model: device.model,
            label: device.label,
            addedAt: new Date().toISOString(),
            notes
        });

        this.save();
    }

    public removeTrustedDevice(serial: string): void {
        this.trustedDevices = this.trustedDevices.filter(t => t.serial !== serial);
        this.save();
    }

    public getTrustedDevices(): TrustedDevice[] {
        return [...this.trustedDevices];
    }

    public getTrustWarning(device: UsbDevice): string | undefined {
        if (!device.serial) {
            return '⚠️ Gerät hat keine Seriennummer - kann nicht verifiziert werden';
        }
        if (!this.isTrusted(device)) {
            return '⚠️ UNBEKANNTES GERÄT - Nicht in der Liste vertrauenswürdiger Geräte';
        }
        return undefined;
    }
}
