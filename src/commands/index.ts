/**
 * USB Commander – Commands
 */

import * as vscode from "vscode";
import * as path from "path";
import * as os from "os";
import type { Platform, UsbDevice } from "../core/types";
import type { DiscoveryAdapter } from "../discovery";
import type { SafetyPolicy } from "../safety";
import type { TerminalRunner, JobManager, PlanBuilder } from "../execution";
import type { DeviceTreeProvider, DeviceItem } from "../providers/devices";
import type { JobTreeProvider } from "../providers/jobs";
import type { ProfileTreeProvider, ProfileItem } from "../profiles";
import type { VentoyEngine, QemuEngine, DownloaderEngine, WindowsToolManager } from "../engines";
import type { DistroCatalogService } from "../library/catalog";
import type { DistroTreeProvider, VersionItem } from "../providers/distro-tree";
import { PersistenceManager } from "../execution/persistence-manager";
import { UnattendedManager } from "../execution/unattended-manager";
import { RawDeviceHandler } from "../native/raw-handler";
import { RpiConfigurator } from "../engines/rpi";
import { ImageVerifier } from "../safety/verifier";
import { DiskManager } from "../engines/disk-manager";
import { NetbootEngine } from "../engines/netboot";
import { WindowsToGoEngine } from "../engines/windows-to-go";
import { CloneEngine } from "../engines/clone";
import { DeviceTrustStore } from "../safety/trust-store";
import { RiskAnalyzer } from "../safety/risk-analyzer";
import { DeviceUnmounter } from "../safety/unmounter";
import { FlashWizard } from "./flash-wizard";
import { ProfileStepEngine } from "../profiles/step-engine";

export interface CommandContext {
  discovery: DiscoveryAdapter;
  safetyPolicy: SafetyPolicy;
  runner: TerminalRunner;
  planBuilder: PlanBuilder;
  jobManager: JobManager;
  deviceProvider: DeviceTreeProvider;
  jobProvider: JobTreeProvider;
  profileProvider: ProfileTreeProvider;
  distroCatalogService: DistroCatalogService;
  distroTreeProvider: DistroTreeProvider;
  ventoyEngine: VentoyEngine;
  qemuEngine: QemuEngine;
  downloaderEngine: DownloaderEngine;
  windowsToolManager?: WindowsToolManager;
  outputChannel: vscode.OutputChannel;
  platform: Platform;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  ctx: CommandContext
): void {
  const { discovery, safetyPolicy, runner, planBuilder, jobManager, deviceProvider, outputChannel } = ctx;

  // ==========================================================================
  // SCAN
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.scan", async () => {
      outputChannel.appendLine("Scanning devices...");
      
      try {
        const devices = await deviceProvider.scan();
        outputChannel.appendLine(`Found ${devices.length} device(s)`);
        
        vscode.window.showInformationMessage(
          `USB Commander: ${devices.length} Gerät(e) gefunden`
        );
      } catch (error) {
        outputChannel.appendLine(`Scan error: ${error}`);
        vscode.window.showErrorMessage(`Scan fehlgeschlagen: ${error}`);
      }
    })
  );

  // ==========================================================================
  // FLASH
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.flash", async (item?: DeviceItem) => {
      // Device auswählen
      let device: UsbDevice | undefined;
      
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      
      if (!device) return;

      // Safety Check
      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(
          `${device.label} ist blockiert: ${safetyPolicy.check(device).reasons.join(", ")}`
        );
        return;
      }

      // Image auswählen
      const imageUri = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        filters: { "Disk Images": ["iso", "img", "raw", "dmg"] },
        title: "Image-Datei auswählen",
      });

      if (!imageUri || imageUri.length === 0) return;
      const imagePath = imageUri[0].fsPath;

      // Execution Plan erstellen
      const plan = planBuilder.flash(device, imagePath, false);

      // RISK ANALYSIS
      const riskAnalyzer = new RiskAnalyzer();
      const riskAssessment = riskAnalyzer.analyze(device, plan);
      const riskReport = riskAnalyzer.formatReport(riskAssessment, device, plan);

      // Show risk report
      const doc = await vscode.workspace.openTextDocument({
        content: riskReport,
        language: 'markdown'
      });
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });

      if (riskAssessment.level === 'critical') {
        const forceConfirm = await vscode.window.showErrorMessage(
          `🚫 KRITISCHES RISIKO (${riskAssessment.score}/100)! ${riskAssessment.recommendation}`,
          { modal: true },
          "Trotzdem fortfahren"
        );
        if (forceConfirm !== "Trotzdem fortfahren") return;
      } else if (riskAssessment.level === 'high') {
        const proceed = await vscode.window.showWarningMessage(
          `⚠️ HOHES RISIKO (${riskAssessment.score}/100): ${riskAssessment.recommendation}`,
          { modal: true },
          "Fortfahren"
        );
        if (proceed !== "Fortfahren") return;
      }

      // Auto-Unmount
      const unmounter = new DeviceUnmounter(ctx.platform, runner);
      try {
        await unmounter.unmountAll(device);
      } catch (error) {
        vscode.window.showErrorMessage(`Unmount fehlgeschlagen: ${error}`);
        return;
      }

      // Plan anzeigen
      const showPlan = vscode.workspace.getConfiguration("usbCommander.safety").get("showExecutionPlan", true);
      if (showPlan) {
        const planMessage = [
          `**Flash Plan für ${device.label}**`,
          "",
          ...plan.steps.map(s => `${s.order}. ${s.description}`),
          "",
          `Geschätzte Zeit: ${plan.totalEstimatedTime}`,
          plan.requiresElevation ? "⚠️ Benötigt Admin-Rechte" : "",
        ].join("\n");

        const proceed = await vscode.window.showWarningMessage(
          planMessage,
          { modal: true },
          "Fortfahren"
        );

        if (proceed !== "Fortfahren") return;
      }

      // Bestätigung
      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `Tippe "${confirmText}" zur Bestätigung`,
        placeHolder: confirmText,
        validateInput: (value) => {
          if (value !== confirmText) {
            return `Eingabe muss exakt "${confirmText}" sein`;
          }
          return null;
        },
      });

      if (!safetyPolicy.validateConfirm(device, input || "")) {
        vscode.window.showWarningMessage("Aktion abgebrochen.");
        return;
      }

      // Job erstellen und ausführen
      const job = jobManager.create("flash", {
        targetDevice: device,
        imagePath,
        verify: false,
      }, device, plan);

      outputChannel.appendLine(`Job created: ${job.id}`);

      // Terminal-Commands ausführen
      const commands = plan.steps
        .filter(s => s.command && !s.command.startsWith("#"))
        .map(s => s.command!);

      // Windows: Zeige Tool-Optionen
      if (ctx.platform === "windows" && ctx.windowsToolManager) {
        const tools = await ctx.windowsToolManager.findInstalledTools();
        
        if (tools.length > 0) {
          const toolChoice = await vscode.window.showQuickPick(
            [
              ...tools.map(t => ({ label: `$(tools) ${t.name}`, description: "Installiert", tool: t })),
              { label: "$(terminal) Dry-Run (Anleitung anzeigen)", description: "Keine Ausführung", tool: null },
            ],
            { placeHolder: "Flash-Tool auswählen", title: "Windows Flash" }
          );

          if (!toolChoice) return;

          if (toolChoice.tool) {
            const toolCommands = ctx.windowsToolManager.getFlashCommand(toolChoice.tool, device, imagePath);
            await runner.run(`Flash ${device.label} (${toolChoice.tool.name})`, toolCommands, {
              jobId: job.id,
              deviceId: device.id,
            });
          } else {
            const instructions = ctx.windowsToolManager.getDryRunInstructions(device, imagePath);
            await runner.run(`Flash ${device.label} (Anleitung)`, instructions, {
              jobId: job.id,
              deviceId: device.id,
              dryRun: true,
            });
          }
          
          vscode.window.showInformationMessage(`Flash-Vorgang für ${device.label} vorbereitet.`);
          return;
        } else {
          // Keine Tools gefunden - zeige Dry-Run
          const instructions = ctx.windowsToolManager.getDryRunInstructions(device, imagePath);
          await runner.run(`Flash ${device.label} (Anleitung)`, instructions, {
            jobId: job.id,
            deviceId: device.id,
            dryRun: true,
          });
          
          vscode.window.showInformationMessage(
            `Flash-Anleitung angezeigt. Kein Flash-Tool gefunden.`,
            "Rufus herunterladen",
            "Etcher herunterladen"
          ).then(choice => {
            if (choice === "Rufus herunterladen") {
              vscode.env.openExternal(vscode.Uri.parse("https://rufus.ie/"));
            } else if (choice === "Etcher herunterladen") {
              vscode.env.openExternal(vscode.Uri.parse("https://etcher.balena.io/"));
            }
          });
          return;
        }
      }

      await runner.run(`Flash ${device.label}`, commands, {
        jobId: job.id,
        deviceId: device.id,
      });

      vscode.window.showInformationMessage(`Flash-Vorgang für ${device.label} gestartet.`);
    })
  );

  // ==========================================================================
  // BACKUP
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.backup", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      
      if (!device) return;

      // Ziel auswählen
      const targetUri = await vscode.window.showSaveDialog({
        filters: { "Disk Images": ["img", "raw"] },
        title: "Backup speichern unter",
      });

      if (!targetUri) return;

      const plan = planBuilder.backup(device, targetUri.fsPath);
      
      // Native Backup (Windows or if preferred)
      if (ctx.platform === "windows") {
        const job = jobManager.create("backup", {
          targetDevice: device,
          outputPath: targetUri.fsPath,
        }, device, plan);

        vscode.window.withProgress({
          location: vscode.ProgressLocation.Notification,
          title: `Backup: ${device.label}`,
          cancellable: true
        }, async (progress, token) => {
          const rawHandler = new RawDeviceHandler();
          try {
            await rawHandler.backupDevice(device.rawWritePath, targetUri.fsPath, device.sizeBytes, (percent, speed) => {
              progress.report({ message: `${percent.toFixed(1)}% (${speed})`, increment: 0 });
            });
            vscode.window.showInformationMessage(`Backup erfolgreich: ${targetUri.fsPath}`);
          } catch (error) {
            vscode.window.showErrorMessage(`Backup fehlgeschlagen: ${error}`);
          }
        });
        return;
      }

      // Standard Shell Backup (Linux/macOS)
      const commands = plan.steps
        .filter(s => s.command && !s.command.startsWith("#"))
        .map(s => s.command!);

      const job = jobManager.create("backup", {
        targetDevice: device,
        outputPath: targetUri.fsPath,
      }, device, plan);

      await runner.run(`Backup ${device.label}`, commands, {
        jobId: job.id,
        deviceId: device.id,
      });

      vscode.window.showInformationMessage(`Backup für ${device.label} gestartet.`);
    })
  );

  // ==========================================================================
  // RECLAIM SPACE (FACTORY RESET)
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.reclaimSpace", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(`${device.label} ist blockiert.`);
        return;
      }

      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `⚠️ FACTORY RESET: ALLE DATEN WERDEN GELÖSCHT! Tippe "${confirmText}"`,
        placeHolder: confirmText,
      });

      if (input !== confirmText) return;

      const diskManager = new DiskManager(ctx.platform, runner);
      try {
        await diskManager.reclaimSpace(device);
        vscode.window.showInformationMessage(`Factory Reset erfolgreich: ${device.label}`);
      } catch (error) {
        vscode.window.showErrorMessage(`Factory Reset fehlgeschlagen: ${error}`);
      }
    })
  );

  // ==========================================================================
  // NETBOOT (iPXE)
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.createNetboot", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(`${device.label} ist blockiert.`);
        return;
      }

      const netbootEngine = new NetbootEngine(runner, ctx.downloaderEngine);
      const downloadDir = vscode.workspace.getConfiguration("usbCommander.paths").get<string>("downloads") || os.tmpdir();
      const imagePath = path.join(downloadDir, "netboot.xyz.img");

      // 1. Download
      await netbootEngine.createNetbootStick(device, downloadDir);

      // 2. Flash (Reuse existing flash logic)
      const plan = planBuilder.flash(device, imagePath, false);
      const commands = plan.steps.map(s => s.command!);

      // Confirm
      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `Netboot Image flashen? Tippe "${confirmText}"`,
        placeHolder: confirmText,
      });
      if (input !== confirmText) return;

      await runner.run(`Flash Netboot ${device.label}`, commands, {
        deviceId: device.id
      });
    })
  );

  // ==========================================================================
  // WINDOWS TO GO
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.windowsToGo", async (item?: DeviceItem) => {
      if (ctx.platform !== "windows") {
        vscode.window.showErrorMessage("Windows To Go ist nur unter Windows verfügbar.");
        return;
      }

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      const isoUri = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        filters: { "Windows ISO": ["iso"] },
        title: "Windows ISO auswählen"
      });
      if (!isoUri || isoUri.length === 0) return;

      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(`${device.label} ist blockiert.`);
        return;
      }

      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `⚠️ WINDOWS TO GO: ALLE DATEN WERDEN GELÖSCHT! Tippe "${confirmText}"`,
        placeHolder: confirmText,
      });
      if (input !== confirmText) return;

      const w2gEngine = new WindowsToGoEngine(runner);
      try {
        await w2gEngine.createWindowsToGo(device, isoUri[0].fsPath);
        vscode.window.showInformationMessage(`Windows To Go Erstellung gestartet.`);
      } catch (error) {
        vscode.window.showErrorMessage(`Fehler: ${error}`);
      }
    })
  );

  // ==========================================================================
  // WIPE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.wipe", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      // Safety Check
      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(`${device.label} ist blockiert.`);
        return;
      }

      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `⚠️ WIPE: ALLE DATEN WERDEN MIT NULLEN ÜBERSCHRIEBEN! Tippe "${confirmText}"`,
        placeHolder: confirmText,
      });

      if (input !== confirmText) return;

      // Native Wipe (Windows)
      if (ctx.platform === "windows") {
        vscode.window.withProgress({
          location: vscode.ProgressLocation.Notification,
          title: `Wiping ${device.label}...`,
          cancellable: true
        }, async (progress, token) => {
          const rawHandler = new RawDeviceHandler();
          try {
            // Wipe first 100MB by default for speed, or full?
            // Let's ask user or default to full? Full wipe is slow.
            // Usually "Wipe" implies full secure erase.
            // Let's do full wipe.
            await rawHandler.wipeDevice(device.rawWritePath, device.sizeBytes, (percent, speed) => {
              progress.report({ message: `${percent.toFixed(1)}% (${speed})`, increment: 0 });
            });
            vscode.window.showInformationMessage(`Wipe erfolgreich: ${device.label}`);
          } catch (error) {
            vscode.window.showErrorMessage(`Wipe fehlgeschlagen: ${error}`);
          }
        });
        return;
      }

      // Linux/macOS
      const plan = planBuilder.wipe(device);
      const commands = plan.steps.map(s => s.command!);
      
      await runner.run(`Wipe ${device.label}`, commands, {
        deviceId: device.id
      });
    })
  );

  // ==========================================================================
  // RPI HEADLESS SETUP
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.rpiSetup", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      // Wizard
      const enableSsh = await vscode.window.showQuickPick(["Ja", "Nein"], { placeHolder: "SSH aktivieren?" }) === "Ja";
      
      let username, password;
      if (await vscode.window.showQuickPick(["Ja", "Nein"], { placeHolder: "Benutzer konfigurieren?" }) === "Ja") {
        username = await vscode.window.showInputBox({ prompt: "Benutzername", value: "pi" });
        password = await vscode.window.showInputBox({ prompt: "Passwort", password: true });
      }

      let wifiSsid, wifiPassword, wifiCountry;
      if (await vscode.window.showQuickPick(["Ja", "Nein"], { placeHolder: "WLAN konfigurieren?" }) === "Ja") {
        wifiSsid = await vscode.window.showInputBox({ prompt: "SSID (Netzwerkname)" });
        wifiPassword = await vscode.window.showInputBox({ prompt: "WLAN Passwort", password: true });
        wifiCountry = await vscode.window.showInputBox({ prompt: "Ländercode (z.B. DE, US)", value: "DE" });
      }

      if (!enableSsh && !username && !wifiSsid) return;

      const configurator = new RpiConfigurator();
      try {
        const files = await configurator.configure(device, {
          enableSsh,
          username,
          password,
          wifiSsid,
          wifiPassword,
          wifiCountry
        });
        vscode.window.showInformationMessage(`RPi Konfiguration geschrieben: ${files.join(", ")}`);
      } catch (error) {
        vscode.window.showErrorMessage(`Fehler bei RPi Konfiguration: ${error}`);
      }
    })
  );

  // ==========================================================================
  // VERIFY IMAGE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.verifyImage", async () => {
      const uri = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        title: "Image zur Überprüfung auswählen"
      });
      if (!uri || uri.length === 0) return;

      const verifier = new ImageVerifier();
      
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "Berechne Hashes...",
        cancellable: true
      }, async (progress) => {
        const hashes = await verifier.calculateHashes(uri[0].fsPath, (p) => {
          progress.report({ message: `${p.toFixed(0)}%` });
        });

        const expected = await vscode.window.showInputBox({
          prompt: "Erwarteten Hash eingeben (optional)",
          placeHolder: "SHA256, MD5 oder SHA1"
        });

        let matchInfo = "";
        if (expected) {
          const match = verifier.verify(hashes.sha256, expected) || 
                        verifier.verify(hashes.md5, expected) || 
                        verifier.verify(hashes.sha1, expected);
          matchInfo = match ? "\n✅ HASH MATCH!" : "\n❌ HASH MISMATCH!";
        }

        const doc = await vscode.workspace.openTextDocument({
          content: `File: ${uri[0].fsPath}\n\nMD5:    ${hashes.md5}\nSHA1:   ${hashes.sha1}\nSHA256: ${hashes.sha256}${matchInfo}`
        });
        await vscode.window.showTextDocument(doc);
      });
    })
  );

  // ==========================================================================
  // TEST BOOT (QEMU)
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.testBoot", async (item?: DeviceItem) => {
      const qemuPath = vscode.workspace.getConfiguration("usbCommander.paths").get<string>("qemu");
      
      if (!qemuPath) {
        vscode.window.showWarningMessage(
          "QEMU-Pfad nicht konfiguriert. Bitte in den Einstellungen setzen.",
          "Einstellungen öffnen"
        ).then(selection => {
          if (selection) {
            vscode.commands.executeCommand("workbench.action.openSettings", "usbCommander.paths.qemu");
          }
        });
        return;
      }

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      
      if (!device) return;

      const commands = [
        `"${qemuPath}" -drive file=${device.rawWritePath},format=raw -m 2G -boot d`,
      ];

      await runner.run(`QEMU Test: ${device.label}`, commands, {
        deviceId: device.id,
        dryRun: ctx.platform === "windows", // Windows: nur anzeigen
      });
    })
  );

  // ==========================================================================
  // HEALTH CHECK
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.healthCheck", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      
      if (!device) return;

      const check = safetyPolicy.check(device);
      
      const message = [
        `**Health Check: ${device.label}**`,
        "",
        `Status: ${check.blocked ? "🚫 Blockiert" : check.hasWarnings ? "⚠️ Warnungen" : "✅ OK"}`,
        "",
        `System-Disk: ${check.details.isSystemDisk ? "Ja" : "Nein"}`,
        `USB: ${check.details.isUsb ? "Ja" : "Unbekannt"}`,
        `Serial bekannt: ${check.details.serialKnown ? "Ja" : "Nein"}`,
        "",
        ...(check.reasons.length > 0 ? ["Hinweise:", ...check.reasons] : []),
      ].join("\n");

      vscode.window.showInformationMessage(message, { modal: true });
    })
  );

  // ==========================================================================
  // SHOW AUDIT LOG
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.showAuditLog", async () => {
      const auditLogPath = context.globalStorageUri.fsPath + "/audit.jsonl";
      
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(auditLogPath));
        await vscode.window.showTextDocument(doc, { preview: false });
      } catch (error) {
        outputChannel.appendLine(`Cannot open audit log: ${error}`);
        vscode.window.showWarningMessage(
          "Audit-Log konnte nicht geöffnet werden. Output-Channel öffnen?",
          "Ja"
        ).then(choice => {
          if (choice === "Ja") {
            outputChannel.show();
          }
        });
      }
    })
  );

  // ==========================================================================
  // FLASH WIZARD (GUI)
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.flashWizard", async () => {
      const wizard = new FlashWizard(ctx);
      await wizard.start();
    })
  );

  // ==========================================================================
  // VENTOY INSTALL
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.ventoyInstall", async (item?: DeviceItem) => {
      const { ventoyEngine } = ctx;

      if (!ventoyEngine.isConfigured()) {
        const configure = await vscode.window.showWarningMessage(
          "Ventoy-Pfad nicht konfiguriert.",
          "Einstellungen öffnen",
          "Ventoy herunterladen"
        );
        if (configure === "Einstellungen öffnen") {
          vscode.commands.executeCommand("workbench.action.openSettings", "usbCommander.paths.ventoy");
        } else if (configure === "Ventoy herunterladen") {
          vscode.env.openExternal(vscode.Uri.parse("https://github.com/ventoy/Ventoy/releases"));
        }
        return;
      }

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      // Safety Check
      if (safetyPolicy.isBlocked(device)) {
        vscode.window.showErrorMessage(`${device.label} ist blockiert.`);
        return;
      }

      // Bestätigung
      const confirmText = safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `⚠️ ALLE DATEN WERDEN GELÖSCHT! Tippe "${confirmText}" zur Bestätigung`,
        placeHolder: confirmText,
      });

      if (input !== confirmText) {
        vscode.window.showWarningMessage("Aktion abgebrochen.");
        return;
      }

      // Ventoy-Options
      const secureBootChoice = await vscode.window.showQuickPick(
        ["Nein", "Ja"],
        { placeHolder: "Secure Boot Support aktivieren?" }
      );

      const commands = ventoyEngine.getInstallCommands(device, {
        secureBootSupport: secureBootChoice === "Ja",
      });

      await runner.run(`Ventoy Install: ${device.label}`, commands, {
        deviceId: device.id,
      });
    })
  );

  // ==========================================================================
  // VENTOY ADD ISO
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.ventoyAddIso", async (item?: DeviceItem) => {
      const { ventoyEngine } = ctx;

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      // Prüfe ob Ventoy installiert
      const ventoyInfo = await ventoyEngine.checkDevice(device);
      if (!ventoyInfo.installed) {
        vscode.window.showWarningMessage(
          `${device.label} hat keine Ventoy-Installation. Zuerst Ventoy installieren?`,
          "Ventoy installieren"
        ).then(choice => {
          if (choice) {
            vscode.commands.executeCommand("usb-commander.ventoyInstall", item);
          }
        });
        return;
      }

      // ISO auswählen
      const isoUri = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectMany: true,
        filters: { "Boot Images": ["iso", "img", "wim", "vhd", "efi"] },
        title: "ISO(s) für Ventoy auswählen",
      });

      if (!isoUri || isoUri.length === 0) return;

      // Kopieren mit Progress
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "Kopiere ISOs auf Ventoy",
        cancellable: true,
      }, async (progress, token) => {
        for (let i = 0; i < isoUri.length; i++) {
          if (token.isCancellationRequested) break;

          const iso = isoUri[i];
          progress.report({
            message: `${iso.fsPath} (${i + 1}/${isoUri.length})`,
            increment: 100 / isoUri.length,
          });

          try {
            await ventoyEngine.copyIsoToVentoy(iso.fsPath, device, (percent) => {
              // Feineres Progress wäre hier möglich
            });
          } catch (error) {
            vscode.window.showErrorMessage(`Fehler beim Kopieren: ${error}`);
          }
        }
      });

      vscode.window.showInformationMessage(`${isoUri.length} ISO(s) auf Ventoy kopiert.`);
    })
  );

  // ==========================================================================
  // VENTOY UPDATE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.ventoyUpdate", async (item?: DeviceItem) => {
      const { ventoyEngine } = ctx;

      if (!ventoyEngine.isConfigured()) {
        vscode.window.showWarningMessage("Ventoy-Pfad nicht konfiguriert.");
        return;
      }

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      const ventoyInfo = await ventoyEngine.checkDevice(device);
      if (!ventoyInfo.installed) {
        vscode.window.showWarningMessage(`${device.label} hat keine Ventoy-Installation.`);
        return;
      }

      const proceed = await vscode.window.showWarningMessage(
        `Ventoy auf ${device.label} aktualisieren?\n\nAktuelle Version: ${ventoyInfo.version || "unbekannt"}`,
        { modal: true },
        "Aktualisieren"
      );

      if (proceed !== "Aktualisieren") return;

      const commands = ventoyEngine.getUpdateCommands(device);

      await runner.run(`Ventoy Update: ${device.label}`, commands, {
        deviceId: device.id,
      });
    })
  );

  // ==========================================================================
  // VENTOY LIST ISOs
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.ventoyListIsos", async (item?: DeviceItem) => {
      const { ventoyEngine } = ctx;

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      const ventoyInfo = await ventoyEngine.checkDevice(device);
      if (!ventoyInfo.installed) {
        vscode.window.showWarningMessage(`${device.label} hat keine Ventoy-Installation.`);
        return;
      }

      const isos = await ventoyEngine.listIsos(device);

      if (isos.length === 0) {
        vscode.window.showInformationMessage("Keine ISOs auf Ventoy gefunden.");
        return;
      }

      const choice = await vscode.window.showQuickPick(
        isos.map(iso => ({
          label: iso.name,
          description: `${(iso.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB`,
          detail: iso.path,
          iso,
        })),
        {
          placeHolder: `${isos.length} ISO(s) auf ${device.label}`,
          title: "Ventoy ISOs",
        }
      );

      if (!choice) return;

      const action = await vscode.window.showQuickPick(
        [
          { label: "$(trash) Löschen", value: "delete" },
          { label: "$(folder-opened) Im Explorer öffnen", value: "reveal" },
        ],
        { placeHolder: `Aktion für ${choice.iso.name}` }
      );

      if (!action) return;

      if (action.value === "delete") {
        const confirm = await vscode.window.showWarningMessage(
          `${choice.iso.name} wirklich löschen?`,
          { modal: true },
          "Löschen"
        );

        if (confirm === "Löschen") {
          vscode.commands.executeCommand("usb-commander.ventoyDeleteIso", item, choice.iso.path);
        }
      } else if (action.value === "reveal") {
        vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(choice.iso.path));
      }
    })
  );

  // ==========================================================================
  // VENTOY DELETE ISO
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.ventoyDeleteIso", async (item?: DeviceItem, isoPath?: string) => {
      const { ventoyEngine, platform } = ctx;

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      if (!isoPath) {
        vscode.window.showErrorMessage("Kein ISO-Pfad angegeben.");
        return;
      }

      const deleteCmd = platform === "windows" 
        ? `del /F "${isoPath}"`
        : `rm -f "${isoPath}"`;

      await runner.run(`Delete ISO: ${isoPath}`, [deleteCmd], {
        deviceId: device.id,
      });

      vscode.window.showInformationMessage(`ISO gelöscht: ${isoPath}`);
    })
  );

  // ==========================================================================
  // QEMU TEST BOOT (Enhanced)
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.testBoot", async (item?: DeviceItem) => {
      const { qemuEngine } = ctx;

      if (!qemuEngine.isConfigured()) {
        const configure = await vscode.window.showWarningMessage(
          "QEMU-Pfad nicht konfiguriert.",
          "Einstellungen öffnen",
          "QEMU herunterladen"
        );
        if (configure === "Einstellungen öffnen") {
          vscode.commands.executeCommand("workbench.action.openSettings", "usbCommander.paths.qemu");
        } else if (configure === "QEMU herunterladen") {
          vscode.env.openExternal(vscode.Uri.parse("https://www.qemu.org/download/"));
        }
        return;
      }

      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      // QEMU-Config auswählen
      const memoryChoice = await vscode.window.showQuickPick(
        ["1024 MB", "2048 MB", "4096 MB", "8192 MB"],
        { placeHolder: "RAM auswählen" }
      );
      const memory = parseInt(memoryChoice?.split(" ")[0] || "2048");

      const uefiChoice = await vscode.window.showQuickPick(
        ["UEFI (empfohlen)", "Legacy BIOS"],
        { placeHolder: "Boot-Modus" }
      );

      const commands = qemuEngine.getBootCommand(device, {
        memory,
        uefi: uefiChoice?.includes("UEFI") ?? true,
      });

      await runner.run(`QEMU: ${device.label}`, commands, {
        deviceId: device.id,
      });
    })
  );

  // ==========================================================================
  // QEMU TEST ISO
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.testIso", async () => {
      const { qemuEngine } = ctx;

      if (!qemuEngine.isConfigured()) {
        vscode.window.showWarningMessage("QEMU-Pfad nicht konfiguriert.");
        return;
      }

      // ISO auswählen
      const isoUri = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectMany: false,
        filters: { "ISO Images": ["iso"] },
        title: "ISO zum Testen auswählen",
      });

      if (!isoUri || isoUri.length === 0) return;
      const isoPath = isoUri[0].fsPath;

      // QEMU-Config
      const memoryChoice = await vscode.window.showQuickPick(
        ["1024 MB", "2048 MB", "4096 MB", "8192 MB"],
        { placeHolder: "RAM auswählen", title: "QEMU Test ISO" }
      );
      const memory = parseInt(memoryChoice?.split(" ")[0] || "2048");

      const uefiChoice = await vscode.window.showQuickPick(
        ["UEFI (empfohlen)", "Legacy BIOS"],
        { placeHolder: "Boot-Modus", title: "QEMU Test ISO" }
      );

      const commands = qemuEngine.getBootIsoCommand(isoPath, {
        memory,
        uefi: uefiChoice?.includes("UEFI") ?? true,
      });

      await runner.run(`QEMU Test: ${isoPath}`, commands, {});
    })
  );

  // ==========================================================================
  // DOWNLOAD ISO
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.download", async () => {
      const { downloaderEngine, profileProvider } = ctx;

      // Profile mit Download-URL anzeigen
      const downloadProfiles = profileProvider.getProfiles()
        .filter(p => p.source.type === "download" && p.source.path);

      const items = [
        { label: "$(link) Eigene URL eingeben", url: "" },
        ...downloadProfiles.map(p => ({
          label: `${p.icon || "📦"} ${p.name}`,
          description: p.description,
          url: p.source.path,
          checksum: p.source.checksum,
          checksumType: p.source.checksumType,
        })),
      ];

      const choice = await vscode.window.showQuickPick(items, {
        placeHolder: "ISO-Download auswählen",
        matchOnDescription: true,
      });

      if (!choice) return;

      let url = choice.url;
      let checksum = (choice as { checksum?: string }).checksum;
      let checksumType = (choice as { checksumType?: "sha256" | "sha512" | "md5" }).checksumType;

      if (!url) {
        url = await vscode.window.showInputBox({
          prompt: "Download-URL eingeben",
          placeHolder: "https://...",
        }) || "";
      }

      if (!url) return;

      // Zielverzeichnis
      const configDir = vscode.workspace.getConfiguration("usbCommander.paths").get<string>("downloads");
      const downloadDir = configDir || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";

      if (!downloadDir) {
        vscode.window.showErrorMessage("Kein Download-Verzeichnis konfiguriert.");
        return;
      }

      // Download mit Progress
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "ISO Download",
        cancellable: true,
      }, async (progress, token) => {
        token.onCancellationRequested(() => {
          downloaderEngine.abort();
        });

        const result = await downloaderEngine.download(url, {
          directory: downloadDir,
          checksum,
          checksumType,
          resume: true,
          onProgress: (p) => {
            progress.report({
              message: `${p.percent}% · ${p.speed} · ETA: ${p.eta}`,
              increment: 0,
            });
          },
        });

        if (result.success) {
          const open = await vscode.window.showInformationMessage(
            `Download abgeschlossen: ${result.filePath}`,
            "Im Explorer öffnen",
            "Flashen"
          );
          if (open === "Im Explorer öffnen") {
            vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(result.filePath));
          } else if (open === "Flashen") {
            // TODO: Flash-Wizard mit der ISO starten
          }
        } else {
          vscode.window.showErrorMessage(`Download fehlgeschlagen: ${result.error}`);
        }
      });
    })
  );

  // ==========================================================================
  // CREATE PROFILE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.createProfile", async () => {
      const { profileProvider } = ctx;

      const name = await vscode.window.showInputBox({
        prompt: "Profil-Name",
        placeHolder: "Mein Custom Profile",
      });
      if (!name) return;

      const sourceType = await vscode.window.showQuickPick(
        ["Lokale Datei", "Download-URL"],
        { placeHolder: "Quelle" }
      );
      if (!sourceType) return;

      let sourcePath = "";
      if (sourceType === "Lokale Datei") {
        const fileUri = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          filters: { "Images": ["iso", "img"] },
        });
        sourcePath = fileUri?.[0]?.fsPath || "";
      } else {
        sourcePath = await vscode.window.showInputBox({
          prompt: "Download-URL",
          placeHolder: "https://...",
        }) || "";
      }
      if (!sourcePath) return;

      const minSize = await vscode.window.showInputBox({
        prompt: "Minimale USB-Größe (GB)",
        value: "8",
      });

      try {
        const loader = profileProvider.getLoader();
        await loader.save({
          name,
          source: {
            type: sourceType === "Lokale Datei" ? "local" : "download",
            path: sourcePath,
          },
          target: {
            minSizeGb: parseInt(minSize || "8"),
          },
          steps: [{ type: "flash" }],
        });

        await profileProvider.load();
        vscode.window.showInformationMessage(`Profil "${name}" erstellt.`);
      } catch (error) {
        vscode.window.showErrorMessage(`Fehler: ${error}`);
      }
    })
  );

  // ==========================================================================
  // APPLY PROFILE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.applyProfile", async (item?: ProfileItem) => {
      const { profileProvider, planBuilder, platform, runner, jobManager } = ctx;

      let profile = item?.profile;

      if (!profile || item?.itemType !== "profile") {
        const profiles = profileProvider.getProfiles();
        const choice = await vscode.window.showQuickPick(
          profiles.map(p => ({
            label: `${p.icon || "📦"} ${p.name}`,
            description: p.description,
            profile: p,
          })),
          { placeHolder: "Profil auswählen" }
        );
        profile = choice?.profile;
      }

      if (!profile) return;

      // Device auswählen
      const device = await selectDevice(deviceProvider, safetyPolicy);
      if (!device) return;

      // Größen-Check
      const minBytes = profile.target.minSizeGb * 1024 * 1024 * 1024;
      if (device.sizeBytes < minBytes) {
        vscode.window.showErrorMessage(
          `${device.label} ist zu klein. Profil benötigt mindestens ${profile.target.minSizeGb} GB.`
        );
        return;
      }

      // Source vorbereiten
      let imagePath = "";
      if (profile.source.type === "local") {
        if (profile.source.path) {
          imagePath = profile.source.path;
        } else {
          const fileUri = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            filters: { "Images": ["iso", "img"] },
            title: `Image für "${profile.name}" auswählen`,
          });
          imagePath = fileUri?.[0]?.fsPath || "";
        }
      } else {
        // Download zuerst
        vscode.window.showInformationMessage(
          `Profil "${profile.name}" benötigt Download. Bitte zuerst herunterladen.`,
          "Download starten"
        ).then(choice => {
          if (choice) {
            vscode.commands.executeCommand("usb-commander.download");
          }
        });
        return;
      }

      if (!imagePath) return;

      // Profile Step-Engine nutzen für komplexe Profile
      const stepEngine = new ProfileStepEngine(planBuilder, platform);
      const plan = await stepEngine.generatePlan(profile, device, imagePath);

      // Plan anzeigen
      const planMessage = [
        `**Profil: ${profile.name}**`,
        "",
        profile.description || "",
        "",
        "Schritte:",
        ...plan.steps.map(s => `${s.order + 1}. ${s.description}`),
        "",
        ...(plan.warnings.length > 0 ? ["Warnungen:", ...plan.warnings.map(w => `⚠️ ${w}`), ""] : []),
        `Geschätzte Zeit: ${plan.totalEstimatedTime}`,
        plan.requiresElevation ? "⚠️ Benötigt Admin-Rechte" : "",
      ].join("\n");

      const proceed = await vscode.window.showWarningMessage(
        planMessage,
        { modal: true },
        "Fortfahren"
      );

      if (proceed !== "Fortfahren") return;

      // Safety-Bestätigung
      const confirmText = profile.confirmText || safetyPolicy.getConfirmText(device);
      const input = await vscode.window.showInputBox({
        prompt: `Tippe "${confirmText}" zur Bestätigung`,
        placeHolder: confirmText,
        validateInput: (value) => {
          return value !== confirmText ? `Eingabe muss exakt "${confirmText}" sein` : null;
        },
      });

      if (input !== confirmText) {
        vscode.window.showWarningMessage("Profil-Anwendung abgebrochen.");
        return;
      }

      // Job erstellen und ausführen
      const job = jobManager.create("flash", {
        targetDevice: device,
        imagePath,
        label: profile.name,
      }, device, plan);

      const commands = plan.steps
        .filter(s => s.command && !s.command.startsWith("#"))
        .map(s => s.command!);

      await runner.run(`Profile: ${profile.name}`, commands, {
        jobId: job.id,
        deviceId: device.id,
        profileName: profile.name,
      });

      vscode.window.showInformationMessage(
        `✅ Profil "${profile.name}" wird angewendet!`,
        "Jobs anzeigen"
      ).then(choice => {
        if (choice) {
          vscode.commands.executeCommand("usb-commander.jobs.focus");
        }
      });
    })
  );

  // ==========================================================================
  // DISTRO CATALOG
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.refreshDistroCatalog", async () => {
      await ctx.distroCatalogService.refreshCatalog();
      ctx.distroTreeProvider.refresh();
    }),

    vscode.commands.registerCommand("usb-commander.downloadDistro", async (item: VersionItem) => {
      if (!item || !item.version || !item.version.downloadUrl) {
        return;
      }

      const url = item.version.downloadUrl;
      const { downloaderEngine } = ctx;

      // Zielverzeichnis
      const configDir = vscode.workspace.getConfiguration("usbCommander.paths").get<string>("downloads");
      let downloadDir = configDir;

      if (!downloadDir) {
        // Ask user for directory if not configured
        const selection = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          title: "Download-Verzeichnis auswählen"
        });
        if (selection && selection[0]) {
          downloadDir = selection[0].fsPath;
        }
      }

      if (!downloadDir) {
        return;
      }

      // Download mit Progress
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Downloading ${item.distro.name} ${item.version.version}`,
        cancellable: true,
      }, async (progress, token) => {
        token.onCancellationRequested(() => {
          downloaderEngine.abort();
        });

        try {
          const result = await downloaderEngine.download(url, {
            directory: downloadDir!,
            onProgress: (p) => {
              progress.report({ 
                message: `${p.percent.toFixed(1)}% (${(p.bytesDownloaded / 1024 / 1024).toFixed(1)} MB)`, 
                increment: p.percent 
              });
            }
          });

          vscode.window.showInformationMessage(`Download abgeschlossen: ${result.filePath}`, "Ordner öffnen").then(choice => {
            if (choice === "Ordner öffnen") {
              vscode.env.openExternal(vscode.Uri.file(downloadDir!));
            }
          });
        } catch (error: any) {
          vscode.window.showErrorMessage(`Download fehlgeschlagen: ${error.message}`);
        }
      });
    }),

    vscode.commands.registerCommand("usb-commander.createPersistence", async () => {
      // 1. Ask for size
      const sizeStr = await vscode.window.showInputBox({
        prompt: "Größe der Persistence-Datei in MB (z.B. 1024 für 1GB)",
        value: "1024",
        validateInput: (val) => {
          const num = parseInt(val);
          if (isNaN(num) || num <= 0) return "Bitte eine gültige Zahl eingeben";
          return null;
        }
      });

      if (!sizeStr) return;
      const sizeMB = parseInt(sizeStr);

      // 2. Ask for location
      const uri = await vscode.window.showSaveDialog({
        title: "Persistence-Datei speichern",
        defaultUri: vscode.Uri.file("persistence.dat"),
        filters: {
          "Persistence File": ["dat", "img"]
        }
      });

      if (!uri) return;

      // 3. Create file
      const pm = new PersistenceManager(ctx.platform);
      
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "Erstelle Persistence-Datei...",
        cancellable: false
      }, async (progress) => {
        try {
          await pm.createPersistenceFile(uri.fsPath, sizeMB, (p) => {
            progress.report({ increment: p, message: `${p}%` });
          });
          
          vscode.window.showInformationMessage(
            `Persistence-Datei erstellt: ${uri.fsPath}\n\nHinweis: Die Datei muss ggf. noch als ext4 formatiert werden (z.B. durch Ventoy oder Linux).`,
            "OK"
          );
        } catch (err: any) {
          vscode.window.showErrorMessage(`Fehler beim Erstellen: ${err.message}`);
        }
      });
    }),

    vscode.commands.registerCommand("usb-commander.generateUnattended", async () => {
      // 1. Select Type
      const type = await vscode.window.showQuickPick(['Ubuntu (autoinstall.yaml)', 'Windows (autounattend.xml)'], {
        placeHolder: "Betriebssystem auswählen"
      });
      if (!type) return;
      
      const isUbuntu = type.startsWith('Ubuntu');
      
      // 2. Hostname
      const hostname = await vscode.window.showInputBox({ prompt: "Hostname", value: "usb-pc" });
      if (!hostname) return;

      // 3. Username
      const username = await vscode.window.showInputBox({ prompt: "Benutzername", value: "user" });
      if (!username) return;

      // 4. Password
      const password = await vscode.window.showInputBox({ prompt: "Passwort", value: "password", password: true });
      if (!password) return;

      // 5. Generate
      const manager = new UnattendedManager();
      const content = manager.generateConfig({
        type: isUbuntu ? 'ubuntu' : 'windows',
        hostname,
        username,
        password,
        locale: 'de_DE',
        keyboard: 'de'
      });

      // 6. Save
      const defaultName = isUbuntu ? 'autoinstall.yaml' : 'autounattend.xml';
      const uri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(defaultName),
        filters: { "Config File": [isUbuntu ? "yaml" : "xml"] }
      });

      if (uri) {
        await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
        vscode.window.showInformationMessage(`Datei erstellt: ${uri.fsPath}`);
        vscode.workspace.openTextDocument(uri).then(doc => vscode.window.showTextDocument(doc));
      }
    }),

    vscode.commands.registerCommand("usb-commander.readMbr", async (item: DeviceItem) => {
      if (!item || !item.device) {
        vscode.window.showErrorMessage("Bitte ein Gerät aus der Liste auswählen (Rechtsklick).");
        return;
      }

      const devicePath = item.device.devicePath;
      const handler = new RawDeviceHandler();

      try {
        const buffer = await handler.readSector(devicePath, 0);
        
        // Show in a new document
        const hex = buffer.toString('hex').match(/../g)?.join(' ');
        const doc = await vscode.workspace.openTextDocument({
          content: `MBR Dump for ${devicePath}\n\n${hex}`,
          language: 'text'
        });
        vscode.window.showTextDocument(doc);
      } catch (err: any) {
        vscode.window.showErrorMessage(`Fehler beim Lesen des MBR: ${err.message}`);
      }
    }),

    vscode.commands.registerCommand("usb-commander.exploreDevice", async (item: DeviceItem) => {
      if (!item || !item.device) {
        return;
      }

      const device = item.device;
      const mountpoints: string[] = [];

      if (device.partitions) {
        for (const p of device.partitions) {
          if (p.mountpoints) {
            mountpoints.push(...p.mountpoints);
          }
        }
      }

      if (mountpoints.length === 0) {
        vscode.window.showWarningMessage("Keine Mountpoints gefunden. Das Gerät ist nicht eingehängt.");
        return;
      }

      let selectedPath = mountpoints[0];

      if (mountpoints.length > 1) {
        const choice = await vscode.window.showQuickPick(mountpoints, {
          placeHolder: "Partition auswählen zum Öffnen"
        });
        if (!choice) return;
        selectedPath = choice;
      }

      // Add to workspace
      const uri = vscode.Uri.file(selectedPath);
      const name = `${device.label || 'USB'} (${selectedPath})`;
      
      const added = vscode.workspace.updateWorkspaceFolders(
        vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders.length : 0,
        0,
        { uri, name }
      );

      if (added) {
        vscode.window.showInformationMessage(`Ordner geöffnet: ${selectedPath}`);
        vscode.commands.executeCommand('workbench.view.explorer');
      } else {
        vscode.window.showErrorMessage("Konnte Ordner nicht zum Workspace hinzufügen.");
      }
    })
  );

  // ==========================================================================
  // TRUST DEVICE
  // ==========================================================================
  const trustStore = new DeviceTrustStore(context.globalStorageUri.fsPath);

  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.trustDevice", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      try {
        await trustStore.addTrustedDevice(device);
        vscode.window.showInformationMessage(`${device.label} als vertrauenswürdig markiert.`);
        deviceProvider.refresh();
      } catch (error) {
        vscode.window.showErrorMessage(`Fehler: ${error}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.untrustDevice", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device || !device.serial) return;

      trustStore.removeTrustedDevice(device.serial);
      vscode.window.showInformationMessage(`${device.label} aus Vertrauensliste entfernt.`);
      deviceProvider.refresh();
    })
  );

  // ==========================================================================
  // CLONE DEVICE
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.cloneDevice", async (item?: DeviceItem) => {
      let sourceDevice: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        sourceDevice = item.device;
      } else {
        sourceDevice = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!sourceDevice) return;

      // Select target devices
      const allDevices = deviceProvider.getDevices().filter(d => d.id !== sourceDevice!.id && !safetyPolicy.isBlocked(d));
      
      if (allDevices.length === 0) {
        vscode.window.showWarningMessage("Keine Ziel-Geräte verfügbar.");
        return;
      }

      const targetItems = allDevices.map(d => ({
        label: d.label,
        description: `${Math.round(d.sizeBytes / 1024 / 1024 / 1024)} GB`,
        picked: false,
        device: d
      }));

      const selected = await vscode.window.showQuickPick(targetItems, {
        placeHolder: "Ziel-Geräte auswählen (Mehrfachauswahl)",
        canPickMany: true
      });

      if (!selected || selected.length === 0) return;

      const targets = selected.map(s => s.device);
      const cloneEngine = new CloneEngine(runner);

      try {
        await cloneEngine.cloneDevice(sourceDevice, targets, true);
      } catch (error) {
        vscode.window.showErrorMessage(`Klonen fehlgeschlagen: ${error}`);
      }
    })
  );

  // ==========================================================================
  // DEVICE DETAILS
  // ==========================================================================
  context.subscriptions.push(
    vscode.commands.registerCommand("usb-commander.deviceDetails", async (item?: DeviceItem) => {
      let device: UsbDevice | undefined;
      if (item?.device && item.itemType === "device") {
        device = item.device;
      } else {
        device = await selectDevice(deviceProvider, safetyPolicy);
      }
      if (!device) return;

      const isTrusted = trustStore.isTrusted(device);
      const trustWarning = trustStore.getTrustWarning(device);

      const details = [
        `# ${device.label}`,
        '',
        `**ID:** ${device.id}`,
        `**Pfad:** ${device.devicePath}`,
        `**Raw-Pfad:** ${device.rawWritePath}`,
        `**Größe:** ${(device.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB`,
        '',
        `**Vertrauensstatus:** ${isTrusted ? '✅ Vertrauenswürdig' : '⚠️ Unbekannt'}`,
        trustWarning ? `**Warnung:** ${trustWarning}` : '',
        '',
        `**Hersteller:** ${device.vendor || 'Unbekannt'}`,
        `**Modell:** ${device.model || 'Unbekannt'}`,
        `**Seriennummer:** ${device.serial || 'Keine'}`,
        `**Bus-Typ:** ${device.busType || 'Unbekannt'}`,
        `**Wechselmedium:** ${device.isRemovable ? 'Ja' : 'Nein'}`,
        `**System-Disk:** ${device.isSystemDisk ? '⚠️ JA' : 'Nein'}`,
        '',
        `**Partitionen:** ${device.partitions?.length || 0}`,
        ''
      ];

      if (device.partitions && device.partitions.length > 0) {
        device.partitions.forEach(p => {
          details.push(`### Partition ${p.index}`);
          details.push(`- **FS-Typ:** ${p.fsType || 'Unbekannt'}`);
          details.push(`- **Label:** ${p.label || 'Kein Label'}`);
          details.push(`- **Größe:** ${p.sizeBytes ? (p.sizeBytes / 1024 / 1024 / 1024).toFixed(2) + ' GB' : 'Unbekannt'}`);
          details.push(`- **Mountpoints:** ${p.mountpoints.length > 0 ? p.mountpoints.join(', ') : 'Nicht gemountet'}`);
          details.push('');
        });
      }

      const doc = await vscode.workspace.openTextDocument({
        content: details.filter(l => l !== '').join('\n'),
        language: 'markdown'
      });
      await vscode.window.showTextDocument(doc);
    })
  );
}

/**
 * Helper: Device-Auswahl via QuickPick
 */
async function selectDevice(
  deviceProvider: DeviceTreeProvider,
  safetyPolicy: SafetyPolicy
): Promise<UsbDevice | undefined> {
  const devices = deviceProvider.getDevices();
  
  if (devices.length === 0) {
    const rescan = await vscode.window.showWarningMessage(
      "Keine Geräte gefunden. Neu scannen?",
      "Scannen"
    );
    if (rescan === "Scannen") {
      await deviceProvider.scan();
      return selectDevice(deviceProvider, safetyPolicy);
    }
    return undefined;
  }

  const items = devices
    .filter(d => !safetyPolicy.isBlocked(d))
    .map(d => ({
      label: d.label,
      description: `${Math.round(d.sizeBytes / 1024 / 1024 / 1024)} GB · ${d.devicePath}`,
      detail: d.dangerReasons.length > 0 ? d.dangerReasons.join(" | ") : undefined,
      device: d,
    }));

  if (items.length === 0) {
    vscode.window.showWarningMessage("Keine verfügbaren Geräte (alle blockiert).");
    return undefined;
  }

  const selected = await vscode.window.showQuickPick(items, {
    placeHolder: "Gerät auswählen",
    matchOnDescription: true,
  });

  return selected?.device;
}
