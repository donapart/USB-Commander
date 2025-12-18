/**
 * USB Commander – Safety Policy
 * 
 * Kombiniert deterministische Blockierung mit interaktiver Bestätigung.
 */

import type { 
  UsbDevice, 
  SafetyCheckResult, 
  SafetyConfig, 
  ConfirmationRequest,
  ExecutionPlan,
  OperationType,
  BusType
} from "../core/types";
import { DEFAULT_SAFETY_CONFIG, generateConfirmText } from "../core/types";

/**
 * Safety Policy Interface
 */
export interface SafetyPolicy {
  isBlocked(device: UsbDevice): boolean;
  check(device: UsbDevice): SafetyCheckResult;
  getConfirmText(device: UsbDevice): string;
  validateConfirm(device: UsbDevice, input: string): boolean;
  createConfirmationRequest(
    device: UsbDevice,
    operation: OperationType,
    plan: ExecutionPlan
  ): ConfirmationRequest;
}

/**
 * Default Safety Policy
 * 
 * MVP-Regeln:
 * BLOCKED: SystemDisk, Nicht-USB + !Removable, > 2TB
 * WARNING: Bus unbekannt, Removable unbekannt, aktive Mounts, Größe unplausibel
 */
export class DefaultSafetyPolicy implements SafetyPolicy {
  constructor(private config: SafetyConfig = DEFAULT_SAFETY_CONFIG) {}

  isBlocked(device: UsbDevice): boolean {
    return this.check(device).blocked;
  }

  check(device: UsbDevice): SafetyCheckResult {
    const reasons: string[] = [];
    let blocked = false;
    let hasWarnings = false;

    // Details sammeln
    const details = {
      isSystemDisk: device.isSystemDisk === true,
      isUsb: device.busType === "usb",
      hasOsPartitions: this.hasOsPartitions(device),
      sizeValid: device.sizeBytes <= this.config.maxSizeBytes,
      serialKnown: !!device.serial,
    };

    // BLOCKED CHECKS
    if (device.isSystemDisk === true) {
      reasons.push("🚫 System-/Boot-Disk – Schreibzugriff grundsätzlich verboten");
      blocked = true;
    }

    if (this.isBlockedBusType(device.busType) && device.isRemovable !== true) {
      reasons.push(`🚫 Interner Bus (${device.busType || "unbekannt"}) ohne Removable-Flag`);
      blocked = true;
    }

    if (device.sizeBytes > this.config.maxSizeBytes) {
      const sizeGB = Math.round(device.sizeBytes / 1024 / 1024 / 1024);
      reasons.push(`🚫 Größe (${sizeGB} GB) übersteigt Sicherheitslimit`);
      blocked = true;
    }

    // WARNING CHECKS
    if (!blocked) {
      if (device.busType === "unknown" || device.busType === undefined) {
        reasons.push("⚠️ Bus-Typ unbekannt – bitte manuell verifizieren");
        hasWarnings = true;
      }

      if (device.isRemovable === undefined) {
        reasons.push("⚠️ Removable-Status unbekannt");
        hasWarnings = true;
      }

      if (this.hasActiveMounts(device)) {
        const mounts = this.getActiveMountpoints(device);
        reasons.push(`⚠️ Aktive Mountpoints (${mounts.slice(0, 3).join(", ")}${mounts.length > 3 ? "..." : ""})`);
        hasWarnings = true;
      }

      if (device.sizeBytes < this.config.warnBelowSizeBytes) {
        reasons.push("⚠️ Ungewöhnlich kleine Größe");
        hasWarnings = true;
      } else if (device.sizeBytes > this.config.warnAboveSizeBytes) {
        reasons.push("⚠️ Große Größe – bitte sicherstellen, dass dies der richtige Stick ist");
        hasWarnings = true;
      }
    }

    return { blocked, reasons, hasWarnings, details };
  }

  getConfirmText(device: UsbDevice): string {
    return generateConfirmText(device);
  }

  validateConfirm(device: UsbDevice, input: string): boolean {
    return input === this.getConfirmText(device);
  }

  createConfirmationRequest(
    device: UsbDevice,
    operation: OperationType,
    plan: ExecutionPlan
  ): ConfirmationRequest {
    const confirmText = this.getConfirmText(device);
    
    return {
      title: `⚠️ ${this.getOperationName(operation)} bestätigen`,
      message: this.buildConfirmationMessage(device, operation),
      device,
      operation,
      plan,
      confirmText,
      inputPrompt: `Tippe "${confirmText}" zur Bestätigung`,
    };
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private isBlockedBusType(busType?: BusType): boolean {
    if (!busType || busType === "unknown") return false;
    return this.config.blockedBusTypes.includes(busType);
  }

  private hasActiveMounts(device: UsbDevice): boolean {
    return device.partitions?.some(p => p.mountpoints.length > 0) ?? false;
  }

  private getActiveMountpoints(device: UsbDevice): string[] {
    return device.partitions?.flatMap(p => p.mountpoints).filter(Boolean) ?? [];
  }

  private hasOsPartitions(device: UsbDevice): boolean {
    if (!device.partitions) return false;
    const osIndicators = ["efi", "boot", "system", "recovery", "windows", "macos"];
    return device.partitions.some(p => 
      osIndicators.some(ind => 
        p.fsType?.toLowerCase().includes(ind) || 
        p.label?.toLowerCase().includes(ind)
      )
    );
  }

  private getOperationName(operation: OperationType): string {
    const names: Record<OperationType, string> = {
      "flash": "Flash",
      "backup": "Backup",
      "restore": "Restore",
      "ventoy-install": "Ventoy Installation",
      "ventoy-copy": "ISO Kopieren",
      "wipe": "Löschen",
      "download": "Download",
      "qemu-test": "QEMU Test",
      "health-check": "Health Check",
      "verify": "Verifizierung",
    };
    return names[operation] || operation;
  }

  private buildConfirmationMessage(device: UsbDevice, operation: OperationType): string {
    const lines = [
      `Diese Aktion wird **${device.label}** (${this.formatSize(device.sizeBytes)}) verändern.`,
      "",
      "**Zielgerät:**",
      `- Pfad: \`${device.devicePath}\``,
      `- Bus: ${device.busType || "unbekannt"}`,
    ];

    if (device.serial) {
      lines.push(`- Serial: ${device.serial}`);
    }

    if (device.dangerReasons.length > 0) {
      lines.push("", "**Hinweise:**");
      device.dangerReasons.forEach(r => lines.push(`- ${r}`));
    }

    if (["flash", "wipe", "restore", "ventoy-install"].includes(operation)) {
      lines.push("", "⚠️ **ALLE DATEN AUF DEM GERÄT WERDEN GELÖSCHT!**");
    }

    return lines.join("\n");
  }

  private formatSize(bytes: number): string {
    const gb = bytes / 1024 / 1024 / 1024;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 / 1024).toFixed(0)} MB`;
  }
}

/** Singleton */
export const defaultSafetyPolicy = new DefaultSafetyPolicy();
