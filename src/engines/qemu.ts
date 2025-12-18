/**
 * USB Commander – QEMU Engine
 * 
 * Test-Boot von USB-Devices und ISO-Images in QEMU.
 */

import { spawn, ChildProcess } from "child_process";
import { existsSync } from "fs";
import type { Platform, UsbDevice } from "../core/types";

/**
 * QEMU Boot-Konfiguration
 */
export interface QemuConfig {
  /** RAM in MB */
  memory: number;
  /** CPU-Kerne */
  cpus: number;
  /** UEFI-Boot aktivieren */
  uefi: boolean;
  /** Secure Boot aktivieren (benötigt UEFI) */
  secureBoot: boolean;
  /** KVM/Hyper-V Beschleunigung */
  acceleration: boolean;
  /** Display-Typ */
  display: "sdl" | "gtk" | "vnc" | "none";
  /** VNC-Port (wenn display=vnc) */
  vncPort?: number;
  /** Zusätzliche QEMU-Argumente */
  extraArgs?: string[];
}

/**
 * Standard-Konfiguration
 */
export const DEFAULT_QEMU_CONFIG: QemuConfig = {
  memory: 2048,
  cpus: 2,
  uefi: true,
  secureBoot: false,
  acceleration: true,
  display: "sdl",
};

/**
 * QEMU Engine
 */
export class QemuEngine {
  private process: ChildProcess | null = null;
  private qemuPath: string | null = null;
  private ovmfPath: string | null = null;

  constructor(private platform: Platform) {}

  /**
   * Setzt QEMU-Pfad
   */
  setQemuPath(path: string): void {
    this.qemuPath = path;
  }

  /**
   * Setzt OVMF-Pfad (für UEFI)
   */
  setOvmfPath(path: string): void {
    this.ovmfPath = path;
  }

  /**
   * Prüft ob QEMU verfügbar ist
   */
  isConfigured(): boolean {
    return !!this.qemuPath && existsSync(this.qemuPath);
  }

  /**
   * Startet QEMU mit USB-Device
   */
  async bootDevice(
    device: UsbDevice,
    config: Partial<QemuConfig> = {},
    onOutput?: (line: string) => void
  ): Promise<void> {
    const fullConfig = { ...DEFAULT_QEMU_CONFIG, ...config };
    const args = this.buildArgs(device.rawWritePath, "raw", fullConfig);
    
    return this.startQemu(args, onOutput);
  }

  /**
   * Startet QEMU mit ISO-Image
   */
  async bootIso(
    isoPath: string,
    config: Partial<QemuConfig> = {},
    onOutput?: (line: string) => void
  ): Promise<void> {
    const fullConfig = { ...DEFAULT_QEMU_CONFIG, ...config };
    const args = this.buildArgsForIso(isoPath, fullConfig);
    
    return this.startQemu(args, onOutput);
  }

  /**
   * Generiert QEMU-Command (für Terminal-Ausführung)
   */
  getBootCommand(device: UsbDevice, config: Partial<QemuConfig> = {}): string[] {
    if (!this.qemuPath) {
      return ["# QEMU-Pfad nicht konfiguriert!"];
    }

    const fullConfig = { ...DEFAULT_QEMU_CONFIG, ...config };
    const args = this.buildArgs(device.rawWritePath, "raw", fullConfig);

    return [
      `# QEMU Test-Boot: ${device.label}`,
      `"${this.qemuPath}" ${args.join(" ")}`,
    ];
  }

  /**
   * Generiert ISO-Boot Command
   */
  getBootIsoCommand(isoPath: string, config: Partial<QemuConfig> = {}): string[] {
    if (!this.qemuPath) {
      return ["# QEMU-Pfad nicht konfiguriert!"];
    }

    const fullConfig = { ...DEFAULT_QEMU_CONFIG, ...config };
    const args = this.buildArgsForIso(isoPath, fullConfig);

    return [
      `# QEMU Test-Boot: ${isoPath}`,
      `"${this.qemuPath}" ${args.join(" ")}`,
    ];
  }

  /**
   * Stoppt laufenden QEMU-Prozess
   */
  stop(): void {
    if (this.process) {
      this.process.kill("SIGTERM");
      this.process = null;
    }
  }

  /**
   * Prüft ob QEMU läuft
   */
  isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private async startQemu(args: string[], onOutput?: (line: string) => void): Promise<void> {
    if (!this.qemuPath) {
      throw new Error("QEMU-Pfad nicht konfiguriert");
    }

    if (this.isRunning()) {
      throw new Error("QEMU läuft bereits");
    }

    return new Promise((resolve, reject) => {
      this.process = spawn(this.qemuPath!, args, {
        stdio: ["ignore", "pipe", "pipe"],
      });

      this.process.stdout?.on("data", (data) => {
        const lines = data.toString().split("\n");
        lines.forEach((line: string) => {
          if (line.trim()) onOutput?.(line);
        });
      });

      this.process.stderr?.on("data", (data) => {
        const lines = data.toString().split("\n");
        lines.forEach((line: string) => {
          if (line.trim()) onOutput?.(`[stderr] ${line}`);
        });
      });

      this.process.on("close", (code) => {
        this.process = null;
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`QEMU exited with code ${code}`));
        }
      });

      this.process.on("error", (error) => {
        this.process = null;
        reject(error);
      });
    });
  }

  private buildArgs(drivePath: string, format: string, config: QemuConfig): string[] {
    const args: string[] = [];

    // Memory
    args.push("-m", config.memory.toString());

    // CPUs
    args.push("-smp", config.cpus.toString());

    // Drive
    args.push("-drive", `file=${drivePath},format=${format},if=virtio`);

    // Boot from drive
    args.push("-boot", "d");

    // UEFI
    if (config.uefi && this.ovmfPath) {
      args.push("-bios", this.ovmfPath);
    }

    // Acceleration
    if (config.acceleration) {
      args.push(...this.getAccelerationArgs());
    }

    // Display
    args.push("-display", config.display);
    if (config.display === "vnc" && config.vncPort) {
      args.push("-vnc", `:${config.vncPort - 5900}`);
    }

    // USB
    args.push("-usb");

    // Extra args
    if (config.extraArgs) {
      args.push(...config.extraArgs);
    }

    return args;
  }

  private buildArgsForIso(isoPath: string, config: QemuConfig): string[] {
    const args: string[] = [];

    // Memory
    args.push("-m", config.memory.toString());

    // CPUs
    args.push("-smp", config.cpus.toString());

    // CD-ROM
    args.push("-cdrom", isoPath);

    // Dummy Hard Drive (für Installation-Tests)
    args.push("-drive", "file=/dev/null,format=raw,if=virtio");

    // Boot from CD
    args.push("-boot", "d");

    // UEFI
    if (config.uefi && this.ovmfPath) {
      args.push("-bios", this.ovmfPath);
    }

    // Acceleration
    if (config.acceleration) {
      args.push(...this.getAccelerationArgs());
    }

    // Display
    args.push("-display", config.display);

    // Extra args
    if (config.extraArgs) {
      args.push(...config.extraArgs);
    }

    return args;
  }

  private getAccelerationArgs(): string[] {
    switch (this.platform) {
      case "linux":
        return ["-enable-kvm"];
      case "macos":
        return ["-accel", "hvf"];
      case "windows":
        return ["-accel", "whpx"];
      default:
        return [];
    }
  }
}

/**
 * QEMU-Pfade für verschiedene Plattformen
 */
export function getDefaultQemuPaths(platform: Platform): { qemu: string; ovmf: string } {
  switch (platform) {
    case "linux":
      return {
        qemu: "/usr/bin/qemu-system-x86_64",
        ovmf: "/usr/share/OVMF/OVMF_CODE.fd",
      };
    case "macos":
      return {
        qemu: "/opt/homebrew/bin/qemu-system-x86_64",
        ovmf: "/opt/homebrew/share/qemu/edk2-x86_64-code.fd",
      };
    case "windows":
      return {
        qemu: "C:\\Program Files\\qemu\\qemu-system-x86_64.exe",
        ovmf: "C:\\Program Files\\qemu\\share\\edk2-x86_64-code.fd",
      };
  }
}
