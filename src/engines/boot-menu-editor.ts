import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface BootMenuEntry {
  id: string;
  label: string;
  kernel?: string;
  initrd?: string;
  options?: string;
  iso?: string;
  type: 'linux' | 'iso' | 'chainload' | 'custom';
}

export interface BootMenuConfig {
  type: 'grub' | 'syslinux';
  filePath: string;
  timeout?: number;
  defaultEntry?: string;
  entries: BootMenuEntry[];
}

export class BootMenuEditor {
  
  /**
   * Detect boot menu configuration on a device
   */
  async detectBootMenu(mountPoint: string): Promise<BootMenuConfig | null> {
    // Check for GRUB
    const grubPaths = [
      path.join(mountPoint, 'boot', 'grub', 'grub.cfg'),
      path.join(mountPoint, 'grub', 'grub.cfg'),
      path.join(mountPoint, 'EFI', 'BOOT', 'grub.cfg')
    ];

    for (const grubPath of grubPaths) {
      if (fs.existsSync(grubPath)) {
        return this.parseGrubConfig(grubPath);
      }
    }

    // Check for Syslinux
    const syslinuxPaths = [
      path.join(mountPoint, 'syslinux', 'syslinux.cfg'),
      path.join(mountPoint, 'boot', 'syslinux', 'syslinux.cfg'),
      path.join(mountPoint, 'isolinux', 'isolinux.cfg')
    ];

    for (const syslinuxPath of syslinuxPaths) {
      if (fs.existsSync(syslinuxPath)) {
        return this.parseSyslinuxConfig(syslinuxPath);
      }
    }

    return null;
  }

  /**
   * Parse GRUB configuration
   */
  private parseGrubConfig(filePath: string): BootMenuConfig {
    const content = fs.readFileSync(filePath, 'utf-8');
    const entries: BootMenuEntry[] = [];
    
    // Parse menuentry blocks
    const menuEntryRegex = /menuentry\s+['"]([^'"]+)['"]\s*{([^}]*)}/gs;
    let match;
    let idx = 0;

    while ((match = menuEntryRegex.exec(content)) !== null) {
      const label = match[1];
      const body = match[2];

      // Extract kernel/initrd/options
      const kernelMatch = body.match(/linux(?:16|efi)?\s+([^\s]+)\s*(.*)/);
      const initrdMatch = body.match(/initrd(?:16|efi)?\s+([^\s]+)/);
      const isoMatch = body.match(/loopback\s+loop\s+([^\s]+)/);

      entries.push({
        id: `entry_${idx++}`,
        label,
        kernel: kernelMatch ? kernelMatch[1] : undefined,
        initrd: initrdMatch ? initrdMatch[1] : undefined,
        options: kernelMatch ? kernelMatch[2].trim() : undefined,
        iso: isoMatch ? isoMatch[1] : undefined,
        type: isoMatch ? 'iso' : 'linux'
      });
    }

    // Parse timeout
    const timeoutMatch = content.match(/set\s+timeout=(\d+)/);
    const timeout = timeoutMatch ? parseInt(timeoutMatch[1]) : undefined;

    // Parse default
    const defaultMatch = content.match(/set\s+default=["']?([^"'\s]+)/);
    const defaultEntry = defaultMatch ? defaultMatch[1] : undefined;

    return {
      type: 'grub',
      filePath,
      timeout,
      defaultEntry,
      entries
    };
  }

  /**
   * Parse Syslinux configuration
   */
  private parseSyslinuxConfig(filePath: string): BootMenuConfig {
    const content = fs.readFileSync(filePath, 'utf-8');
    const entries: BootMenuEntry[] = [];
    
    // Parse LABEL blocks
    const lines = content.split('\n');
    let currentEntry: Partial<BootMenuEntry> | null = null;
    let idx = 0;

    for (const line of lines) {
      const trimmed = line.trim();

      if (trimmed.startsWith('LABEL ')) {
        if (currentEntry && currentEntry.label) {
          entries.push(currentEntry as BootMenuEntry);
        }
        currentEntry = {
          id: `entry_${idx++}`,
          label: trimmed.substring(6).trim(),
          type: 'linux'
        };
      } else if (currentEntry) {
        if (trimmed.startsWith('KERNEL ')) {
          currentEntry.kernel = trimmed.substring(7).trim();
        } else if (trimmed.startsWith('INITRD ')) {
          currentEntry.initrd = trimmed.substring(7).trim();
        } else if (trimmed.startsWith('APPEND ')) {
          currentEntry.options = trimmed.substring(7).trim();
        }
      }
    }

    if (currentEntry && currentEntry.label) {
      entries.push(currentEntry as BootMenuEntry);
    }

    // Parse timeout
    const timeoutMatch = content.match(/TIMEOUT\s+(\d+)/i);
    const timeout = timeoutMatch ? Math.floor(parseInt(timeoutMatch[1]) / 10) : undefined;

    // Parse default
    const defaultMatch = content.match(/DEFAULT\s+([^\s]+)/i);
    const defaultEntry = defaultMatch ? defaultMatch[1] : undefined;

    return {
      type: 'syslinux',
      filePath,
      timeout,
      defaultEntry,
      entries
    };
  }

  /**
   * Show boot menu editor UI
   */
  async editBootMenu(config: BootMenuConfig): Promise<void> {
    const actions = [
      'Add Entry',
      'Edit Entry',
      'Delete Entry',
      'Set Default',
      'Set Timeout',
      'Save Changes'
    ];

    while (true) {
      const action = await vscode.window.showQuickPick(actions, {
        placeHolder: `Edit ${config.type.toUpperCase()} Boot Menu (${config.entries.length} entries)`
      });

      if (!action) {
        break;
      }

      switch (action) {
        case 'Add Entry':
          await this.addEntry(config);
          break;
        case 'Edit Entry':
          await this.editEntry(config);
          break;
        case 'Delete Entry':
          await this.deleteEntry(config);
          break;
        case 'Set Default':
          await this.setDefault(config);
          break;
        case 'Set Timeout':
          await this.setTimeout(config);
          break;
        case 'Save Changes':
          await this.saveConfig(config);
          vscode.window.showInformationMessage('Boot menu saved');
          return;
      }
    }
  }

  private async addEntry(config: BootMenuConfig): Promise<void> {
    const label = await vscode.window.showInputBox({
      prompt: 'Entry label',
      placeHolder: 'Ubuntu Live'
    });
    if (!label) { return; }

    const type = await vscode.window.showQuickPick(['linux', 'iso', 'custom'], {
      placeHolder: 'Entry type'
    });
    if (!type) { return; }

    const entry: BootMenuEntry = {
      id: `entry_${Date.now()}`,
      label,
      type: type as any
    };

    if (type === 'linux') {
      entry.kernel = await vscode.window.showInputBox({ prompt: 'Kernel path' }) || '';
      entry.initrd = await vscode.window.showInputBox({ prompt: 'Initrd path (optional)' });
      entry.options = await vscode.window.showInputBox({ prompt: 'Kernel options (optional)' });
    } else if (type === 'iso') {
      entry.iso = await vscode.window.showInputBox({ prompt: 'ISO path' }) || '';
    }

    config.entries.push(entry);
  }

  private async editEntry(config: BootMenuConfig): Promise<void> {
    const selected = await vscode.window.showQuickPick(
      config.entries.map(e => ({ label: e.label, entry: e })),
      { placeHolder: 'Select entry to edit' }
    );

    if (!selected) { return; }

    const entry = selected.entry;
    entry.label = await vscode.window.showInputBox({ 
      prompt: 'Entry label', 
      value: entry.label 
    }) || entry.label;

    if (entry.type === 'linux') {
      entry.kernel = await vscode.window.showInputBox({ 
        prompt: 'Kernel path', 
        value: entry.kernel 
      }) || entry.kernel;
      entry.initrd = await vscode.window.showInputBox({ 
        prompt: 'Initrd path', 
        value: entry.initrd 
      });
      entry.options = await vscode.window.showInputBox({ 
        prompt: 'Kernel options', 
        value: entry.options 
      });
    }
  }

  private async deleteEntry(config: BootMenuConfig): Promise<void> {
    const selected = await vscode.window.showQuickPick(
      config.entries.map(e => ({ label: e.label, entry: e })),
      { placeHolder: 'Select entry to delete' }
    );

    if (!selected) { return; }

    const idx = config.entries.indexOf(selected.entry);
    config.entries.splice(idx, 1);
  }

  private async setDefault(config: BootMenuConfig): Promise<void> {
    const selected = await vscode.window.showQuickPick(
      config.entries.map(e => ({ label: e.label, entry: e })),
      { placeHolder: 'Select default entry' }
    );

    if (selected) {
      config.defaultEntry = selected.entry.label;
    }
  }

  private async setTimeout(config: BootMenuConfig): Promise<void> {
    const timeout = await vscode.window.showInputBox({
      prompt: 'Timeout in seconds',
      value: String(config.timeout || 5),
      validateInput: (v) => /^\d+$/.test(v) ? null : 'Must be a number'
    });

    if (timeout) {
      config.timeout = parseInt(timeout);
    }
  }

  /**
   * Save configuration back to file
   */
  private async saveConfig(config: BootMenuConfig): Promise<void> {
    let content = '';

    if (config.type === 'grub') {
      content = this.generateGrubConfig(config);
    } else {
      content = this.generateSyslinuxConfig(config);
    }

    // Backup original
    const backupPath = config.filePath + '.backup';
    if (fs.existsSync(config.filePath)) {
      fs.copyFileSync(config.filePath, backupPath);
    }

    fs.writeFileSync(config.filePath, content, 'utf-8');
  }

  private generateGrubConfig(config: BootMenuConfig): string {
    let content = '# Generated by USB Commander\n\n';
    
    if (config.timeout !== undefined) {
      content += `set timeout=${config.timeout}\n`;
    }
    
    if (config.defaultEntry) {
      content += `set default="${config.defaultEntry}"\n`;
    }
    
    content += '\n';

    for (const entry of config.entries) {
      content += `menuentry "${entry.label}" {\n`;
      
      if (entry.type === 'iso' && entry.iso) {
        content += `  loopback loop ${entry.iso}\n`;
        content += `  linux (loop)/casper/vmlinuz boot=casper iso-scan/filename=${entry.iso}\n`;
        content += `  initrd (loop)/casper/initrd\n`;
      } else if (entry.kernel) {
        content += `  linux ${entry.kernel}`;
        if (entry.options) {
          content += ` ${entry.options}`;
        }
        content += '\n';
        if (entry.initrd) {
          content += `  initrd ${entry.initrd}\n`;
        }
      }
      
      content += '}\n\n';
    }

    return content;
  }

  private generateSyslinuxConfig(config: BootMenuConfig): string {
    let content = '# Generated by USB Commander\n\n';
    
    if (config.timeout !== undefined) {
      content += `TIMEOUT ${config.timeout * 10}\n`;
    }
    
    if (config.defaultEntry) {
      content += `DEFAULT ${config.defaultEntry}\n`;
    }
    
    content += '\n';

    for (const entry of config.entries) {
      content += `LABEL ${entry.label}\n`;
      
      if (entry.kernel) {
        content += `  KERNEL ${entry.kernel}\n`;
      }
      if (entry.initrd) {
        content += `  INITRD ${entry.initrd}\n`;
      }
      if (entry.options) {
        content += `  APPEND ${entry.options}\n`;
      }
      
      content += '\n';
    }

    return content;
  }
}
