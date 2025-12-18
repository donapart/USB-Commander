/**
 * USB Commander – Windows Tool Integration
 * 
 * Integration mit externen Windows-Tools (Rufus, Etcher, etc.)
 */

import type { UsbDevice } from "../core/types";
import { existsSync } from "fs";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

/**
 * Externes Windows-Tool
 */
export interface WindowsTool {
  name: string;
  executable: string;
  downloadUrl: string;
  supportsFlash: boolean;
  supportsVerify: boolean;
  supportsFormat: boolean;
}

/**
 * Bekannte Tools
 */
export const WINDOWS_TOOLS: Record<string, WindowsTool> = {
  rufus: {
    name: "Rufus",
    executable: "rufus.exe",
    downloadUrl: "https://rufus.ie/downloads/",
    supportsFlash: true,
    supportsVerify: true,
    supportsFormat: true,
  },
  etcher: {
    name: "balenaEtcher",
    executable: "balenaEtcher.exe",
    downloadUrl: "https://etcher.balena.io/",
    supportsFlash: true,
    supportsVerify: true,
    supportsFormat: false,
  },
  win32diskimager: {
    name: "Win32DiskImager",
    executable: "Win32DiskImager.exe",
    downloadUrl: "https://sourceforge.net/projects/win32diskimager/",
    supportsFlash: true,
    supportsVerify: true,
    supportsFormat: false,
  },
};

/**
 * Windows Tool Manager
 */
export class WindowsToolManager {
  /**
   * Findet installierte Tools
   */
  async findInstalledTools(): Promise<WindowsTool[]> {
    const installed: WindowsTool[] = [];
    const searchPaths = [
      process.env.PROGRAMFILES || "C:\\Program Files",
      process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)",
      process.env.LOCALAPPDATA || "",
      process.env.APPDATA || "",
      "C:\\Tools",
    ];

    for (const tool of Object.values(WINDOWS_TOOLS)) {
      for (const basePath of searchPaths) {
        if (!basePath) continue;
        
        // Häufige Installationspfade prüfen
        const possiblePaths = [
          `${basePath}\\${tool.name}\\${tool.executable}`,
          `${basePath}\\${tool.executable}`,
        ];

        for (const path of possiblePaths) {
          if (existsSync(path)) {
            installed.push({ ...tool, executable: path });
            break;
          }
        }
      }
    }

    // Auch im PATH suchen
    try {
      for (const tool of Object.values(WINDOWS_TOOLS)) {
        const { stdout } = await execAsync(`where ${tool.executable}`);
        if (stdout.trim()) {
          const path = stdout.trim().split("\n")[0];
          if (path && !installed.some(t => t.executable === path)) {
            installed.push({ ...tool, executable: path });
          }
        }
      }
    } catch {
      // where command failed - tool nicht im PATH
    }

    return installed;
  }

  /**
   * Generiert Command-Line für Tool
   */
  getFlashCommand(tool: WindowsTool, device: UsbDevice, imagePath: string): string[] {
    const driveLetter = this.extractDriveLetter(device);
    
    switch (tool.name) {
      case "Rufus":
        // Rufus CLI (ab Version 3.5)
        return [
          `# Rufus`,
          `& "${tool.executable}" -i "${imagePath}" -d ${driveLetter}: -p MBR -f NTFS -l "USB" -w`,
        ];

      case "balenaEtcher":
        // Etcher CLI
        return [
          `# balenaEtcher`,
          `& "${tool.executable}" flash "${imagePath}" ${driveLetter}:`,
        ];

      case "Win32DiskImager":
        // Win32DiskImager CLI
        return [
          `# Win32DiskImager`,
          `& "${tool.executable}" -i "${imagePath}" -d ${driveLetter}: -w`,
        ];

      default:
        return [
          `# ${tool.name}`,
          `# Bitte manuell ausführen:`,
          `# Tool: ${tool.executable}`,
          `# Image: ${imagePath}`,
          `# Device: ${driveLetter}:`,
        ];
    }
  }

  /**
   * Generiert Dry-Run Anleitung
   */
  getDryRunInstructions(device: UsbDevice, imagePath: string): string[] {
    const driveLetter = this.extractDriveLetter(device);
    
    return [
      `# ══════════════════════════════════════════════════════════════════════`,
      `# WINDOWS FLASH INSTRUCTIONS`,
      `# ══════════════════════════════════════════════════════════════════════`,
      ``,
      `# Image:  ${imagePath}`,
      `# Device: ${device.label} (${driveLetter}:)`,
      `# Size:   ${Math.round(device.sizeBytes / 1024 / 1024 / 1024)} GB`,
      ``,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# Option 1: Rufus (empfohlen)`,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# 1. Download: https://rufus.ie/`,
      `# 2. Rufus starten (Admin-Rechte)`,
      `# 3. Device: ${driveLetter}:`,
      `# 4. Boot selection: "${imagePath}"`,
      `# 5. Partition scheme: GPT oder MBR (je nach Ziel-System)`,
      `# 6. START klicken`,
      ``,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# Option 2: balenaEtcher`,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# 1. Download: https://etcher.balena.io/`,
      `# 2. Etcher starten`,
      `# 3. "Flash from file": "${imagePath}"`,
      `# 4. "Select target": ${device.label}`,
      `# 5. "Flash!" klicken`,
      ``,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# Option 3: PowerShell (dd-Alternative)`,
      `# ──────────────────────────────────────────────────────────────────────`,
      `# Hinweis: Erfordert Win32 Disk Imager oder dd für Windows`,
      `# Download: https://sourceforge.net/projects/win32diskimager/`,
      ``,
      `# ⚠️  WARNUNG: Alle Daten auf ${device.label} werden gelöscht!`,
      `# ══════════════════════════════════════════════════════════════════════`,
    ];
  }

  /**
   * Extrahiert Laufwerksbuchstaben
   */
  private extractDriveLetter(device: UsbDevice): string {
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
    
    // Fallback: aus devicePath extrahieren (z.B. "\\.\PhysicalDrive1")
    const match = device.devicePath.match(/PhysicalDrive(\d+)/i);
    if (match) {
      const driveNum = parseInt(match[1]);
      // Grobe Schätzung: Drive 0 = C:, Drive 1 = D:, etc.
      return String.fromCharCode(68 + driveNum); // D, E, F, ...
    }
    
    return "?";
  }
}
