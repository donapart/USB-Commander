/**
 * USB Commander – Terminal Runner
 * 
 * Terminal-first Execution für transparente, Remote-taugliche Operationen.
 */

import type * as vscode from "vscode";
import type { Platform, Transport, OperationType } from "../core/types";
import type { AuditLogger } from "./audit-logger";

export interface RunnerOptions {
  dryRun?: boolean;
  cwd?: string;
  jobId?: string;
  deviceId?: string;
  profileName?: string;
  onProgress?: (progress: ProgressInfo) => void;
}

export interface ProgressInfo {
  percent?: number;
  speed?: string;
  eta?: string;
  bytes?: number;
  totalBytes?: number;
}

/**
 * Terminal Runner Interface
 */
export interface TerminalRunner {
  readonly platform: Platform;
  readonly transport: Transport;
  run(title: string, commands: string[], opts?: RunnerOptions): Promise<void>;
}

/**
 * VS Code Terminal Runner
 */
export class VsCodeTerminalRunner implements TerminalRunner {
  readonly platform: Platform;
  readonly transport: Transport;

  constructor(
    private vscodeApi: typeof vscode,
    platform: Platform,
    private auditLogger?: AuditLogger
  ) {
    this.platform = platform;
    this.transport = vscodeApi.env.remoteName ? "remote" : "local";
  }

  async run(title: string, commands: string[], opts: RunnerOptions = {}): Promise<void> {
    const { dryRun = false, cwd, jobId, deviceId, profileName } = opts;

    // Terminal erstellen
    const terminal = this.vscodeApi.window.createTerminal({
      name: `USB Commander: ${title}`,
      cwd,
    });

    terminal.show(true);

    // Header
    const header = this.generateHeader(title, dryRun, jobId);
    for (const line of header) {
      terminal.sendText(this.comment(line), true);
    }

    // Commands ausführen
    for (const cmd of commands) {
      // Audit
      if (this.auditLogger) {
        await this.auditLogger.log({
          platform: this.platform,
          transport: this.transport,
          commandLine: cmd,
          dryRun,
          jobId,
          deviceId,
          profileName,
        });
      }

      if (dryRun) {
        terminal.sendText(this.comment(`[DRY-RUN] ${cmd}`), true);
      } else {
        terminal.sendText(cmd, true);
      }
    }

    // Footer
    terminal.sendText(this.comment(""), true);
    terminal.sendText(this.comment(dryRun ? "Dry-run completed." : "Execution completed."), true);
  }

  private generateHeader(title: string, dryRun: boolean, jobId?: string): string[] {
    const divider = "─".repeat(60);
    return [
      divider,
      `USB Commander – ${title}`,
      divider,
      `Time:      ${new Date().toISOString()}`,
      `Platform:  ${this.platform}`,
      `Transport: ${this.transport}`,
      `Mode:      ${dryRun ? "DRY-RUN" : "LIVE"}`,
      ...(jobId ? [`Job:       ${jobId}`] : []),
      divider,
      "",
    ];
  }

  private comment(text: string): string {
    return this.platform === "windows" ? `# ${text}` : `# ${text}`;
  }
}

/**
 * Command Builder
 * 
 * Generiert plattformspezifische Commands.
 */
export class CommandBuilder {
  constructor(private platform: Platform) {}

  /**
   * Flash-Commands
   */
  flash(source: string, target: string, verify = false): string[] {
    switch (this.platform) {
      case "linux":
        return [
          `sudo dd if="${source}" of="${target}" bs=4M status=progress conv=fsync`,
          "sync",
          ...(verify ? [`echo "Verifying..."`, `sudo cmp -n $(stat -c %s "${source}") "${source}" "${target}"`] : []),
        ];
      
      case "macos":
        return [
          `sudo dd if="${source}" of="${target}" bs=4m`,
          "sync",
          ...(verify ? [`echo "Verifying..."`, `sudo cmp -n $(stat -f %z "${source}") "${source}" "${target}"`] : []),
        ];
      
      case "windows":
        return [
          `# Windows Flash requires external tool`,
          `# Use: rufus, balenaEtcher, or Win32DiskImager`,
          `Write-Host "Source: ${source}"`,
          `Write-Host "Target: ${target}"`,
        ];
    }
  }

  /**
   * Unmount-Commands
   */
  unmount(device: string): string[] {
    switch (this.platform) {
      case "linux":
        return [`sudo umount ${device}* 2>/dev/null || true`];
      case "macos":
        return [`diskutil unmountDisk ${device}`];
      case "windows":
        const num = device.match(/\d+/)?.[0] || "?";
        return [`# Dismounting Disk ${num}...`];
    }
  }

  /**
   * Eject-Commands
   */
  eject(device: string): string[] {
    switch (this.platform) {
      case "linux":
        return [`sudo eject ${device} 2>/dev/null || true`];
      case "macos":
        return [`diskutil eject ${device}`];
      case "windows":
        return [`# Windows: Use 'Safely Remove Hardware'`];
    }
  }

  /**
   * Backup-Commands
   */
  backup(source: string, target: string): string[] {
    switch (this.platform) {
      case "linux":
      case "macos":
        return [
          `sudo dd if="${source}" of="${target}" bs=4M status=progress`,
          "sync",
        ];
      case "windows":
        return [`# Windows backup not implemented in terminal mode`];
    }
  }
}

/**
 * Mock Runner für Tests
 */
export class MockTerminalRunner implements TerminalRunner {
  readonly platform: Platform;
  readonly transport: Transport = "local";
  public calls: Array<{ title: string; commands: string[]; opts?: RunnerOptions }> = [];

  constructor(platform: Platform) {
    this.platform = platform;
  }

  async run(title: string, commands: string[], opts?: RunnerOptions): Promise<void> {
    this.calls.push({ title, commands, opts });
  }

  reset(): void {
    this.calls = [];
  }
}
