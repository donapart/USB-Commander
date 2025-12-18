/**
 * USB Commander – Windows Discovery Adapter
 * 
 * Verwendet PowerShell Get-Disk (modern) statt wmic (deprecated).
 */

import { exec } from "child_process";
import { promisify } from "util";
import type { UsbDevice, Platform, BusType, Partition, DangerLevel } from "../core/types";
import type { DiscoveryAdapter } from "./adapter";
import { DiscoveryError } from "./adapter";

const execAsync = promisify(exec);

interface WinDisk {
  Number: number;
  FriendlyName: string;
  SerialNumber?: string;
  BusType: string;
  IsSystem: boolean;
  IsBoot: boolean;
  Size: number;
  PartitionStyle: string;
  UniqueId?: string;
  Model?: string;
  Manufacturer?: string;
}

interface WinPartition {
  DiskNumber: number;
  PartitionNumber: number;
  Size: number;
  DriveLetter?: string;
}

interface WinVolume {
  DriveLetter?: string;
  FileSystemLabel?: string;
  FileSystem?: string;
  Size: number;
}

/**
 * Windows Discovery Adapter
 * 
 * PowerShell-basiert für strukturierte JSON-Ausgabe.
 */
export class WindowsDiscoveryAdapter implements DiscoveryAdapter {
  readonly platform: Platform = "windows";

  async scan(): Promise<UsbDevice[]> {
    try {
      const diskScript = `
        Get-Disk | Select-Object Number,FriendlyName,SerialNumber,BusType,IsSystem,IsBoot,Size,PartitionStyle,UniqueId,Model,Manufacturer | ConvertTo-Json -Compress
      `.trim();

      const { stdout: diskJson } = await execAsync(
        `powershell -NoProfile -NonInteractive -Command "${diskScript}"`,
        { maxBuffer: 10 * 1024 * 1024 }
      );

      const disks: WinDisk[] = this.normalizeArray(JSON.parse(diskJson || "[]"));
      const partitionMap = await this.loadPartitions();
      const volumeMap = await this.loadVolumes();

      const devices: UsbDevice[] = [];

      for (const disk of disks) {
        const busType = this.mapBusType(disk.BusType);
        const isSystemDisk = disk.IsSystem || disk.IsBoot;
        const isRemovable = this.inferRemovable(disk);
        const diskPartitions = partitionMap.get(disk.Number) || [];
        const partitions = this.buildPartitions(diskPartitions, volumeMap);
        const { danger, reasons } = this.analyzeDanger(disk, busType, isSystemDisk, isRemovable, partitions);

        devices.push({
          id: this.buildStableId(disk),
          platform: "windows",
          label: disk.FriendlyName || `Disk ${disk.Number}`,
          sizeBytes: disk.Size,
          devicePath: `Disk ${disk.Number}`,
          rawWritePath: `\\\\.\\PhysicalDrive${disk.Number}`,
          danger,
          dangerReasons: reasons,
          vendor: disk.Manufacturer,
          model: disk.Model || disk.FriendlyName,
          serial: disk.SerialNumber,
          isRemovable,
          isSystemDisk,
          busType,
          partitions: partitions.length > 0 ? partitions : undefined,
          rawMetadata: { win: disk },
        });
      }

      return devices;
    } catch (error) {
      throw new DiscoveryError("Failed to execute PowerShell Get-Disk", "windows", error);
    }
  }

  private async loadPartitions(): Promise<Map<number, WinPartition[]>> {
    const map = new Map<number, WinPartition[]>();
    try {
      const script = `Get-Partition | Select-Object DiskNumber,PartitionNumber,Size,DriveLetter | ConvertTo-Json -Compress`;
      const { stdout } = await execAsync(`powershell -NoProfile -NonInteractive -Command "${script}"`);
      const partitions: WinPartition[] = this.normalizeArray(JSON.parse(stdout || "[]"));
      
      for (const part of partitions) {
        if (!map.has(part.DiskNumber)) map.set(part.DiskNumber, []);
        map.get(part.DiskNumber)!.push(part);
      }
    } catch { /* optional */ }
    return map;
  }

  private async loadVolumes(): Promise<Map<string, WinVolume>> {
    const map = new Map<string, WinVolume>();
    try {
      const script = `Get-Volume | Where-Object { $_.DriveLetter } | Select-Object DriveLetter,FileSystemLabel,FileSystem,Size | ConvertTo-Json -Compress`;
      const { stdout } = await execAsync(`powershell -NoProfile -NonInteractive -Command "${script}"`);
      const volumes: WinVolume[] = this.normalizeArray(JSON.parse(stdout || "[]"));
      
      for (const vol of volumes) {
        if (vol.DriveLetter) map.set(vol.DriveLetter, vol);
      }
    } catch { /* optional */ }
    return map;
  }

  private buildPartitions(winParts: WinPartition[], volumeMap: Map<string, WinVolume>): Partition[] {
    return winParts.map((part, index) => {
      const volume = part.DriveLetter ? volumeMap.get(part.DriveLetter) : undefined;
      return {
        index,
        fsType: volume?.FileSystem?.toLowerCase(),
        sizeBytes: part.Size,
        label: volume?.FileSystemLabel,
        mountpoints: part.DriveLetter ? [`${part.DriveLetter}:\\`] : [],
      };
    });
  }

  private mapBusType(winBusType: string): BusType {
    const upper = winBusType?.toUpperCase() || "";
    if (upper === "USB") return "usb";
    if (upper === "SATA") return "sata";
    if (upper === "NVME") return "nvme";
    if (["ATA", "IDE"].includes(upper)) return "ata";
    if (["SCSI", "SAS"].includes(upper)) return "scsi";
    return "unknown";
  }

  private inferRemovable(disk: WinDisk): boolean | undefined {
    const busType = disk.BusType?.toUpperCase();
    if (busType === "USB") return true;
    if (["SATA", "NVME", "ATA", "IDE"].includes(busType)) return false;
    return undefined;
  }

  private buildStableId(disk: WinDisk): string {
    const parts = [disk.Number.toString()];
    if (disk.SerialNumber) parts.push(disk.SerialNumber.trim());
    else if (disk.UniqueId) parts.push(disk.UniqueId.trim().substring(0, 16));
    return parts.join("-");
  }

  private analyzeDanger(
    disk: WinDisk,
    busType: BusType,
    isSystemDisk: boolean,
    isRemovable: boolean | undefined,
    partitions: Partition[]
  ): { danger: DangerLevel; reasons: string[] } {
    const reasons: string[] = [];
    let danger: DangerLevel = "safe";

    // BLOCKED
    if (isSystemDisk) {
      reasons.push("🚫 System-/Boot-Disk");
      danger = "blocked";
    }
    if (busType !== "usb" && busType !== "unknown" && isRemovable !== true) {
      reasons.push(`🚫 Interner Bus (${busType})`);
      danger = "blocked";
    }
    const twoTB = 2 * 1024 * 1024 * 1024 * 1024;
    if (disk.Size > twoTB) {
      reasons.push(`🚫 Größe > 2TB`);
      danger = "blocked";
    }

    // WARNING
    if (danger !== "blocked") {
      if (busType === "unknown") {
        reasons.push("⚠️ Bus-Typ unbekannt");
        danger = "warning";
      }
      if (isRemovable === undefined) {
        reasons.push("⚠️ Removable-Status unbekannt");
        danger = "warning";
      }
      if (partitions.some(p => p.mountpoints.length > 0)) {
        reasons.push("⚠️ Laufwerksbuchstaben aktiv");
        danger = "warning";
      }
    }

    return { danger, reasons };
  }

  private normalizeArray<T>(data: T | T[]): T[] {
    if (Array.isArray(data)) return data;
    if (data === null || data === undefined) return [];
    return [data];
  }
}
