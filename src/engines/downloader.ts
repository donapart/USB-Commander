/**
 * USB Commander – Downloader Engine
 * 
 * ISO-Download mit Progress, Resume und Checksum-Verifikation.
 */

import { createWriteStream, existsSync, statSync } from "fs";
import { unlink, rename } from "fs/promises";
import { createHash } from "crypto";
import { pipeline } from "stream/promises";
import { join, basename } from "path";
import * as https from "https";
import * as http from "http";

/**
 * Download-Progress
 */
export interface DownloadProgress {
  percent: number;
  bytesDownloaded: number;
  bytesTotal: number;
  speed: string;
  eta: string;
}

/**
 * Download-Optionen
 */
export interface DownloadOptions {
  /** Zielverzeichnis */
  directory: string;
  /** Dateiname (optional, sonst aus URL) */
  filename?: string;
  /** Erwartete Checksumme */
  checksum?: string;
  /** Checksummen-Typ */
  checksumType?: "sha256" | "sha512" | "md5";
  /** Download fortsetzen */
  resume?: boolean;
  /** Timeout in ms */
  timeout?: number;
  /** Progress-Callback */
  onProgress?: (progress: DownloadProgress) => void;
}

/**
 * Download-Ergebnis
 */
export interface DownloadResult {
  success: boolean;
  filePath: string;
  bytesDownloaded: number;
  duration: number;
  checksumVerified?: boolean;
  error?: string;
}

/**
 * Downloader Engine
 */
export class DownloaderEngine {
  private abortController: AbortController | null = null;

  /**
   * Startet Download
   */
  async download(url: string, options: DownloadOptions): Promise<DownloadResult> {
    const startTime = Date.now();
    const filename = options.filename || this.extractFilename(url);
    const filePath = join(options.directory, filename);
    const tempPath = `${filePath}.download`;

    this.abortController = new AbortController();

    try {
      // Prüfe ob Datei bereits existiert und vollständig ist
      if (existsSync(filePath) && options.checksum) {
        const isValid = await this.verifyChecksum(filePath, options.checksum, options.checksumType || "sha256");
        if (isValid) {
          return {
            success: true,
            filePath,
            bytesDownloaded: 0,
            duration: Date.now() - startTime,
            checksumVerified: true,
          };
        }
      }

      // Resume-Support: Prüfe existierende Teil-Datei
      let startByte = 0;
      if (options.resume && existsSync(tempPath)) {
        startByte = statSync(tempPath).size;
      }

      // Download durchführen
      const bytesDownloaded = await this.performDownload(url, tempPath, startByte, options);

      // Temp-Datei umbenennen
      await rename(tempPath, filePath);

      // Checksum verifizieren
      let checksumVerified: boolean | undefined;
      if (options.checksum) {
        checksumVerified = await this.verifyChecksum(
          filePath, 
          options.checksum, 
          options.checksumType || "sha256"
        );
        
        if (!checksumVerified) {
          await unlink(filePath);
          return {
            success: false,
            filePath,
            bytesDownloaded,
            duration: Date.now() - startTime,
            checksumVerified: false,
            error: "Checksum verification failed",
          };
        }
      }

      return {
        success: true,
        filePath,
        bytesDownloaded,
        duration: Date.now() - startTime,
        checksumVerified,
      };
    } catch (error) {
      // Cleanup bei Fehler
      if (existsSync(tempPath)) {
        await unlink(tempPath).catch(() => {});
      }

      return {
        success: false,
        filePath,
        bytesDownloaded: 0,
        duration: Date.now() - startTime,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      this.abortController = null;
    }
  }

  /**
   * Bricht laufenden Download ab
   */
  abort(): void {
    this.abortController?.abort();
  }

  /**
   * Verifiziert Checksum einer Datei
   */
  async verifyChecksum(
    filePath: string, 
    expectedChecksum: string, 
    algorithm: "sha256" | "sha512" | "md5"
  ): Promise<boolean> {
    const { createReadStream } = await import("fs");
    const hash = createHash(algorithm);
    const stream = createReadStream(filePath);

    return new Promise((resolve, reject) => {
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("end", () => {
        const calculated = hash.digest("hex").toLowerCase();
        const expected = expectedChecksum.toLowerCase();
        resolve(calculated === expected);
      });
      stream.on("error", reject);
    });
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private async performDownload(
    url: string,
    destPath: string,
    startByte: number,
    options: DownloadOptions
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      const protocol = url.startsWith("https") ? https : http;
      
      const requestOptions: http.RequestOptions = {
        timeout: options.timeout || 30000,
        headers: startByte > 0 ? { Range: `bytes=${startByte}-` } : {},
      };

      const request = protocol.get(url, requestOptions, (response) => {
        // Handle redirects
        if (response.statusCode === 301 || response.statusCode === 302) {
          const redirectUrl = response.headers.location;
          if (redirectUrl) {
            this.performDownload(redirectUrl, destPath, startByte, options)
              .then(resolve)
              .catch(reject);
            return;
          }
        }

        if (response.statusCode !== 200 && response.statusCode !== 206) {
          reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
          return;
        }

        const totalBytes = parseInt(response.headers["content-length"] || "0", 10) + startByte;
        let downloadedBytes = startByte;
        let lastProgressTime = Date.now();
        let lastProgressBytes = startByte;

        const file = createWriteStream(destPath, { flags: startByte > 0 ? "a" : "w" });

        response.on("data", (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          
          // Progress-Update (max alle 100ms)
          const now = Date.now();
          if (now - lastProgressTime >= 100 && options.onProgress) {
            const elapsed = (now - lastProgressTime) / 1000;
            const bytesPerSecond = (downloadedBytes - lastProgressBytes) / elapsed;
            const remainingBytes = totalBytes - downloadedBytes;
            const etaSeconds = bytesPerSecond > 0 ? remainingBytes / bytesPerSecond : 0;

            options.onProgress({
              percent: totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0,
              bytesDownloaded: downloadedBytes,
              bytesTotal: totalBytes,
              speed: this.formatSpeed(bytesPerSecond),
              eta: this.formatEta(etaSeconds),
            });

            lastProgressTime = now;
            lastProgressBytes = downloadedBytes;
          }
        });

        pipeline(response, file)
          .then(() => resolve(downloadedBytes - startByte))
          .catch(reject);
      });

      request.on("error", reject);
      request.on("timeout", () => {
        request.destroy();
        reject(new Error("Download timeout"));
      });

      // Abort handling
      if (this.abortController) {
        this.abortController.signal.addEventListener("abort", () => {
          request.destroy();
          reject(new Error("Download aborted"));
        });
      }
    });
  }

  private extractFilename(url: string): string {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    const name = basename(pathname);
    return name || "download.iso";
  }

  private formatSpeed(bytesPerSecond: number): string {
    if (bytesPerSecond >= 1024 * 1024) {
      return `${(bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`;
    }
    if (bytesPerSecond >= 1024) {
      return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
    }
    return `${Math.round(bytesPerSecond)} B/s`;
  }

  private formatEta(seconds: number): string {
    if (seconds < 60) return `${Math.round(seconds)}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  }
}
