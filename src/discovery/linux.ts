/**
 * USB Commander – Linux Discovery Adapter
 * 
 * Verwendet lsblk -J -b -O für strukturierte JSON-Ausgabe.
 */

import { exec } from "child_process";
import { promisify } from "util";
import { readdir, readlink } from "fs/promises";
import { join, basename } from "path";
import type { UsbDevice, Platform, BusType, Partition, DangerLevel } from "../core/types";
import type { DiscoveryAdapter } from "./adapter";
import { DiscoveryError } from "./adapter";

const execAsync = promisify(exec);

interface LsblkOutput {
  blockdevices: LsblkDevice[];
}

interface LsblkDevice {
  name: string;
  type: string;
  size: number;
  rm: boolean;
  model?: string;
  vendor?: string;
  serial?: string;
  tran?: string;
  mountpoint?: string;
  mountpoints?: string[];
  fstype?: string;
  label?: string;
  children?: LsblkDevice[];
}

/**
 * Linux Discovery Adapter
 */
export class LinuxDiscoveryAdapter implements DiscoveryAdapter {
  readonly platform: Platform = "linux";

  async scan(): Promise<UsbDevice[]> {
    try {
      const { stdout } = await execAsync(
        "lsblk -J -b -o NAME,TYPE,SIZE,RM,MODEL,VENDOR,SERIAL,TRAN,MOUNTPOINT,MOUNTPOINTS,FSTYPE,LABEL 2>/dev/null"
      );
      
      const data: LsblkOutput = JSON.parse(stdout);
      const byIdMap = await this.buildByIdMap();
      const devices: UsbDevice[] = [];

      for (const block of data.blockdevices) {
        if (block.type !== "disk") continue;

        const devicePath = `/dev/${block.name}`;
        const stableId = byIdMap.get(block.name) || devicePath;
        const busType = this.mapBusType(block.tran);
        const isSystemDisk = this.checkSystemDisk(block);
        const partitions = this.extractPartitions(block);
        const { danger, reasons } = this.analyzeDanger(block, busType, isSystemDisk);

        devices.push({
          id: stableId,
          platform: "linux",
          label: this.buildLabel(block),
          sizeBytes: block.size,
          devicePath,
          rawWritePath: devicePath,
          danger,
          dangerReasons: reasons,
          vendor: block.vendor?.trim(),
          model: block.model?.trim(),
          serial: block.serial?.trim(),
          isRemovable: block.rm,
          isSystemDisk,
          busType,
          partitions: partitions.length > 0 ? partitions : undefined,
        });
      }

      return devices;
    } catch (error) {
      throw new DiscoveryError("Failed to execute lsblk", "linux", error);
    }
  }

  private async buildByIdMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const byIdPath = "/dev/disk/by-id";

    try {
      const entries = await readdir(byIdPath);
      for (const entry of entries) {
        if (!entry.includes("usb")) continue;
        try {
          const linkPath = join(byIdPath, entry);
          const target = await readlink(linkPath);
          const deviceName = basename(target);
          if (!map.has(deviceName)) {
            map.set(deviceName, `${byIdPath}/${entry}`);
          }
        } catch { /* skip */ }
      }
    } catch { /* by-id nicht verfügbar */ }

    return map;
  }

  private mapBusType(tran?: string): BusType {
    if (!tran) return "unknown";
    const lower = tran.toLowerCase();
    if (lower === "usb") return "usb";
    if (lower === "sata") return "sata";
    if (lower === "nvme") return "nvme";
    if (lower === "ata") return "ata";
    return "unknown";
  }

  private checkSystemDisk(block: LsblkDevice): boolean {
    if (block.mountpoint === "/") return true;
    if (block.children) {
      for (const child of block.children) {
        const mounts = child.mountpoints || [child.mountpoint].filter(Boolean);
        if (mounts.includes("/") || mounts.includes("/boot")) return true;
      }
    }
    return false;
  }

  private extractPartitions(block: LsblkDevice): Partition[] {
    if (!block.children) return [];
    return block.children
      .filter(c => c.type === "part")
      .map((c, i) => ({
        index: i,
        fsType: c.fstype,
        sizeBytes: c.size,
        label: c.label,
        mountpoints: c.mountpoints || [c.mountpoint].filter(Boolean) as string[],
      }));
  }

  private buildLabel(block: LsblkDevice): string {
    const parts = [block.vendor?.trim(), block.model?.trim()].filter(Boolean);
    return parts.length > 0 ? parts.join(" ") : block.name.toUpperCase();
  }

  private analyzeDanger(
    block: LsblkDevice,
    busType: BusType,
    isSystemDisk: boolean
  ): { danger: DangerLevel; reasons: string[] } {
    const reasons: string[] = [];
    let danger: DangerLevel = "safe";

    // BLOCKED
    if (isSystemDisk) {
      reasons.push("🚫 System-Disk (Root-Partition)");
      danger = "blocked";
    }
    if (busType !== "usb" && busType !== "unknown" && !block.rm) {
      reasons.push(`🚫 Nicht-USB Bus (${busType})`);
      danger = "blocked";
    }
    const twoTB = 2 * 1024 * 1024 * 1024 * 1024;
    if (block.size > twoTB) {
      reasons.push("🚫 Größe > 2TB");
      danger = "blocked";
    }

    // WARNING
    if (danger !== "blocked") {
      if (busType === "unknown") {
        reasons.push("⚠️ Bus-Typ unbekannt");
        danger = "warning";
      }
      if (this.hasActiveMounts(block)) {
        reasons.push("⚠️ Aktive Mountpoints");
        danger = "warning";
      }
    }

    return { danger, reasons };
  }

  private hasActiveMounts(block: LsblkDevice): boolean {
    if (block.mountpoint) return true;
    if (block.children?.some(c => c.mountpoint || c.mountpoints?.length)) return true;
    return false;
  }
}
