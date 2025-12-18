import * as vscode from 'vscode';
import { ExecutionPlan } from '../core/types';
import { VsCodeTerminalRunner } from './terminal-runner';

export interface DeviceOperation {
  devicePath: string;
  deviceName: string;
  plan: ExecutionPlan;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  error?: string;
  startTime?: Date;
  endTime?: Date;
}

export interface MultiDeviceResult {
  total: number;
  successful: number;
  failed: number;
  cancelled: number;
  operations: DeviceOperation[];
}

export class MultiDeviceExecutor {
  private operations: Map<string, DeviceOperation> = new Map();
  private maxConcurrent: number = 3;
  private runningCount: number = 0;

  constructor(
    private terminalRunner: VsCodeTerminalRunner,
    private context: vscode.ExtensionContext
  ) {}

  /**
   * Execute plans on multiple devices in parallel
   */
  async executeMultiple(
    operations: Omit<DeviceOperation, 'status' | 'progress' | 'startTime' | 'endTime'>[]
  ): Promise<MultiDeviceResult> {
    
    // Initialize operations
    this.operations.clear();
    operations.forEach((op, idx) => {
      const fullOp: DeviceOperation = {
        ...op,
        status: 'pending',
        progress: 0
      };
      this.operations.set(`op_${idx}`, fullOp);
    });

    // Show confirmation
    const confirm = await vscode.window.showWarningMessage(
      `Flash ${operations.length} devices simultaneously?\n\n` +
      operations.map(op => `• ${op.deviceName}`).join('\n'),
      { modal: true },
      'Start'
    );

    if (confirm !== 'Start') {
      return this.getCancelledResult();
    }

    // Execute with progress
    return await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: `Flashing ${operations.length} devices...`,
      cancellable: true
    }, async (progress, token) => {
      
      const queue = Array.from(this.operations.keys());
      const running: Promise<void>[] = [];

      // Progress update interval
      const progressInterval = setInterval(() => {
        const completed = Array.from(this.operations.values())
          .filter(op => op.status === 'completed' || op.status === 'failed').length;
        const avgProgress = Array.from(this.operations.values())
          .reduce((sum, op) => sum + op.progress, 0) / this.operations.size;
        
        progress.report({
          message: `${completed}/${this.operations.size} completed`,
          increment: avgProgress / this.operations.size
        });
      }, 1000);

      // Handle cancellation
      token.onCancellationRequested(() => {
        Array.from(this.operations.values())
          .filter(op => op.status === 'pending' || op.status === 'running')
          .forEach(op => op.status = 'cancelled');
      });

      // Process queue
      while (queue.length > 0 || running.length > 0) {
        // Start new operations if slots available
        while (queue.length > 0 && this.runningCount < this.maxConcurrent && !token.isCancellationRequested) {
          const opId = queue.shift()!;
          const operation = this.operations.get(opId)!;
          
          operation.status = 'running';
          operation.startTime = new Date();
          this.runningCount++;

          const promise = this.executeOperation(operation, progress)
            .finally(() => {
              this.runningCount--;
              operation.endTime = new Date();
            });
          
          running.push(promise);
        }

        // Wait for at least one to complete
        if (running.length > 0) {
          await Promise.race(running);
          // Remove completed promises
          const stillRunning = running.filter(p => {
            let settled = false;
            p.then(() => settled = true).catch(() => settled = true);
            return !settled;
          });
          running.length = 0;
          running.push(...stillRunning);
        }
      }

      clearInterval(progressInterval);
      return this.getResult();
    });
  }

  private async executeOperation(
    operation: DeviceOperation,
    progress: vscode.Progress<{ message?: string; increment?: number }>
  ): Promise<void> {
    try {
      // Execute each step in the plan
      for (const step of operation.plan.steps) {
        if (operation.status === 'cancelled') {
          return;
        }

        // Execute command via terminal runner (simplified)
        await this.terminalRunner.run(
          `Flash ${operation.deviceName}`,
          [step.command || ''],
          { deviceId: operation.devicePath }
        );

        operation.progress = (operation.plan.steps.indexOf(step) + 1) / operation.plan.steps.length * 100;
      }

      operation.status = 'completed';
      operation.progress = 100;
    } catch (error) {
      operation.status = 'failed';
      operation.error = String(error);
    }
  }

  private getResult(): MultiDeviceResult {
    const operations = Array.from(this.operations.values());
    return {
      total: operations.length,
      successful: operations.filter(op => op.status === 'completed').length,
      failed: operations.filter(op => op.status === 'failed').length,
      cancelled: operations.filter(op => op.status === 'cancelled').length,
      operations
    };
  }

  private getCancelledResult(): MultiDeviceResult {
    return {
      total: 0,
      successful: 0,
      failed: 0,
      cancelled: this.operations.size,
      operations: Array.from(this.operations.values())
    };
  }

  /**
   * Show multi-device results UI
   */
  async showResults(result: MultiDeviceResult): Promise<void> {
    const summary = `
Multi-Device Operation Complete
================================
Total Devices: ${result.total}
✓ Successful: ${result.successful}
✗ Failed: ${result.failed}
⊘ Cancelled: ${result.cancelled}

Details:
${result.operations.map(op => {
  const icon = op.status === 'completed' ? '✓' : op.status === 'failed' ? '✗' : '⊘';
  const duration = op.startTime && op.endTime 
    ? `${((op.endTime.getTime() - op.startTime.getTime()) / 1000).toFixed(1)}s`
    : '-';
  return `${icon} ${op.deviceName} (${duration})${op.error ? '\n  Error: ' + op.error : ''}`;
}).join('\n')}
    `.trim();

    if (result.failed > 0) {
      vscode.window.showErrorMessage(`${result.failed} device(s) failed. See output for details.`);
    } else if (result.successful === result.total) {
      vscode.window.showInformationMessage(`All ${result.total} device(s) completed successfully!`);
    }

    // Show detailed output
    const channel = vscode.window.createOutputChannel('USB Commander - Multi-Device');
    channel.appendLine(summary);
    channel.show();
  }

  /**
   * Set maximum concurrent operations
   */
  setMaxConcurrent(max: number): void {
    this.maxConcurrent = Math.max(1, Math.min(max, 10));
  }
}
