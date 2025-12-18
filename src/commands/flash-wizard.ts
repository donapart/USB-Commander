/**
 * USB Commander – Flash Wizard (Multi-Step GUI)
 */

import * as vscode from "vscode";
import type { CommandContext } from "./index";
import type { UsbDevice } from "../core/types";

export class FlashWizard {
  constructor(private ctx: CommandContext) {}

  async start(): Promise<void> {
    const { deviceProvider, safetyPolicy, profileProvider, planBuilder, runner, jobManager } = this.ctx;

    // Step 1: Source auswählen (Profil, Datei, Download)
    const sourceType = await vscode.window.showQuickPick(
      [
        {
          label: "$(file) Lokale ISO/Image-Datei",
          value: "file",
          description: "Vorhandene Datei auswählen",
        },
        {
          label: "$(cloud-download) ISO herunterladen",
          value: "download",
          description: "Aus vorgefertigtem Profil",
        },
        {
          label: "$(rocket) Profil anwenden",
          value: "profile",
          description: "Komplettes Setup-Profil",
        },
      ],
      {
        placeHolder: "Schritt 1/4: Quelle auswählen",
        title: "USB Flash Wizard",
      }
    );

    if (!sourceType) return;

    let imagePath = "";
    let selectedProfile: any = undefined;

    switch (sourceType.value) {
      case "file": {
        const fileUri = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectMany: false,
          filters: { "Disk Images": ["iso", "img", "raw", "dmg", "bin"] },
          title: "Image-Datei auswählen",
        });
        if (!fileUri || fileUri.length === 0) return;
        imagePath = fileUri[0].fsPath;
        break;
      }

      case "download": {
        const profiles = profileProvider.getProfiles()
          .filter(p => p.source.type === "download");

        const profileChoice = await vscode.window.showQuickPick(
          profiles.map(p => ({
            label: `${p.icon || "📦"} ${p.name}`,
            description: p.description,
            profile: p,
          })),
          { placeHolder: "Download-Profil auswählen" }
        );

        if (!profileChoice) return;
        selectedProfile = profileChoice.profile;

        vscode.window.showInformationMessage(
          `Download für "${selectedProfile.name}" wird gestartet...`,
          "OK"
        ).then(() => {
          vscode.commands.executeCommand("usb-commander.download");
        });
        return;
      }

      case "profile": {
        vscode.commands.executeCommand("usb-commander.applyProfile");
        return;
      }
    }

    // Step 2: Device auswählen
    const devices = deviceProvider.getDevices()
      .filter(d => !safetyPolicy.isBlocked(d));

    if (devices.length === 0) {
      vscode.window.showWarningMessage(
        "Keine verfügbaren USB-Geräte gefunden.",
        "Neu scannen"
      ).then(choice => {
        if (choice) {
          vscode.commands.executeCommand("usb-commander.scan");
        }
      });
      return;
    }

    const deviceChoice = await vscode.window.showQuickPick(
      devices.map(d => {
        const check = safetyPolicy.check(d);
        return {
          label: `${check.hasWarnings ? "⚠️" : "✅"} ${d.label}`,
          description: `${Math.round(d.sizeBytes / 1024 / 1024 / 1024)} GB · ${d.devicePath}`,
          detail: check.hasWarnings ? check.reasons.join(" | ") : undefined,
          device: d,
        };
      }),
      {
        placeHolder: "Schritt 2/4: Ziel-Gerät auswählen",
        title: "USB Flash Wizard",
      }
    );

    if (!deviceChoice) return;
    const device = deviceChoice.device;

    // Step 3: Optionen
    const verify = await vscode.window.showQuickPick(
      [
        { label: "Nein (schneller)", value: false },
        { label: "Ja (empfohlen)", value: true },
      ],
      {
        placeHolder: "Schritt 3/4: Nach dem Flash verifizieren?",
        title: "USB Flash Wizard",
      }
    );

    if (!verify) return;

    // Step 4: Plan anzeigen & bestätigen
    const plan = planBuilder.flash(device, imagePath, verify.value);

    const planMessage = [
      `**Flash Plan**`,
      "",
      `Quelle: ${imagePath}`,
      `Ziel: ${device.label} (${device.devicePath})`,
      `Verifizieren: ${verify.value ? "Ja" : "Nein"}`,
      "",
      "Schritte:",
      ...plan.steps.map((s, i) => `${i + 1}. ${s.description}`),
      "",
      `Geschätzte Zeit: ${plan.totalEstimatedTime}`,
      plan.requiresElevation ? "⚠️ Benötigt Admin-Rechte" : "",
    ].join("\n");

    const proceed = await vscode.window.showWarningMessage(
      planMessage,
      { modal: true },
      "Fortfahren",
      "Abbrechen"
    );

    if (proceed !== "Fortfahren") return;

    // Safety-Bestätigung
    const confirmText = safetyPolicy.getConfirmText(device);
    const input = await vscode.window.showInputBox({
      prompt: `⚠️ ALLE DATEN auf ${device.label} WERDEN GELÖSCHT!`,
      placeHolder: `Tippe "${confirmText}" zur Bestätigung`,
      validateInput: (value) => {
        return value !== confirmText ? `Eingabe muss exakt "${confirmText}" sein` : null;
      },
    });

    if (!safetyPolicy.validateConfirm(device, input || "")) {
      vscode.window.showWarningMessage("Flash-Vorgang abgebrochen.");
      return;
    }

    // Job erstellen und ausführen
    const job = jobManager.create("flash", {
      targetDevice: device,
      imagePath,
      verify: verify.value,
    }, device, plan);

    const commands = plan.steps
      .filter(s => s.command && !s.command.startsWith("#"))
      .map(s => s.command!);

    await runner.run(`Flash ${device.label}`, commands, {
      jobId: job.id,
      deviceId: device.id,
    });

    vscode.window.showInformationMessage(
      `✅ Flash-Vorgang für ${device.label} gestartet!`,
      "Jobs anzeigen"
    ).then(choice => {
      if (choice) {
        vscode.commands.executeCommand("usb-commander.jobs.focus");
      }
    });
  }
}
