/**
 * USB Commander – Job Tree Provider
 */

import * as vscode from "vscode";
import type { Job } from "../core/types";
import { formatBytes } from "../core/types";
import type { JobManager } from "../execution";

export class JobTreeProvider implements vscode.TreeDataProvider<JobItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<JobItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private jobManager: JobManager) {}

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: JobItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: JobItem): JobItem[] {
    if (element) {
      return this.getJobDetails(element.job);
    }

    const jobs = this.jobManager.getAll();
    
    if (jobs.length === 0) {
      const placeholder = new vscode.TreeItem("Keine Jobs");
      placeholder.iconPath = new vscode.ThemeIcon("info");
      return [placeholder as unknown as JobItem];
    }

    // Sortieren: Running > Queued > Rest (nach Datum)
    const sorted = [...jobs].sort((a, b) => {
      const statusOrder: Record<string, number> = {
        running: 0,
        queued: 1,
        succeeded: 2,
        failed: 3,
        canceled: 4,
      };
      const orderDiff = statusOrder[a.status] - statusOrder[b.status];
      if (orderDiff !== 0) return orderDiff;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    return sorted.map(j => new JobItem(j));
  }

  private getJobDetails(job: Job): JobItem[] {
    const items: JobItem[] = [];

    if (job.device) {
      items.push(new JobItem(job, "detail", `Device: ${job.device.label}`));
    }

    if (job.params.imagePath) {
      items.push(new JobItem(job, "detail", `Image: ${job.params.imagePath}`));
    }

    if (job.progress.bytesWritten !== undefined && job.progress.bytesTotal !== undefined) {
      items.push(new JobItem(job, "detail", 
        `Progress: ${formatBytes(job.progress.bytesWritten)} / ${formatBytes(job.progress.bytesTotal)}`
      ));
    }

    if (job.progress.speed) {
      items.push(new JobItem(job, "detail", `Speed: ${job.progress.speed}`));
    }

    if (job.progress.eta) {
      items.push(new JobItem(job, "detail", `ETA: ${job.progress.eta}`));
    }

    if (job.error) {
      items.push(new JobItem(job, "error", `Error: ${job.error.message}`));
      if (job.error.suggestion) {
        items.push(new JobItem(job, "detail", `Hinweis: ${job.error.suggestion}`));
      }
    }

    if (job.result) {
      items.push(new JobItem(job, "detail", `Ergebnis: ${job.result.message}`));
      if (job.result.duration) {
        items.push(new JobItem(job, "detail", `Dauer: ${Math.round(job.result.duration / 1000)}s`));
      }
    }

    return items;
  }
}

export class JobItem extends vscode.TreeItem {
  constructor(
    public readonly job: Job,
    public readonly itemType: "job" | "detail" | "error" = "job",
    customLabel?: string
  ) {
    super(
      customLabel || `${job.type} – ${job.status}`,
      itemType === "job" 
        ? vscode.TreeItemCollapsibleState.Collapsed 
        : vscode.TreeItemCollapsibleState.None
    );

    this.contextValue = itemType === "job" ? `job-${job.status}` : itemType;

    if (itemType === "job") {
      this.description = this.getDescription();
      this.iconPath = this.getIcon();
      this.tooltip = this.buildTooltip();
    } else if (itemType === "error") {
      this.iconPath = new vscode.ThemeIcon("error", new vscode.ThemeColor("editorError.foreground"));
    }
  }

  private getDescription(): string {
    if (this.job.status === "running") {
      return `${this.job.progress.percent}%`;
    }
    if (this.job.status === "queued") {
      return "wartend";
    }
    return "";
  }

  private getIcon(): vscode.ThemeIcon {
    switch (this.job.status) {
      case "running":
        return new vscode.ThemeIcon("sync~spin", new vscode.ThemeColor("charts.blue"));
      case "queued":
        return new vscode.ThemeIcon("clock");
      case "succeeded":
        return new vscode.ThemeIcon("check", new vscode.ThemeColor("charts.green"));
      case "failed":
        return new vscode.ThemeIcon("error", new vscode.ThemeColor("editorError.foreground"));
      case "canceled":
        return new vscode.ThemeIcon("circle-slash");
      default:
        return new vscode.ThemeIcon("question");
    }
  }

  private buildTooltip(): string {
    const lines = [
      `Type: ${this.job.type}`,
      `Status: ${this.job.status}`,
      `Created: ${this.job.createdAt.toLocaleString()}`,
    ];

    if (this.job.startedAt) {
      lines.push(`Started: ${this.job.startedAt.toLocaleString()}`);
    }

    if (this.job.completedAt) {
      lines.push(`Completed: ${this.job.completedAt.toLocaleString()}`);
    }

    return lines.join("\n");
  }
}
