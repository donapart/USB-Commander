import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { UsbDevice } from '../core/types';
import { TerminalRunner } from '../execution/terminal-runner';

export class WindowsToGoEngine {
    constructor(private runner: TerminalRunner) {}

    public async createWindowsToGo(device: UsbDevice, isoPath: string): Promise<void> {
        if (process.platform !== 'win32') {
            throw new Error("Windows To Go creation is only supported on Windows.");
        }

        // We need a PowerShell script to handle the complex logic of mounting ISO and finding WIM
        const scriptPath = path.join(os.tmpdir(), `w2g_${Date.now()}.ps1`);
        
        // PowerShell Script Content
        // 1. Mount ISO
        // 2. Find install.wim / install.esd
        // 3. Diskpart (Clean, NTFS)
        // 4. DISM Apply-Image
        // 5. BCDBOOT
        const psScript = 'param(\n' +
            '    [string]$IsoPath,\n' +
            '    [int]$DiskIndex\n' +
            ')\n' +
            '\n' +
            '$ErrorActionPreference = "Stop"\n' +
            '\n' +
            'Write-Host "Mounting ISO..."\n' +
            '$mountResult = Mount-DiskImage -ImagePath $IsoPath -PassThru\n' +
            '$driveLetter = ($mountResult | Get-Volume).DriveLetter\n' +
            '\n' +
            'if (-not $driveLetter) {\n' +
            '    throw "Could not mount ISO."\n' +
            '}\n' +
            '\n' +
            '$sourceDrive = "$($driveLetter):"\n' +
            'Write-Host "ISO mounted at $sourceDrive"\n' +
            '\n' +
            '# Find WIM\n' +
            '$wimPath = "$sourceDrive\\\\sources\\\\install.wim"\n' +
            'if (-not (Test-Path $wimPath)) {\n' +
            '    $wimPath = "$sourceDrive\\\\sources\\\\install.esd"\n' +
            '    if (-not (Test-Path $wimPath)) {\n' +
            '        Dismount-DiskImage -ImagePath $IsoPath\n' +
            '        throw "No install.wim or install.esd found in sources folder."\n' +
            '    }\n' +
            '}\n' +
            '\n' +
            'Write-Host "Found Image: $wimPath"\n' +
            '\n' +
            '# Diskpart Script\n' +
            '$dpScript = @"\n' +
            'select disk $DiskIndex\n' +
            'clean\n' +
            'create partition primary\n' +
            'format fs=ntfs quick label="WindowsToGo"\n' +
            'active\n' +
            'assign\n' +
            'exit\n' +
            '"@\n' +
            '$dpFile = "$env:TEMP\\\\dp_w2g.txt"\n' +
            '$dpScript | Out-File -Encoding ASCII $dpFile\n' +
            '\n' +
            'Write-Host "Formatting Drive..."\n' +
            'diskpart /s $dpFile\n' +
            'Remove-Item $dpFile\n' +
            '\n' +
            '# Get new drive letter of USB\n' +
            'Start-Sleep -Seconds 5\n' +
            '$usbVol = Get-Partition -DiskNumber $DiskIndex | Get-Volume\n' +
            '$usbDrive = "$($usbVol.DriveLetter):"\n' +
            '\n' +
            'if (-not $usbVol.DriveLetter) {\n' +
            '    Dismount-DiskImage -ImagePath $IsoPath\n' +
            '    throw "Could not determine USB drive letter after formatting."\n' +
            '}\n' +
            '\n' +
            'Write-Host "Applying Image to $usbDrive (This takes a while)..."\n' +
            '$proc = Start-Process -FilePath "dism.exe" -ArgumentList "/Apply-Image /ImageFile:\\"$wimPath\\" /Index:1 /ApplyDir:$usbDrive" -Wait -PassThru -NoNewWindow\n' +
            '\n' +
            'if ($proc.ExitCode -ne 0) {\n' +
            '    Dismount-DiskImage -ImagePath $IsoPath\n' +
            '    throw "DISM failed with exit code $($proc.ExitCode)"\n' +
            '}\n' +
            '\n' +
            'Write-Host "Making Bootable..."\n' +
            'bcdboot $usbDrive\\\\Windows /s $usbDrive /f ALL\n' +
            '\n' +
            'Write-Host "Cleanup..."\n' +
            'Dismount-DiskImage -ImagePath $IsoPath\n' +
            '\n' +
            'Write-Host "Done!"\n';

        await fs.promises.writeFile(scriptPath, psScript);

        try {
            // Run the script
            // Note: Device ID in our model is usually the PhysicalDrive number (e.g. "1" for \\.\PhysicalDrive1)
            // We need to extract the number.
            const diskIndex = this.extractDiskIndex(device.id);
            
            const command = 'powershell -ExecutionPolicy Bypass -File "' + scriptPath + '" -IsoPath "' + isoPath + '" -DiskIndex ' + diskIndex;
            
            await this.runner.run('Windows To Go: ' + device.label, [command], {
                deviceId: device.id
            });

        } finally {
            // Cleanup script is tricky because the runner is async and might still be running
            // Ideally we delete it after the runner finishes.
            // For now, we leave it in temp or rely on OS cleanup.
        }
    }

    private extractDiskIndex(deviceId: string): number {
        // deviceId format varies.
        // Windows: \\.\PhysicalDrive1 -> 1
        const match = deviceId.match(/PhysicalDrive(\d+)/i);
        if (match) {
            return parseInt(match[1]);
        }
        // Fallback: if id is just a number
        const num = parseInt(deviceId);
        if (!isNaN(num)) return num;
        
        throw new Error('Could not extract disk index from device ID: ' + deviceId);
    }
}
