import * as crypto from 'crypto';
import * as fs from 'fs';
import * as vscode from 'vscode';

export type ChecksumAlgorithm = 'md5' | 'sha1' | 'sha256' | 'sha512';

export interface ChecksumResult {
  algorithm: ChecksumAlgorithm;
  hash: string;
  filePath: string;
  sizeBytes: number;
  duration: number;
}

export interface VerificationResult {
  verified: boolean;
  expected: string;
  actual: string;
  algorithm: ChecksumAlgorithm;
  filePath: string;
}

export class ChecksumVerifier {
  
  /**
   * Calculate checksum for a file
   */
  async calculateChecksum(
    filePath: string,
    algorithm: ChecksumAlgorithm = 'sha256',
    progressCallback?: (percent: number, bytesProcessed: number) => void
  ): Promise<ChecksumResult> {
    
    return new Promise((resolve, reject) => {
      const startTime = Date.now();
      const hash = crypto.createHash(algorithm);
      const stream = fs.createReadStream(filePath);
      
      const stats = fs.statSync(filePath);
      const totalSize = stats.size;
      let processedSize = 0;

      stream.on('data', (chunk: string | Buffer) => {
        hash.update(chunk);
        processedSize += chunk.length;
        
        if (progressCallback) {
          const percent = Math.round((processedSize / totalSize) * 100);
          progressCallback(percent, processedSize);
        }
      });

      stream.on('end', () => {
        const digest = hash.digest('hex');
        const duration = Date.now() - startTime;
        
        resolve({
          algorithm,
          hash: digest,
          filePath,
          sizeBytes: totalSize,
          duration
        });
      });

      stream.on('error', (error) => {
        reject(error);
      });
    });
  }

  /**
   * Verify a file against an expected checksum
   */
  async verifyChecksum(
    filePath: string,
    expectedHash: string,
    algorithm: ChecksumAlgorithm = 'sha256'
  ): Promise<VerificationResult> {
    
    const result = await this.calculateChecksum(filePath, algorithm);
    
    const normalizedExpected = expectedHash.toLowerCase().trim();
    const normalizedActual = result.hash.toLowerCase().trim();
    
    return {
      verified: normalizedExpected === normalizedActual,
      expected: normalizedExpected,
      actual: normalizedActual,
      algorithm,
      filePath
    };
  }

  /**
   * Calculate checksum with VS Code progress UI
   */
  async calculateWithProgress(
    filePath: string,
    algorithm: ChecksumAlgorithm = 'sha256'
  ): Promise<ChecksumResult> {
    
    return await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: `Calculating ${algorithm.toUpperCase()} checksum...`,
      cancellable: false
    }, async (progress) => {
      
      return this.calculateChecksum(filePath, algorithm, (percent, bytes) => {
        progress.report({
          message: `${percent}% (${(bytes / 1024 / 1024).toFixed(1)} MB)`,
          increment: 1
        });
      });
    });
  }

  /**
   * Verify with VS Code progress and show result
   */
  async verifyWithUI(
    filePath: string,
    expectedHash: string,
    algorithm: ChecksumAlgorithm = 'sha256'
  ): Promise<VerificationResult> {
    
    const result = await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: `Verifying ${algorithm.toUpperCase()} checksum...`,
      cancellable: false
    }, async (progress) => {
      
      const checksumResult = await this.calculateChecksum(filePath, algorithm, (percent) => {
        progress.report({ message: `${percent}%`, increment: 1 });
      });
      
      const normalizedExpected = expectedHash.toLowerCase().trim();
      const normalizedActual = checksumResult.hash.toLowerCase().trim();
      
      return {
        verified: normalizedExpected === normalizedActual,
        expected: normalizedExpected,
        actual: normalizedActual,
        algorithm,
        filePath
      };
    });

    // Show result
    if (result.verified) {
      vscode.window.showInformationMessage(
        `✓ Checksum verified (${algorithm.toUpperCase()})`
      );
    } else {
      vscode.window.showErrorMessage(
        `✗ Checksum mismatch!\n\nExpected: ${result.expected}\nActual: ${result.actual}`
      );
    }

    return result;
  }

  /**
   * Parse checksum from common file formats (*.md5, *.sha256, etc.)
   */
  parseChecksumFile(content: string): { hash: string; filename?: string } | null {
    // Format 1: "hash  filename" (GNU coreutils)
    let match = content.match(/^([a-f0-9]+)\s+[\*\s]?(.+)$/im);
    if (match) {
      return { hash: match[1], filename: match[2].trim() };
    }

    // Format 2: "hash" (just the hash)
    match = content.match(/^([a-f0-9]+)$/im);
    if (match) {
      return { hash: match[1] };
    }

    return null;
  }

  /**
   * Interactive checksum verification UI
   */
  async interactiveVerification(filePath: string): Promise<void> {
    // Ask for expected checksum
    const expectedHash = await vscode.window.showInputBox({
      prompt: 'Enter expected checksum (or path to checksum file)',
      placeHolder: 'SHA256, MD5, or file path',
      ignoreFocusOut: true
    });

    if (!expectedHash) {
      return;
    }

    // Check if it's a file path
    let hashValue = expectedHash.trim();
    if (fs.existsSync(expectedHash)) {
      const content = fs.readFileSync(expectedHash, 'utf-8');
      const parsed = this.parseChecksumFile(content);
      if (parsed) {
        hashValue = parsed.hash;
      } else {
        vscode.window.showErrorMessage('Could not parse checksum file');
        return;
      }
    }

    // Detect algorithm based on hash length
    let algorithm: ChecksumAlgorithm = 'sha256';
    const cleanHash = hashValue.replace(/[^a-f0-9]/gi, '');
    
    if (cleanHash.length === 32) {
      algorithm = 'md5';
    } else if (cleanHash.length === 40) {
      algorithm = 'sha1';
    } else if (cleanHash.length === 64) {
      algorithm = 'sha256';
    } else if (cleanHash.length === 128) {
      algorithm = 'sha512';
    } else {
      const selected = await vscode.window.showQuickPick(
        ['md5', 'sha1', 'sha256', 'sha512'],
        { placeHolder: 'Select checksum algorithm' }
      );
      if (selected) {
        algorithm = selected as ChecksumAlgorithm;
      } else {
        return;
      }
    }

    // Verify
    await this.verifyWithUI(filePath, cleanHash, algorithm);
  }

  /**
   * Generate checksum file (e.g., ubuntu.iso.sha256)
   */
  async generateChecksumFile(
    filePath: string,
    algorithm: ChecksumAlgorithm = 'sha256'
  ): Promise<string> {
    
    const result = await this.calculateWithProgress(filePath, algorithm);
    const fileName = path.basename(filePath);
    const checksumFileName = `${filePath}.${algorithm}`;
    
    // GNU coreutils format
    const content = `${result.hash}  ${fileName}\n`;
    fs.writeFileSync(checksumFileName, content, 'utf-8');
    
    vscode.window.showInformationMessage(
      `Checksum file created: ${path.basename(checksumFileName)}`
    );
    
    return checksumFileName;
  }

  /**
   * Copy checksum to clipboard
   */
  async copyToClipboard(filePath: string, algorithm: ChecksumAlgorithm = 'sha256'): Promise<void> {
    const result = await this.calculateWithProgress(filePath, algorithm);
    await vscode.env.clipboard.writeText(result.hash);
    vscode.window.showInformationMessage(
      `${algorithm.toUpperCase()} checksum copied to clipboard`
    );
  }
}

import * as path from 'path';
