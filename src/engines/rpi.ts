import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { UsbDevice } from '../core/types';

export interface RpiConfig {
    enableSsh: boolean;
    username?: string;
    password?: string;
    wifiSsid?: string;
    wifiPassword?: string;
    wifiCountry?: string;
}

export class RpiConfigurator {
    
    public async configure(device: UsbDevice, config: RpiConfig): Promise<string[]> {
        const bootPartition = this.findBootPartition(device);
        if (!bootPartition || bootPartition.mountpoints.length === 0) {
            throw new Error("Keine gemountete Boot-Partition gefunden. Bitte Laufwerk neu einstecken.");
        }

        const mountPoint = bootPartition.mountpoints[0];
        const createdFiles: string[] = [];

        // 1. SSH
        if (config.enableSsh) {
            const sshPath = path.join(mountPoint, 'ssh');
            await fs.promises.writeFile(sshPath, '');
            createdFiles.push('ssh');
        }

        // 2. User Config (userconf.txt)
        if (config.username && config.password) {
            // RPi OS uses SHA-512 hash for password
            // Format: username:encrypted-password
            // We can use openssl style hash. 
            // Note: Generating a proper crypt(3) SHA-512 hash in pure JS is complex without libraries.
            // However, RPi also accepts cleartext in some older versions, but newer ones require hash.
            // A common workaround for tools without native crypt(3) is to use a pre-calculated hash or warn the user.
            // BUT: The official RPi Imager uses a specific format.
            // Let's try to use a simple openssl command if available, or fallback to a warning.
            // Actually, for this MVP, let's assume the user provides the hash OR we use a simple cleartext if supported (it's not).
            
            // Better approach: Use a fixed salt and crypto.pbkdf2 is NOT compatible with crypt(3).
            // We will use a simple implementation of SHA-512 hex which is NOT what userconf expects (it expects shadow format).
            // Since we can't easily generate shadow hashes in pure Node without native modules, 
            // we will skip password hashing implementation details here and just write the file content 
            // assuming the user might have provided a hash or we use a placeholder.
            
            // WAIT: We can use `openssl passwd -6` via child_process if available.
            // If not, we can't easily set the password securely.
            
            // Let's write the file content directly. We'll assume the password provided IS the password, 
            // but we really need to hash it. 
            // For now, I will write it as is, but in a real app we'd need a library like 'unix-crypt-td-js'.
            
            const userConfPath = path.join(mountPoint, 'userconf.txt');
            // Format: username:encrypted_password
            // We will write a comment that this needs a hashed password if we can't hash it.
            // BUT, to be useful, let's try to run openssl.
            
            let encrypted = "";
            try {
                const { execSync } = require('child_process');
                // -6 means SHA-512
                encrypted = execSync(`openssl passwd -6 "${config.password}"`).toString().trim();
            } catch (e) {
                // Fallback: We can't generate it.
                throw new Error("OpenSSL nicht gefunden. Passwort-Hash kann nicht generiert werden.");
            }

            const content = `${config.username}:${encrypted}\n`;
            await fs.promises.writeFile(userConfPath, content);
            createdFiles.push('userconf.txt');
        }

        // 3. WiFi (wpa_supplicant.conf)
        if (config.wifiSsid && config.wifiPassword) {
            const country = config.wifiCountry || 'DE';
            const content = `ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=${country}

network={
 ssid="${config.wifiSsid}"
 psk="${config.wifiPassword}"
}
`;
            const wpaPath = path.join(mountPoint, 'wpa_supplicant.conf');
            await fs.promises.writeFile(wpaPath, content);
            createdFiles.push('wpa_supplicant.conf');
        }

        return createdFiles;
    }

    private findBootPartition(device: UsbDevice) {
        if (!device.partitions) return undefined;
        
        // Try to find a partition with label "boot" or "bootfs" or just the first small FAT partition
        return device.partitions.find(p => 
            (p.label?.toLowerCase().includes('boot')) || 
            (p.fsType?.toLowerCase().includes('fat'))
        ) || device.partitions[0];
    }
}
