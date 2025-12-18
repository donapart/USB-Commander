/**
 * USB Commander – macOS Discovery Adapter
 * 
 * Verwendet diskutil für strukturierte plist-Ausgabe.
 */

import { exec } from "child_process";
import { promisify } from "util";
import * as plist from "simple-plist";
import type { UsbDevice, Platform, BusType, Partition, DangerLevel } from "../core/types";
import type { DiscoveryAdapter } from "./adapter";
import { DiscoveryError } from "./adapter";

const execAsync = promisify(exec);

interface DiskutilList {
  AllDisksAndPartitions: DiskutilDisk[];
  WholeDisks: string[];
}

interface DiskutilDisk {
  DeviceIdentifier: string;
  Size: number;
  Partitions?: DiskutilPartition[];
}

interface DiskutilPartition {
  DeviceIdentifier: string;
  Size: number;
  Content?: string;
  VolumeName?: string;
  MountPoint?: string;
}

interface DiskutilInfo {
  DeviceIdentifier: string;
  Size: number;
  BusProtocol?: string;
  MediaName?: string;
  Removable?: boolean;
  RemovableMedia?: boolean;
  Ejectable?: boolean;
  Internal?: boolean;
  Virtual?: boolean;
  MountPoint?: string;
  FilesystemType?: string;
}

/**
 * macOS Discovery Adapter
 */
export class MacOSDiscoveryAdapter implements DiscoveryAdapter {
  readonly platform: Platform = "macos";

  async scan(): Promise<UsbDevice[]> {
    try {
      const { stdout: listPlist } = await execAsync("diskutil list -plist");
      const listData = plist.parse(listPlist) as DiskutilList;
      const devices: UsbDevice[] = [];

      for (const diskId of listData.WholeDisks) {
        const diskInfo = await this.getDiskInfo(diskId);
        if (!diskInfo || diskInfo.Virtual) continue;

        const busType = this.mapBusType(diskInfo.BusProtocol);
        const isRemovable = this.inferRemovable(diskInfo);
        const isSystemDisk = diskId === "disk0" || diskInfo.Internal === true;
        
        const diskEntry = listData.AllDisksAndPartitions.find(d => d.DeviceIdentifier === diskId);
        const partitions = await this.buildPartitions(diskEntry?.Partitions || []);
        const { danger, reasons } = this.analyzeDanger(diskInfo, busType, isSystemDisk, isRemovable, partitions);

        devices.push({
          id: diskId,
          platform: "macos",
          label: diskInfo.MediaName || diskId.toUpperCase(),
          sizeBytes: diskInfo.Size,
          devicePath: `/dev/${diskId}`,
          rawWritePath: `/dev/r${diskId}`, // Raw device für Performance
          danger,
          dangerReasons: reasons,
          model: diskInfo.MediaName,
          isRemovable,
          isSystemDisk,
          busType,
          partitions: partitions.length > 0 ? partitions : undefined,
          rawMetadata: { diskutil: diskInfo },
        });
      }

      return devices;
    } catch (error) {
      throw new DiscoveryError("Failed to execute diskutil", "macos", error);
    }
  }

  private async getDiskInfo(diskId: string): Promise<DiskutilInfo | null> {
    try {
      const { stdout } = await execAsync(`diskutil info -plist ${diskId}`);
      return plist.parse(stdout) as DiskutilInfo;
    } catch {
      return null;
    }
  }

  private async buildPartitions(rawPartitions: DiskutilPartition[]): Promise<Partition[]> {
    const partitions: Partition[] = [];
    for (let i = 0; i < rawPartitions.length; i++) {
      const part = rawPartitions[i];
      let fsType: string | undefined;
      let mountpoint: string | undefined;

      try {
        const info = await this.getDiskInfo(part.DeviceIdentifier);
        if (info) {
          fsType = info.FilesystemType?.toLowerCase();
          mountpoint = info.MountPoint;
        }
      } catch { /* optional */ }

      partitions.push({
        index: i,
        fsType: fsType || this.inferFsType(part.Content),
        sizeBytes: part.Size,
        label: part.VolumeName,
        mountpoints: mountpoint ? [mountpoint] : [],
      });
    }
    return partitions;
  }

  private inferFsType(content?: string): string | undefined {
    if (!content) return undefined;
    const lower = content.toLowerCase();
    if (lower.includes("apfs")) return "apfs";
    if (lower.includes("hfs")) return "hfs+";
    if (lower.includes("fat")) return "fat32";
    if (lower.includes("exfat")) return "exfat";
    return undefined;
  }

  private mapBusType(busProtocol?: string): BusType {
    if (!busProtocol) return "unknown";
    const upper = busProtocol.toUpperCase();
    if (upper === "USB") return "usb";
    if (upper === "SATA") return "sata";
    if (upper.includes("PCI") || upper.includes("NVME")) return "nvme";
    if (upper === "THUNDERBOLT") return "thunderbolt";
    return "unknown";
  }

  private inferRemovable(info: DiskutilInfo): boolean | undefined {
    if (info.Removable !== undefined) return info.Removable;
    if (info.RemovableMedia !== undefined) return info.RemovableMedia;
    if (info.Ejectable !== undefined) return info.Ejectable;
    if (info.Internal === true) return false;
    return undefined;
  }

  private analyzeDanger(
    info: DiskutilInfo,
    busType: BusType,
    isSystemDisk: boolean,
    isRemovable: boolean | undefined,
    partitions: Partition[]
  ): { danger: DangerLevel; reasons: string[] } {
    const reasons: string[] = [];
    let danger: DangerLevel = "safe";

    // BLOCKED
    if (isSystemDisk) {
      reasons.push("🚫 System-Disk");
      danger = "blocked";
    }
    if (busType !== "usb" && busType !== "unknown" && isRemovable !== true) {
      reasons.push(`🚫 Nicht-USB Bus (${busType})`);
      danger = "blocked";
    }
    const twoTB = 2 * 1024 * 1024 * 1024 * 1024;
    if (info.Size > twoTB) {
      reasons.push("🚫 Größe > 2TB");
      danger = "blocked";
    }

    // WARNING
    if (danger !== "blocked") {
      if (busType === "unknown") {
        reasons.push("⚠️ Bus-Typ unbekannt");
        danger = "warning";
      }
      if (partitions.some(p => p.mountpoints.length > 0)) {
        reasons.push("⚠️ Volumes gemountet");
        danger = "warning";
      }
    }

    return { danger, reasons };
  }
}
