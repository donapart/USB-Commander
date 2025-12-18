/**
 * USB Commander – Device Tree Provider
 */

import * as vscode from "vscode";
import type { UsbDevice } from "../core/types";
import { formatBytes } from "../core/types";
import type { DiscoveryAdapter } from "../discovery";
import type { SafetyPolicy } from "../safety";

export class DeviceTreeProvider implements vscode.TreeDataProvider<DeviceItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<DeviceItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private devices: UsbDevice[] = [];
  private isScanning = false;

  constructor(
    private discovery: DiscoveryAdapter,
    private safetyPolicy: SafetyPolicy
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  async scan(): Promise<UsbDevice[]> {
    if (this.isScanning) return this.devices;

    this.isScanning = true;
    try {
      this.devices = await this.discovery.scan();
      this.refresh();
      return this.devices;
    } finally {
      this.isScanning = false;
    }
  }

  getDevices(): UsbDevice[] {
    return this.devices;
  }

  getTreeItem(element: DeviceItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: DeviceItem): DeviceItem[] {
    if (element) {
      // Device-Details als Kinder
      return this.getDeviceDetails(element.device);
    }

    // Root: Alle Devices
    if (this.devices.length === 0) {
      return [new DeviceItem({
        id: "empty",
        platform: this.discovery.platform,
        label: "Keine Geräte gefunden",
        sizeBytes: 0,
        devicePath: "",
        rawWritePath: "",
        danger: "safe",
        dangerReasons: [],
      }, "info")];
    }

    return this.devices.map(d => new DeviceItem(d, "device"));
  }

  private getDeviceDetails(device: UsbDevice): DeviceItem[] {
    const items: DeviceItem[] = [];

    items.push(new DeviceItem(device, "detail", `Pfad: ${device.devicePath}`));
    items.push(new DeviceItem(device, "detail", `Größe: ${formatBytes(device.sizeBytes)}`));
    
    if (device.busType) {
      items.push(new DeviceItem(device, "detail", `Bus: ${device.busType.toUpperCase()}`));
    }
    
    if (device.serial) {
      items.push(new DeviceItem(device, "detail", `Serial: ${device.serial}`));
    }

    if (device.partitions && device.partitions.length > 0) {
      for (const part of device.partitions) {
        const label = part.label || `Partition ${part.index + 1}`;
        const info = [
          part.fsType,
          part.sizeBytes ? formatBytes(part.sizeBytes) : null,
          part.mountpoints.length > 0 ? part.mountpoints.join(", ") : null,
        ].filter(Boolean).join(" · ");
        items.push(new DeviceItem(device, "partition", `${label}: ${info}`));
      }
    }

    if (device.dangerReasons.length > 0) {
      for (const reason of device.dangerReasons) {
        items.push(new DeviceItem(device, "warning", reason));
      }
    }

    return items;
  }
}

export class DeviceItem extends vscode.TreeItem {
  constructor(
    public readonly device: UsbDevice,
    public readonly itemType: "device" | "detail" | "partition" | "warning" | "info",
    customLabel?: string
  ) {
    super(
      customLabel || device.label,
      itemType === "device" 
        ? vscode.TreeItemCollapsibleState.Collapsed 
        : vscode.TreeItemCollapsibleState.None
    );

    this.contextValue = itemType;

    if (itemType === "device") {
      this.description = formatBytes(device.sizeBytes);
      this.tooltip = this.buildTooltip();
      this.iconPath = this.getIcon();
    } else if (itemType === "warning") {
      this.iconPath = new vscode.ThemeIcon("warning", new vscode.ThemeColor("editorWarning.foreground"));
    } else if (itemType === "partition") {
      this.iconPath = new vscode.ThemeIcon("database");
    } else if (itemType === "info") {
      this.iconPath = new vscode.ThemeIcon("info");
    }
  }

  private buildTooltip(): string {
    const lines = [
      this.device.label,
      `Größe: ${formatBytes(this.device.sizeBytes)}`,
      `Pfad: ${this.device.devicePath}`,
      `Bus: ${this.device.busType || "unbekannt"}`,
    ];

    if (this.device.serial) {
      lines.push(`Serial: ${this.device.serial}`);
    }

    if (this.device.dangerReasons.length > 0) {
      lines.push("", "Hinweise:");
      this.device.dangerReasons.forEach(r => lines.push(`  ${r}`));
    }

    return lines.join("\n");
  }

  private getIcon(): vscode.ThemeIcon {
    switch (this.device.danger) {
      case "blocked":
        return new vscode.ThemeIcon("error", new vscode.ThemeColor("editorError.foreground"));
      case "warning":
        return new vscode.ThemeIcon("plug", new vscode.ThemeColor("editorWarning.foreground"));
      case "safe":
      default:
        return new vscode.ThemeIcon("plug", new vscode.ThemeColor("charts.green"));
    }
  }
}
