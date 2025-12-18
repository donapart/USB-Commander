/**
 * USB Commander – Ventoy Engine
 * 
 * Ventoy Installation, Update und ISO-Management.
 */

import { exec } from "child_process";
import { promisify } from "util";
import { existsSync, createReadStream, createWriteStream } from "fs";
import { readdir, stat, copyFile, readFile } from "fs/promises";
import { join, basename, extname } from "path";
import type { Platform, UsbDevice } from "../core/types";

const execAsync = promisify(exec);

/**
 * Ventoy-Version Info
 */
export interface VentoyInfo {
  installed: boolean;
  version?: string;
  partition1Size?: number;
  partition2Size?: number;
  secureBootEnabled?: boolean;
}

/**
 * Ventoy Engine
 */
export class VentoyEngine {
  constructor(
    private platform: Platform,
    private ventoyPath?: string
  ) {}

  /**
   * Setzt Ventoy-Pfad
   */
  setPath(path: string): void {
    this.ventoyPath = path;
  }

  /**
   * Prüft ob Ventoy installiert ist
   */
  isConfigured(): boolean {
    return !!this.ventoyPath && existsSync(this.ventoyPath);
  }

  /**
   * Prüft Ventoy-Status auf Device
   */
  async checkDevice(device: UsbDevice): Promise<VentoyInfo> {
    // Prüfe ob Device eine Ventoy-Installation hat
    // Ventoy erstellt zwei Partitionen: VTOYEFI und Ventoy
    
    if (!device.partitions || device.partitions.length < 2) {
      return { installed: false };
    }

    const hasVentoyPartition = device.partitions.some(
      p => p.label?.toLowerCase().includes("ventoy") || 
           p.label?.toLowerCase() === "vtoyefi"
    );

    if (!hasVentoyPartition) {
      return { installed: false };
    }

    // Versuche Version zu lesen
    const version = await this.readVentoyVersion(device);

    return {
      installed: true,
      version,
      partition1Size: device.partitions[0]?.sizeBytes,
      partition2Size: device.partitions[1]?.sizeBytes,
    };
  }

  /**
   * Generiert Ventoy-Install Commands
   */
  getInstallCommands(device: UsbDevice, options: VentoyInstallOptions = {}): string[] {
    const { secureBootSupport = false, preserveSpace = 0 } = options;

    if (!this.ventoyPath) {
      return ["# Ventoy-Pfad nicht konfiguriert!"];
    }

    switch (this.platform) {
      case "linux":
        return this.getLinuxInstallCommands(device, secureBootSupport, preserveSpace);
      case "macos":
        return this.getMacOSInstallCommands(device, secureBootSupport);
      case "windows":
        return this.getWindowsInstallCommands(device, secureBootSupport);
    }
  }

  /**
   * Generiert Update-Commands
   */
  getUpdateCommands(device: UsbDevice): string[] {
    if (!this.ventoyPath) {
      return ["# Ventoy-Pfad nicht konfiguriert!"];
    }

    switch (this.platform) {
      case "linux":
        return [
          `# Ventoy Update auf ${device.devicePath}`,
          `sudo ${this.ventoyPath}/Ventoy2Disk.sh -u ${device.devicePath}`,
        ];
      case "macos":
        return [
          `# Ventoy Update auf ${device.devicePath}`,
          `sudo ${this.ventoyPath}/Ventoy2Disk.sh -u ${device.devicePath}`,
        ];
      case "windows":
        return [
          `# Ventoy Update`,
          `& "${this.ventoyPath}\\Ventoy2Disk.exe" /U /Drive:${this.extractDriveLetter(device)}`,
        ];
    }
  }

  /**
   * Kopiert ISO auf Ventoy-Partition
   */
  async copyIsoToVentoy(
    isoPath: string,
    device: UsbDevice,
    onProgress?: (percent: number) => void
  ): Promise<void> {
    // Finde Ventoy-Daten-Partition
    const dataPartition = this.findVentoyDataPartition(device);
    
    if (!dataPartition || dataPartition.mountpoints.length === 0) {
      throw new Error("Ventoy-Daten-Partition nicht gefunden oder nicht gemountet");
    }

    const mountpoint = dataPartition.mountpoints[0];
    if (!mountpoint) {
      throw new Error("No Ventoy mountpoint found");
    }
    const isoName = basename(isoPath);
    const targetPath = join(mountpoint, isoName);

    // ISO kopieren mit Progress
    const sourceStats = await stat(isoPath);
    const _totalBytes = sourceStats.size;

    // Stream-basiertes Kopieren mit Progress
    return new Promise((resolve, reject) => {
      const readStream = createReadStream(isoPath);
      const writeStream = createWriteStream(targetPath);
      
      let copiedBytes = 0;
      const totalBytes = sourceStats.size;
      let lastReportedPercent = 0;

      readStream.on("data", (chunk) => {
        copiedBytes += chunk.length;
        const percent = Math.floor((copiedBytes / totalBytes) * 100);
        
        if (percent > lastReportedPercent) {
          onProgress?.(percent);
          lastReportedPercent = percent;
        }
      });

      readStream.on("error", reject);
      writeStream.on("error", reject);
      writeStream.on("finish", () => {
        onProgress?.(100);
        resolve();
      });

      readStream.pipe(writeStream);
    });
  }

  /**
   * Listet ISOs auf Ventoy-Device
   */
  async listIsos(device: UsbDevice): Promise<VentoyIso[]> {
    const dataPartition = this.findVentoyDataPartition(device);
    
    if (!dataPartition || dataPartition.mountpoints.length === 0) {
      return [];
    }

    const mountpoint = dataPartition.mountpoints[0];
    if (!mountpoint) {
      throw new Error("Ventoy partition not mounted");
    }
    const isos: VentoyIso[] = [];

    try {
      const entries = await readdir(mountpoint, { withFileTypes: true });
      
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        
        const ext = extname(entry.name).toLowerCase();
        if (![".iso", ".img", ".wim", ".vhd", ".efi"].includes(ext)) continue;

        const filePath = join(mountpoint, entry.name);
        const stats = await stat(filePath);

        isos.push({
          name: entry.name,
          path: filePath,
          sizeBytes: stats.size,
          type: ext.substring(1) as VentoyIso["type"],
        });
      }
    } catch (error) {
      console.error("Failed to list ISOs:", error);
    }

    return isos;
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private getLinuxInstallCommands(
    device: UsbDevice,
    secureBootSupport: boolean,
    preserveSpace: number
  ): string[] {
    const args = ["-I", "-g"]; // Install, GPT
    if (secureBootSupport) args.push("-s");
    if (preserveSpace > 0) args.push(`-r ${preserveSpace}`);

    return [
      `# Ventoy Installation auf ${device.devicePath}`,
      `# WARNUNG: Alle Daten werden gelöscht!`,
      `sudo ${this.ventoyPath}/Ventoy2Disk.sh ${args.join(" ")} ${device.devicePath}`,
    ];
  }

  private getMacOSInstallCommands(device: UsbDevice, secureBootSupport: boolean): string[] {
    const args = ["-I", "-g"];
    if (secureBootSupport) args.push("-s");

    return [
      `# Ventoy Installation auf ${device.devicePath}`,
      `# WARNUNG: Alle Daten werden gelöscht!`,
      `sudo ${this.ventoyPath}/Ventoy2Disk.sh ${args.join(" ")} ${device.devicePath}`,
    ];
  }

  private getWindowsInstallCommands(device: UsbDevice, secureBootSupport: boolean): string[] {
    const driveLetter = this.extractDriveLetter(device);
    const args = ["/I", "/GPT"];
    if (secureBootSupport) args.push("/SecureBoot");

    return [
      `# Ventoy Installation`,
      `# WARNUNG: Alle Daten werden gelöscht!`,
      `& "${this.ventoyPath}\\Ventoy2Disk.exe" ${args.join(" ")} /Drive:${driveLetter}`,
    ];
  }

  private extractDriveLetter(device: UsbDevice): string {
    // Versuche Laufwerksbuchstaben aus Partitionen zu extrahieren
    if (device.partitions) {
      for (const part of device.partitions) {
        if (part.mountpoints.length > 0) {
          const mount = part.mountpoints[0];
          if (!mount) continue;
          const match = mount.match(/^([A-Z]):/i);
          if (match && match[1]) return match[1];
        }
      }
    }
    return "?";
  }

  private findVentoyDataPartition(device: UsbDevice) {
    if (!device.partitions) return undefined;
    
    // Ventoy-Daten-Partition ist die größere (erste) Partition
    // VTOYEFI ist klein (~32MB)
    return device.partitions.find(
      p => p.label?.toLowerCase() === "ventoy" || 
           (p.sizeBytes && p.sizeBytes > 100 * 1024 * 1024 && p.fsType !== "vfat")
    ) || device.partitions[0];
  }

  private async readVentoyVersion(device: UsbDevice): Promise<string | undefined> {
    const dataPartition = this.findVentoyDataPartition(device);
    if (!dataPartition || dataPartition.mountpoints.length === 0) return undefined;

    const mountpoint = dataPartition.mountpoints[0];
    if (!mountpoint) return undefined;
    
    const versionFile = join(mountpoint, "ventoy", "version");

    try {
      const content = await readFile(versionFile, "utf-8");
      return content.trim();
    } catch {
      return undefined;
    }
  }
}

/**
 * Ventoy Install Options
 */
export interface VentoyInstallOptions {
  secureBootSupport?: boolean;
  preserveSpace?: number; // MB am Ende reservieren
  gptPartition?: boolean;
}

/**
 * ISO auf Ventoy-Device
 */
export interface VentoyIso {
  name: string;
  path: string;
  sizeBytes: number;
  type: "iso" | "img" | "wim" | "vhd" | "efi";
}
