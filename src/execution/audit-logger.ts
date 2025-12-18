/**
 * USB Commander – Audit Logger
 * 
 * JSONL-basiertes Logging für Compliance und Debugging.
 */

import { appendFile, mkdir } from "fs/promises";
import { dirname, join } from "path";
import { randomUUID } from "crypto";
import type { AuditEvent, Platform, Transport, OperationType } from "../core/types";

/**
 * Audit Logger Interface
 */
export interface AuditLogger {
  readonly logPath: string;
  
  log(event: Omit<AuditEvent, "ts" | "actionId">): Promise<string>;
  
  logOperation(
    operation: OperationType,
    options: {
      platform: Platform;
      transport: Transport;
      deviceId?: string;
      jobId?: string;
      dryRun?: boolean;
      notes?: string;
    }
  ): Promise<string>;
}

/**
 * JSONL Audit Logger
 * 
 * Schreibt Events als JSON Lines (eine Zeile pro Event).
 */
export class JsonlAuditLogger implements AuditLogger {
  constructor(public readonly logPath: string) {}

  /**
   * Factory mit Storage-Path
   */
  static create(storagePath: string): JsonlAuditLogger {
    const date = new Date().toISOString().split("T")[0];
    const logPath = join(storagePath, "audit", `usb-commander-${date}.jsonl`);
    return new JsonlAuditLogger(logPath);
  }

  async log(event: Omit<AuditEvent, "ts" | "actionId">): Promise<string> {
    const actionId = randomUUID();
    const fullEvent: AuditEvent = {
      ...event,
      ts: new Date().toISOString(),
      actionId,
    };

    await this.writeEvent(fullEvent);
    return actionId;
  }

  async logOperation(
    operation: OperationType,
    options: {
      platform: Platform;
      transport: Transport;
      deviceId?: string;
      jobId?: string;
      dryRun?: boolean;
      notes?: string;
    }
  ): Promise<string> {
    return this.log({
      platform: options.platform,
      transport: options.transport,
      operation,
      dryRun: options.dryRun ?? false,
      deviceId: options.deviceId,
      jobId: options.jobId,
      notes: options.notes,
    });
  }

  private async writeEvent(event: AuditEvent): Promise<void> {
    await mkdir(dirname(this.logPath), { recursive: true });
    const line = JSON.stringify(event) + "\n";
    await appendFile(this.logPath, line, "utf-8");
  }
}

/**
 * Null Logger (für Tests oder wenn deaktiviert)
 */
export class NullAuditLogger implements AuditLogger {
  readonly logPath = "/dev/null";
  
  async log(): Promise<string> {
    return randomUUID();
  }
  
  async logOperation(): Promise<string> {
    return randomUUID();
  }
}

/**
 * Console Logger (für Development)
 */
export class ConsoleAuditLogger implements AuditLogger {
  readonly logPath = "console";
  
  async log(event: Omit<AuditEvent, "ts" | "actionId">): Promise<string> {
    const actionId = randomUUID().substring(0, 8);
    console.log(`[AUDIT ${actionId}]`, JSON.stringify(event, null, 2));
    return actionId;
  }
  
  async logOperation(
    operation: OperationType,
    options: {
      platform: Platform;
      transport: Transport;
      deviceId?: string;
      dryRun?: boolean;
    }
  ): Promise<string> {
    return this.log({ operation, ...options, dryRun: options.dryRun ?? false });
  }
}
