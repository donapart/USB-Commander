/**
 * USB Commander – Execution Plan Builder
 * 
 * Erstellt detaillierte Ausführungspläne für Operationen.
 */

import type { 
  ExecutionPlan,
  ExecutionStep, 
  OperationType, 
  UsbDevice, 
  Platform 
} from "../core/types";
import { formatBytes } from "../core/types";

/**
 * Plan Builder
 * 
 * Generiert transparente Execution Plans für User-Review.
 */
export class PlanBuilder {
  constructor(private platform: Platform) {}

  /**
   * Erstellt Flash-Plan
   */
  flash(device: UsbDevice, imagePath: string, verify = false): ExecutionPlan {
    const steps: ExecutionStep[] = [];
    let order = 1;

    // 1. Unmount
    if (this.hasActiveMounts(device)) {
      steps.push({
        order: order++,
        action: "unmount",
        description: "Alle Partitionen aushängen",
        target: device.devicePath,
        destructive: false,
        command: this.getUnmountCommand(device),
      });
    }

    // 2. Write
    steps.push({
      order: order++,
      action: "write",
      description: `Image schreiben (${imagePath})`,
      target: device.rawWritePath,
      destructive: true,
      estimatedDuration: this.estimateWriteTime(device.sizeBytes),
      command: this.getWriteCommand(imagePath, device.rawWritePath),
    });

    // 3. Sync
    steps.push({
      order: order++,
      action: "sync",
      description: "Daten auf Gerät synchronisieren",
      target: device.devicePath,
      destructive: false,
      command: "sync",
    });

    // 4. Verify (optional)
    if (verify) {
      steps.push({
        order: order++,
        action: "verify",
        description: "Geschriebene Daten verifizieren",
        target: device.rawWritePath,
        destructive: false,
        estimatedDuration: this.estimateWriteTime(device.sizeBytes),
        command: this.getVerifyCommand(imagePath, device.rawWritePath),
      });
    }

    return {
      operation: "flash",
      device,
      imagePath,
      steps,
      warnings: this.collectWarnings(device),
      totalEstimatedTime: this.sumEstimatedTime(steps),
      requiresElevation: this.platform !== "windows",
    };
  }

  /**
   * Erstellt Backup-Plan
   */
  backup(device: UsbDevice, outputPath: string): ExecutionPlan {
    const steps: ExecutionStep[] = [
      {
        order: 1,
        action: "read",
        description: `Gerät lesen (${formatBytes(device.sizeBytes)})`,
        target: device.rawWritePath,
        destructive: false,
        estimatedDuration: this.estimateWriteTime(device.sizeBytes),
        command: this.getBackupCommand(device.rawWritePath, outputPath),
      },
    ];

    return {
      operation: "backup",
      device,
      steps,
      warnings: [],
      totalEstimatedTime: this.sumEstimatedTime(steps),
      requiresElevation: this.platform !== "windows",
    };
  }

  /**
   * Erstellt Wipe-Plan
   */
  wipe(device: UsbDevice): ExecutionPlan {
    const steps: ExecutionStep[] = [];
    let order = 1;

    if (this.hasActiveMounts(device)) {
      steps.push({
        order: order++,
        action: "unmount",
        description: "Alle Partitionen aushängen",
        target: device.devicePath,
        destructive: false,
        command: this.getUnmountCommand(device),
      });
    }

    steps.push({
      order: order++,
      action: "wipe",
      description: "Partitionstabelle und erste Sektoren löschen",
      target: device.rawWritePath,
      destructive: true,
      command: this.getWipeCommand(device.rawWritePath),
    });

    return {
      operation: "wipe",
      device,
      steps,
      warnings: this.collectWarnings(device),
      totalEstimatedTime: "< 1 Minute",
      requiresElevation: this.platform !== "windows",
    };
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private hasActiveMounts(device: UsbDevice): boolean {
    return device.partitions?.some(p => p.mountpoints.length > 0) ?? false;
  }

  private collectWarnings(device: UsbDevice): string[] {
    const warnings: string[] = [];
    
    if (device.danger === "warning") {
      warnings.push(...device.dangerReasons);
    }
    
    if (this.hasActiveMounts(device)) {
      warnings.push("Gerät hat aktive Mountpoints – wird vor Schreibvorgang ausgehängt");
    }

    return warnings;
  }

  private getUnmountCommand(device: UsbDevice): string {
    switch (this.platform) {
      case "linux": return `sudo umount ${device.devicePath}* 2>/dev/null || true`;
      case "macos": return `diskutil unmountDisk ${device.devicePath}`;
      case "windows": return `# Windows: Partitionen werden automatisch getrennt`;
    }
  }

  private getWriteCommand(source: string, target: string): string {
    switch (this.platform) {
      case "linux": return `sudo dd if="${source}" of="${target}" bs=4M status=progress conv=fsync`;
      case "macos": return `sudo dd if="${source}" of="${target}" bs=4m`;
      case "windows": return `# Write via external tool (rufus/balenaEtcher)`;
    }
  }

  private getVerifyCommand(source: string, target: string): string {
    switch (this.platform) {
      case "linux": return `sudo cmp -n $(stat -c %s "${source}") "${source}" "${target}"`;
      case "macos": return `sudo cmp -n $(stat -f %z "${source}") "${source}" "${target}"`;
      case "windows": return `# Verify not available in terminal mode`;
    }
  }

  private getBackupCommand(source: string, target: string): string {
    switch (this.platform) {
      case "linux":
      case "macos":
        return `sudo dd if="${source}" of="${target}" bs=4M status=progress`;
      case "windows":
        return `# Backup via external tool`;
    }
  }

  private getWipeCommand(target: string): string {
    switch (this.platform) {
      case "linux":
      case "macos":
        return `sudo dd if=/dev/zero of="${target}" bs=1M count=100 conv=fsync`;
      case "windows":
        return `# Wipe via diskpart`;
    }
  }

  private estimateWriteTime(bytes: number): string {
    // Assume ~50 MB/s for USB 3.0
    const seconds = Math.ceil(bytes / (50 * 1024 * 1024));
    if (seconds < 60) return `~${seconds} Sekunden`;
    const minutes = Math.ceil(seconds / 60);
    return `~${minutes} Minuten`;
  }

  private sumEstimatedTime(steps: ExecutionStep[]): string {
    const totalSeconds = steps.reduce((sum, step) => {
      if (!step.estimatedDuration) return sum;
      const match = step.estimatedDuration.match(/(\d+)/);
      if (!match) return sum;
      const num = parseInt(match[1]);
      if (step.estimatedDuration.includes("Minute")) return sum + num * 60;
      return sum + num;
    }, 0);

    if (totalSeconds < 60) return `~${totalSeconds} Sekunden`;
    return `~${Math.ceil(totalSeconds / 60)} Minuten`;
  }
}
