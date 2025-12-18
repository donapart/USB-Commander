/**
 * USB Commander – Progress Parser
 * 
 * Parst dd/pv/rsync Output für Live-Progress.
 */

import type { ProgressInfo } from "./terminal-runner";

/**
 * Progress Parser
 */
export class ProgressParser {
  /**
   * Parst dd status=progress Output
   * Format: "12345678 bytes (12 MB, 12 MiB) copied, 1.23 s, 10.0 MB/s"
   */
  parseDdProgress(line: string): ProgressInfo | null {
    // dd progress format
    const ddMatch = line.match(/(\d+)\s+bytes.*copied.*,\s*([\d.]+\s*[kMG]?B\/s)/i);
    
    if (ddMatch) {
      const bytes = parseInt(ddMatch[1]);
      const speed = ddMatch[2];
      
      return {
        bytes,
        speed,
      };
    }

    return null;
  }

  /**
   * Parst pv Output
   * Format: "12.3MiB 0:00:12 [1.02MiB/s] [=>      ] 45% ETA 0:00:15"
   */
  parsePvProgress(line: string): ProgressInfo | null {
    const pvMatch = line.match(/(\d+)%.*ETA\s+([\d:]+).*\[([\d.]+[kMG]?iB\/s)\]/i);
    
    if (pvMatch) {
      const percent = parseInt(pvMatch[1]);
      const eta = pvMatch[2];
      const speed = pvMatch[3];
      
      return {
        percent,
        eta,
        speed,
      };
    }

    return null;
  }

  /**
   * Parst rsync Output
   * Format: "12,345,678  45%   10.23MB/s    0:00:12"
   */
  parseRsyncProgress(line: string): ProgressInfo | null {
    const rsyncMatch = line.match(/(\d+)%\s+([\d.]+[kMG]?B\/s)\s+([\d:]+)/);
    
    if (rsyncMatch) {
      const percent = parseInt(rsyncMatch[1]);
      const speed = rsyncMatch[2];
      const eta = rsyncMatch[3];
      
      return {
        percent,
        speed,
        eta,
      };
    }

    return null;
  }

  /**
   * Universeller Parser – versucht alle Formate
   */
  parse(line: string): ProgressInfo | null {
    return (
      this.parseDdProgress(line) ||
      this.parsePvProgress(line) ||
      this.parseRsyncProgress(line)
    );
  }

  /**
   * Berechnet Prozent aus Bytes (wenn Total bekannt)
   */
  calculatePercent(bytes: number, totalBytes: number): ProgressInfo {
    const percent = Math.floor((bytes / totalBytes) * 100);
    
    return {
      bytes,
      totalBytes,
      percent,
    };
  }
}
