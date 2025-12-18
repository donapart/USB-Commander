/**
 * USB Commander – Unified Core Types
 * 
 * Kombiniert das Beste aus USB Master (detailliertes Device-Modell) 
 * und USB Multitool (Job-System, Execution Plans).
 */

// =============================================================================
// PLATFORM & ENVIRONMENT
// =============================================================================

/** Unterstützte Betriebssysteme */
export type Platform = "windows" | "linux" | "macos";

/** Transport-Kontext (lokal vs. VS Code Remote) */
export type Transport = "local" | "remote";

/** Gefahrenstufe eines Devices */
export type DangerLevel = "safe" | "warning" | "blocked";

/** Bus-Typen */
export type BusType = 
  | "usb" 
  | "nvme" 
  | "sata" 
  | "scsi" 
  | "ata" 
  | "thunderbolt"
  | "firewire"
  | "unknown";

// =============================================================================
// USB DEVICE MODEL (Enhanced from USB Master)
// =============================================================================

/** Partition-Information */
export interface Partition {
  index: number;
  fsType?: string;
  sizeBytes?: number;
  label?: string;
  mountpoints: string[];
}

/**
 * Kanonisches USB-Device-Modell
 * 
 * Vereinheitlicht alle Plattformen mit reichhaltigen Metadaten.
 */
export interface UsbDevice {
  // Pflichtfelder
  id: string;
  platform: Platform;
  label: string;
  sizeBytes: number;
  devicePath: string;
  rawWritePath: string;
  danger: DangerLevel;
  dangerReasons: string[];

  // Optionale Felder
  vendor?: string;
  model?: string;
  serial?: string;
  isRemovable?: boolean;
  isSystemDisk?: boolean;
  busType?: BusType;
  logicalBlockSize?: number;
  partitions?: Partition[];
  
  /** OS-spezifische Rohdaten (für Debugging) */
  rawMetadata?: Record<string, unknown>;
}

// =============================================================================
// JOB SYSTEM (Enhanced from USB Multitool)
// =============================================================================

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

export type OperationType = 
  | "flash" 
  | "backup" 
  | "restore" 
  | "ventoy-install" 
  | "ventoy-copy" 
  | "wipe" 
  | "download" 
  | "qemu-test"
  | "health-check"
  | "verify";

export interface JobProgress {
  percent: number;
  bytesWritten?: number;
  bytesTotal?: number;
  speed?: string;
  eta?: string;
  currentStep?: string;
}

export interface Job {
  id: string;
  type: OperationType;
  status: JobStatus;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  progress: JobProgress;
  params: JobParams;
  result?: JobResult;
  error?: JobError;
  
  /** Verknüpftes Device */
  device?: UsbDevice;
  
  /** Ausführungsplan */
  plan?: ExecutionPlan;
  
  /** Cancellation-Token */
  cancellationToken?: AbortController;
}

export interface JobParams {
  // Target
  targetDevice?: UsbDevice;
  
  // Flash/Restore
  imagePath?: string;
  verify?: boolean;
  dryRun?: boolean;
  
  // Backup
  outputPath?: string;
  
  // Download
  url?: string;
  checksum?: string;
  checksumType?: "sha256" | "sha512" | "md5";
  
  // Ventoy
  ventoyVersion?: string;
  
  // General
  label?: string;
  ejectAfter?: boolean;
}

export interface JobResult {
  success: boolean;
  message: string;
  duration?: number;
  bytesProcessed?: number;
  verificationPassed?: boolean;
  outputPath?: string;
}

export interface JobError {
  code: string;
  message: string;
  details?: string;
  recoverable: boolean;
  suggestion?: string;
}

// =============================================================================
// EXECUTION PLAN
// =============================================================================

export interface ExecutionStep {
  order: number;
  action: string;
  description: string;
  target?: string;
  destructive: boolean;
  estimatedDuration?: string;
  command?: string;
}

export interface ExecutionPlan {
  operation: OperationType;
  device: UsbDevice;
  imagePath?: string;
  steps: ExecutionStep[];
  warnings: string[];
  totalEstimatedTime?: string;
  requiresElevation: boolean;
}

// =============================================================================
// SAFETY & CONFIRMATION
// =============================================================================

export interface SafetyCheckResult {
  blocked: boolean;
  reasons: string[];
  hasWarnings: boolean;
  details: {
    isSystemDisk: boolean;
    isUsb: boolean;
    hasOsPartitions: boolean;
    sizeValid: boolean;
    serialKnown: boolean;
  };
}

export interface ConfirmationRequest {
  title: string;
  message: string;
  device: UsbDevice;
  operation: OperationType;
  plan: ExecutionPlan;
  confirmText: string;
  inputPrompt: string;
}

export interface ConfirmationResult {
  confirmed: boolean;
  userInput?: string;
  timestamp: Date;
}

// =============================================================================
// SAFETY CONFIG
// =============================================================================

export interface SafetyConfig {
  maxSizeBytes: number;
  warnBelowSizeBytes: number;
  warnAboveSizeBytes: number;
  blockedBusTypes: BusType[];
}

export const DEFAULT_SAFETY_CONFIG: SafetyConfig = {
  maxSizeBytes: 2 * 1024 * 1024 * 1024 * 1024,   // 2 TB
  warnBelowSizeBytes: 1 * 1024 * 1024 * 1024,     // 1 GB
  warnAboveSizeBytes: 512 * 1024 * 1024 * 1024,   // 512 GB
  blockedBusTypes: ["nvme", "sata", "ata"],
};

// =============================================================================
// AUDIT LOGGING
// =============================================================================

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface AuditEvent {
  ts: string;
  actionId: string;
  platform: Platform;
  transport: Transport;
  operation?: OperationType;
  commandLine?: string;
  dryRun: boolean;
  jobId?: string;
  deviceId?: string;
  profileName?: string;
  exitCode?: number;
  notes?: string;
  dangerReasons?: string[];
}

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  category: string;
  message: string;
  jobId?: string;
  operation?: OperationType;
  deviceId?: string;
  durationMs?: number;
  metadata?: Record<string, unknown>;
}

// =============================================================================
// PROFILE SYSTEM
// =============================================================================

export interface ProfileSource {
  type: "local" | "download";
  path: string;
  checksum?: string;
  checksumType?: "sha256" | "sha512" | "md5";
  cacheKey?: string;
}

export interface ProfileTarget {
  minSizeGb: number;
  maxSizeGb?: number;
  preferFs?: string;
}

export type ProfileStepType = "flash" | "inject" | "verify" | "script";

export interface ProfileStep {
  type: ProfileStepType;
  config?: Record<string, unknown>;
}

export interface Profile {
  name: string;
  description?: string;
  source: ProfileSource;
  target: ProfileTarget;
  steps: ProfileStep[];
  confirmText?: string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

// =============================================================================
// UTILITIES
// =============================================================================

/** Format Bytes für Menschen lesbar */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let unitIndex = 0;
  let size = bytes;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }

  return `${size.toFixed(unitIndex > 0 ? 1 : 0)} ${units[unitIndex]}`;
}

/** Generiert Confirm-Text für Device */
export function generateConfirmText(device: UsbDevice): string {
  const identifier = device.platform === "windows"
    ? `Disk ${device.id.split("-")[0]}`
    : device.devicePath;
  
  return `ERASE ${identifier}`;
}

/** Erkennt aktuelle Plattform */
export function detectPlatform(): Platform {
  switch (process.platform) {
    case "win32": return "windows";
    case "darwin": return "macos";
    case "linux": return "linux";
    default: throw new Error(`Unsupported platform: ${process.platform}`);
  }
}
