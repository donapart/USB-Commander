import * as vscode from 'vscode';
import * as os from 'os';

export interface TelemetryEvent {
  name: string;
  properties?: Record<string, string | number | boolean>;
  timestamp: Date;
}

export class TelemetryManager {
  private enabled: boolean = false;
  private events: TelemetryEvent[] = [];
  private sessionId: string;
  private readonly MAX_EVENTS = 1000;

  constructor(private context: vscode.ExtensionContext) {
    this.sessionId = this.generateSessionId();
    this.loadSettings();
  }

  private generateSessionId(): string {
    return `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private loadSettings(): void {
    const config = vscode.workspace.getConfiguration('usbCommander.telemetry');
    this.enabled = config.get('enabled', false);
  }

  /**
   * Show opt-in dialog on first use
   */
  async showOptInDialog(): Promise<void> {
    const hasShownOptIn = this.context.globalState.get('telemetry.hasShownOptIn', false);
    
    if (hasShownOptIn) {
      return;
    }

    const message = `
USB Commander can collect anonymous usage statistics to help improve the extension.

Data collected:
• Command usage (e.g., "flash", "scan")
• Performance metrics (execution time)
• Error types (no personal data)
• OS and VS Code version

Data NOT collected:
• File paths or names
• Device identifiers
• Personal information
• Actual file contents

Would you like to enable telemetry?
    `.trim();

    const choice = await vscode.window.showInformationMessage(
      message,
      { modal: true },
      'Enable',
      'Disable',
      'Learn More'
    );

    if (choice === 'Learn More') {
      vscode.env.openExternal(vscode.Uri.parse('https://github.com/usb-commander/usb-commander#telemetry'));
      return this.showOptInDialog(); // Show again after Learn More
    }

    const enable = choice === 'Enable';
    await this.setEnabled(enable);
    
    await this.context.globalState.update('telemetry.hasShownOptIn', true);
  }

  /**
   * Enable or disable telemetry
   */
  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    
    const config = vscode.workspace.getConfiguration('usbCommander.telemetry');
    await config.update('enabled', enabled, vscode.ConfigurationTarget.Global);
    
    if (enabled) {
      this.trackEvent('telemetry.enabled');
    } else {
      this.trackEvent('telemetry.disabled');
      this.events = []; // Clear events when disabled
    }
  }

  /**
   * Track an event
   */
  trackEvent(name: string, properties?: Record<string, string | number | boolean>): void {
    if (!this.enabled) {
      return;
    }

    const event: TelemetryEvent = {
      name,
      properties: {
        ...properties,
        sessionId: this.sessionId,
        timestamp: Date.now(),
        os: os.platform(),
        arch: os.arch(),
        vscodeVersion: vscode.version
      },
      timestamp: new Date()
    };

    this.events.push(event);
    
    // Limit event buffer
    if (this.events.length > this.MAX_EVENTS) {
      this.events = this.events.slice(-this.MAX_EVENTS);
    }

    // In a real implementation, you would send this to a telemetry service
    // For now, just log to output channel
    this.logEvent(event);
  }

  /**
   * Track command execution
   */
  trackCommand(command: string, duration?: number, success: boolean = true): void {
    this.trackEvent('command.executed', {
      command,
      duration: duration || 0,
      success
    });
  }

  /**
   * Track errors
   */
  trackError(error: Error, context?: string): void {
    this.trackEvent('error.occurred', {
      errorType: error.name,
      errorMessage: error.message.substring(0, 200), // Limit message length
      context: context || 'unknown'
    });
  }

  /**
   * Track performance metrics
   */
  trackPerformance(operation: string, duration: number, bytesProcessed?: number): void {
    this.trackEvent('performance.metric', {
      operation,
      duration,
      bytesProcessed: bytesProcessed || 0,
      throughput: bytesProcessed ? Math.round(bytesProcessed / duration) : 0
    });
  }

  /**
   * Get telemetry statistics
   */
  getStatistics(): any {
    if (!this.enabled) {
      return null;
    }

    const commandCounts: Record<string, number> = {};
    const errorCounts: Record<string, number> = {};
    let totalCommands = 0;
    let totalErrors = 0;

    for (const event of this.events) {
      if (event.name === 'command.executed') {
        totalCommands++;
        const cmd = event.properties?.command as string;
        commandCounts[cmd] = (commandCounts[cmd] || 0) + 1;
      } else if (event.name === 'error.occurred') {
        totalErrors++;
        const type = event.properties?.errorType as string;
        errorCounts[type] = (errorCounts[type] || 0) + 1;
      }
    }

    return {
      sessionId: this.sessionId,
      totalEvents: this.events.length,
      totalCommands,
      totalErrors,
      commandCounts,
      errorCounts,
      os: os.platform(),
      arch: os.arch(),
      vscodeVersion: vscode.version
    };
  }

  /**
   * Show telemetry dashboard
   */
  async showDashboard(): Promise<void> {
    const stats = this.getStatistics();
    
    if (!stats) {
      vscode.window.showInformationMessage('Telemetry is disabled. Enable it in settings to see statistics.');
      return;
    }

    const message = `
Telemetry Statistics
===================
Session ID: ${stats.sessionId}
Total Events: ${stats.totalEvents}
Total Commands: ${stats.totalCommands}
Total Errors: ${stats.totalErrors}

Top Commands:
${Object.entries(stats.commandCounts)
  .sort(([, a], [, b]) => (b as number) - (a as number))
  .slice(0, 5)
  .map(([cmd, count]) => `  ${cmd}: ${count}`)
  .join('\n')}

System Info:
  OS: ${stats.os}
  Architecture: ${stats.arch}
  VS Code: ${stats.vscodeVersion}
    `.trim();

    const action = await vscode.window.showInformationMessage(
      message,
      'Export Data',
      'Clear Data',
      'Disable Telemetry'
    );

    if (action === 'Export Data') {
      await this.exportData();
    } else if (action === 'Clear Data') {
      this.events = [];
      vscode.window.showInformationMessage('Telemetry data cleared');
    } else if (action === 'Disable Telemetry') {
      await this.setEnabled(false);
      vscode.window.showInformationMessage('Telemetry disabled');
    }
  }

  /**
   * Export telemetry data to JSON file
   */
  private async exportData(): Promise<void> {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`usb-commander-telemetry-${Date.now()}.json`),
      filters: { 'JSON': ['json'] }
    });

    if (uri) {
      const data = {
        statistics: this.getStatistics(),
        events: this.events
      };
      const content = JSON.stringify(data, null, 2);
      await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf-8'));
      vscode.window.showInformationMessage(`Telemetry data exported to ${uri.fsPath}`);
    }
  }

  /**
   * Log event to output channel (for debugging)
   */
  private logEvent(event: TelemetryEvent): void {
    // In production, you would send this to a real telemetry service
    // For now, just keep it in memory
    console.log('[Telemetry]', event.name, event.properties);
  }

  /**
   * Clean up on extension deactivation
   */
  dispose(): void {
    // In a real implementation, flush remaining events to telemetry service
    this.events = [];
  }
}
