/**
 * USB Commander – Job Manager
 * 
 * Verwaltet asynchrone Operationen mit Progress-Tracking und Cancellation.
 */

import { EventEmitter } from "events";
import { randomUUID } from "crypto";
import type { 
  Job, 
  JobStatus, 
  JobProgress, 
  JobParams, 
  JobResult, 
  JobError,
  OperationType,
  UsbDevice,
  ExecutionPlan
} from "../core/types";

/**
 * Job Events
 */
export interface JobEvents {
  created: (job: Job) => void;
  started: (job: Job) => void;
  progress: (job: Job, progress: JobProgress) => void;
  completed: (job: Job, result: JobResult) => void;
  failed: (job: Job, error: JobError) => void;
  canceled: (job: Job) => void;
}

/**
 * Job Manager
 * 
 * - Erstellt und verwaltet Jobs
 * - Emittiert Events für UI-Updates
 * - Unterstützt Cancellation
 */
export class JobManager extends EventEmitter {
  private jobs = new Map<string, Job>();
  private runningJob: Job | null = null;

  constructor() {
    super();
  }

  /**
   * Alle Jobs
   */
  getAll(): Job[] {
    return Array.from(this.jobs.values());
  }

  /**
   * Job by ID
   */
  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  /**
   * Aktiver Job
   */
  getRunning(): Job | null {
    return this.runningJob;
  }

  /**
   * Erstellt einen neuen Job
   */
  create(
    type: OperationType,
    params: JobParams,
    device?: UsbDevice,
    plan?: ExecutionPlan
  ): Job {
    const job: Job = {
      id: randomUUID(),
      type,
      status: "queued",
      createdAt: new Date(),
      progress: { percent: 0 },
      params,
      device,
      plan,
      cancellationToken: new AbortController(),
    };

    this.jobs.set(job.id, job);
    this.emit("created", job);
    return job;
  }

  /**
   * Startet einen Job
   */
  start(id: string): void {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`Job ${id} not found`);
    if (job.status !== "queued") throw new Error(`Job ${id} is not queued`);

    if (this.runningJob) {
      throw new Error("Another job is already running");
    }

    job.status = "running";
    job.startedAt = new Date();
    this.runningJob = job;
    this.emit("started", job);
  }

  /**
   * Aktualisiert Progress
   */
  updateProgress(id: string, progress: Partial<JobProgress>): void {
    const job = this.jobs.get(id);
    if (!job) return;

    job.progress = { ...job.progress, ...progress };
    this.emit("progress", job, job.progress);
  }

  /**
   * Markiert Job als erfolgreich
   */
  complete(id: string, result: JobResult): void {
    const job = this.jobs.get(id);
    if (!job) return;

    job.status = "succeeded";
    job.completedAt = new Date();
    job.result = result;
    job.progress.percent = 100;

    if (this.runningJob?.id === id) {
      this.runningJob = null;
    }

    this.emit("completed", job, result);
  }

  /**
   * Markiert Job als fehlgeschlagen
   */
  fail(id: string, error: JobError): void {
    const job = this.jobs.get(id);
    if (!job) return;

    job.status = "failed";
    job.completedAt = new Date();
    job.error = error;

    if (this.runningJob?.id === id) {
      this.runningJob = null;
    }

    this.emit("failed", job, error);
  }

  /**
   * Bricht Job ab
   */
  cancel(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    if (job.status !== "queued" && job.status !== "running") return;

    job.cancellationToken?.abort();
    job.status = "canceled";
    job.completedAt = new Date();

    if (this.runningJob?.id === id) {
      this.runningJob = null;
    }

    this.emit("canceled", job);
  }

  /**
   * Entfernt abgeschlossene Jobs
   */
  cleanup(maxAge?: number): void {
    const now = Date.now();
    const maxAgeMs = maxAge ?? 24 * 60 * 60 * 1000; // 24h default

    for (const [id, job] of this.jobs) {
      if (job.status === "running" || job.status === "queued") continue;
      if (job.completedAt && now - job.completedAt.getTime() > maxAgeMs) {
        this.jobs.delete(id);
      }
    }
  }

  /**
   * Berechnet Dauer
   */
  getDuration(job: Job): number | undefined {
    if (!job.startedAt) return undefined;
    const end = job.completedAt ?? new Date();
    return end.getTime() - job.startedAt.getTime();
  }
}

/** Singleton */
export const jobManager = new JobManager();
