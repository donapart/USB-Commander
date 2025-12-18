/**
 * USB Commander – VS Code Extension Entry Point
 */

import * as vscode from "vscode";
import { join } from "path";
import { detectPlatform } from "./core/types";
import { getDiscoveryAdapter } from "./discovery";
import { defaultSafetyPolicy } from "./safety";
import { jobManager, VsCodeTerminalRunner, JsonlAuditLogger, PlanBuilder } from "./execution";
import { DeviceTreeProvider } from "./providers/devices";
import { JobTreeProvider } from "./providers/jobs";
import { ProfileTreeProvider } from "./profiles";
import { DistroCatalogService } from "./library/catalog";
import { DistroTreeProvider } from "./providers/distro-tree";
import { VentoyEngine, QemuEngine, DownloaderEngine, getDefaultQemuPaths, WindowsToolManager } from "./engines";
import { registerCommands } from "./commands";

let outputChannel: vscode.OutputChannel;

export async function activate(context: vscode.ExtensionContext) {
  outputChannel = vscode.window.createOutputChannel("USB Commander");
  outputChannel.appendLine("USB Commander aktiviert");

  // Platform erkennen
  const platform = detectPlatform();
  outputChannel.appendLine(`Platform: ${platform}`);

  // Discovery Adapter
  const discovery = await getDiscoveryAdapter(platform);

  // Audit Logger
  const auditLogger = JsonlAuditLogger.create(context.globalStorageUri.fsPath);
  outputChannel.appendLine(`Audit-Log: ${auditLogger.logPath}`);

  // Terminal Runner
  const runner = new VsCodeTerminalRunner(vscode, platform, auditLogger);

  // Plan Builder
  const planBuilder = new PlanBuilder(platform);

  // Engines
  const config = vscode.workspace.getConfiguration("usbCommander");
  
  const ventoyEngine = new VentoyEngine(platform, config.get("paths.ventoy"));
  
  const qemuEngine = new QemuEngine(platform);
  const defaultQemuPaths = getDefaultQemuPaths(platform);
  qemuEngine.setQemuPath(config.get("paths.qemu") || defaultQemuPaths.qemu);
  qemuEngine.setOvmfPath(defaultQemuPaths.ovmf);

  const downloaderEngine = new DownloaderEngine();

  const windowsToolManager = platform === "windows" ? new WindowsToolManager() : undefined;

  // Tree Providers
  const deviceProvider = new DeviceTreeProvider(discovery, defaultSafetyPolicy);
  const jobProvider = new JobTreeProvider(jobManager);
  const profilesDir = join(context.globalStorageUri.fsPath, "profiles");
  const profileProvider = new ProfileTreeProvider(profilesDir);
  
  const distroCatalogService = DistroCatalogService.getInstance();
  const distroTreeProvider = new DistroTreeProvider(distroCatalogService);

  // TreeViews registrieren
  const deviceTreeView = vscode.window.createTreeView("usb-commander.devices", {
    treeDataProvider: deviceProvider,
    showCollapseAll: true,
  });

  if (vscode.env.remoteName) {
    deviceTreeView.message = `Remote: ${vscode.env.remoteName}`;
  }

  context.subscriptions.push(
    deviceTreeView,
    vscode.window.createTreeView("usb-commander.jobs", {
      treeDataProvider: jobProvider,
    }),
    vscode.window.createTreeView("usb-commander.profiles", {
      treeDataProvider: profileProvider,
    }),
    vscode.window.createTreeView("usb-commander.distroCatalog", {
      treeDataProvider: distroTreeProvider,
    })
  );

  // Profile initial laden
  await profileProvider.load();

  // Commands registrieren
  registerCommands(context, {
    discovery,
    safetyPolicy: defaultSafetyPolicy,
    runner,
    planBuilder,
    jobManager,
    deviceProvider,
    jobProvider,
    profileProvider,
    distroCatalogService,
    distroTreeProvider,
    ventoyEngine,
    qemuEngine,
    downloaderEngine,
    windowsToolManager,
    outputChannel,
    platform,
  });

  // Job-Events für UI-Updates
  jobManager.on("created", () => jobProvider.refresh());
  jobManager.on("started", () => jobProvider.refresh());
  jobManager.on("progress", () => jobProvider.refresh());
  jobManager.on("completed", () => jobProvider.refresh());
  jobManager.on("failed", () => jobProvider.refresh());
  jobManager.on("canceled", () => jobProvider.refresh());

  // Config-Änderungen beobachten
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("usbCommander.paths.ventoy")) {
        ventoyEngine.setPath(config.get("paths.ventoy") || "");
      }
      if (e.affectsConfiguration("usbCommander.paths.qemu")) {
        qemuEngine.setQemuPath(config.get("paths.qemu") || defaultQemuPaths.qemu);
      }
    })
  );

  outputChannel.appendLine("USB Commander bereit");
}

export function deactivate() {
  outputChannel?.appendLine("USB Commander deaktiviert");
}
