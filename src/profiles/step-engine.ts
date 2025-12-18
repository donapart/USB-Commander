/**
 * USB Commander – Profile Step Engine
 * 
 * Übersetzt ProfileSteps in konkrete ExecutionPlans.
 */

import type { Profile, ProfileStep, UsbDevice, ExecutionPlan, ExecutionStep, Platform } from "../core/types";
import type { PlanBuilder } from "../execution/plan-builder";

/**
 * Profile Step Engine
 */
export class ProfileStepEngine {
  constructor(
    private planBuilder: PlanBuilder,
    private platform: Platform
  ) {}

  /**
   * Generiert ExecutionPlan aus Profile
   */
  async generatePlan(profile: Profile, device: UsbDevice, imagePath?: string): Promise<ExecutionPlan> {
    const steps: ExecutionStep[] = [];
    const warnings: string[] = [];
    let requiresElevation = false;
    let stepOrder = 0;

    // Target-Validierung
    const deviceSizeGb = device.sizeBytes / (1024 * 1024 * 1024);
    
    if (deviceSizeGb < profile.target.minSizeGb) {
      warnings.push(`Device zu klein (${deviceSizeGb.toFixed(1)} GB < ${profile.target.minSizeGb} GB)`);
    }

    if (profile.target.maxSizeGb && deviceSizeGb > profile.target.maxSizeGb) {
      warnings.push(`Device größer als empfohlen (${deviceSizeGb.toFixed(1)} GB > ${profile.target.maxSizeGb} GB)`);
    }

    // Source vorbereiten
    const sourceImagePath = imagePath || profile.source.path;

    if (!sourceImagePath) {
      throw new Error("Kein Image-Pfad verfügbar");
    }

    // Steps durchlaufen
    for (const step of profile.steps) {
      const stepResult = await this.executeStep(step, device, sourceImagePath, stepOrder);
      
      steps.push(...stepResult.steps);
      warnings.push(...stepResult.warnings);
      requiresElevation = requiresElevation || stepResult.requiresElevation;
      stepOrder += stepResult.steps.length;
    }

    return {
      operation: "flash",
      device,
      imagePath: sourceImagePath,
      steps,
      warnings,
      totalEstimatedTime: this.estimateTotalTime(steps),
      requiresElevation,
    };
  }

  /**
   * Führt einzelnen ProfileStep aus
   */
  private async executeStep(
    step: ProfileStep,
    device: UsbDevice,
    imagePath: string,
    startOrder: number
  ): Promise<StepResult> {
    switch (step.type) {
      case "flash":
        return this.executeFlashStep(device, imagePath, startOrder, step.config);
      
      case "verify":
        return this.executeVerifyStep(device, imagePath, startOrder, step.config);
      
      case "inject":
        return this.executeInjectStep(device, startOrder, step.config);
      
      case "script":
        return this.executeScriptStep(device, startOrder, step.config);
      
      default:
        throw new Error(`Unbekannter Step-Typ: ${(step as any).type}`);
    }
  }

  /**
   * Flash Step
   */
  private async executeFlashStep(
    device: UsbDevice,
    imagePath: string,
    startOrder: number,
    config?: Record<string, unknown>
  ): Promise<StepResult> {
    const verify = config?.verify ?? false;
    const plan = this.planBuilder.flash(device, imagePath, Boolean(verify));

    return {
      steps: plan.steps.map((s, i) => ({ ...s, order: startOrder + i })),
      warnings: plan.warnings,
      requiresElevation: plan.requiresElevation,
    };
  }

  /**
   * Verify Step
   */
  private async executeVerifyStep(
    device: UsbDevice,
    imagePath: string,
    startOrder: number,
    _config?: Record<string, unknown>
  ): Promise<StepResult> {
    const steps: ExecutionStep[] = [];

    switch (this.platform) {
      case "linux":
        steps.push({
          order: startOrder,
          action: "verify",
          description: "Image-Integrität prüfen",
          destructive: false,
          estimatedDuration: "2-5 min",
          command: `sudo cmp -n $(stat -c %s "${imagePath}") "${imagePath}" "${device.rawWritePath}"`,
        });
        break;

      case "macos":
        steps.push({
          order: startOrder,
          action: "verify",
          description: "Image-Integrität prüfen",
          destructive: false,
          estimatedDuration: "2-5 min",
          command: `sudo cmp -n $(stat -f %z "${imagePath}") "${imagePath}" "${device.rawWritePath}"`,
        });
        break;

      case "windows":
        steps.push({
          order: startOrder,
          action: "verify",
          description: "Verifizierung (manuell via Tool)",
          destructive: false,
          command: "# Windows: Use tool verification feature",
        });
        break;
    }

    return {
      steps,
      warnings: [],
      requiresElevation: true,
    };
  }

  /**
   * Inject Step (Dateien/Scripts auf gemountete Partition kopieren)
   */
  private async executeInjectStep(
    device: UsbDevice,
    startOrder: number,
    config?: Record<string, unknown>
  ): Promise<StepResult> {
    const steps: ExecutionStep[] = [];
    const warnings: string[] = [];

    const files = config?.files as Array<{ source: string; target: string }> | undefined;
    
    if (!files || files.length === 0) {
      warnings.push("Inject-Step ohne Dateien konfiguriert");
      return { steps, warnings, requiresElevation: false };
    }

    // Prüfe ob Device gemountet ist
    const mountpoint = device.partitions?.[0]?.mountpoints?.[0];
    if (!mountpoint) {
      warnings.push("Device muss gemountet sein für Inject-Step");
    }

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const targetPath = mountpoint ? `${mountpoint}/${file.target}` : file.target;

      steps.push({
        order: startOrder + i,
        action: "inject",
        description: `Kopiere ${file.source} → ${file.target}`,
        destructive: false,
        estimatedDuration: "< 1 min",
        command: this.getCopyCommand(file.source, targetPath),
      });
    }

    return {
      steps,
      warnings,
      requiresElevation: false,
    };
  }

  /**
   * Script Step (Benutzerdefinierte Shell-Befehle)
   */
  private async executeScriptStep(
    device: UsbDevice,
    startOrder: number,
    config?: Record<string, unknown>
  ): Promise<StepResult> {
    const steps: ExecutionStep[] = [];
    const warnings: string[] = [];

    const commands = config?.commands as string[] | undefined;
    const description = (config?.description as string) || "Benutzerdefiniertes Script";
    const requiresElevation = config?.requiresElevation ?? false;

    if (!commands || commands.length === 0) {
      warnings.push("Script-Step ohne Commands konfiguriert");
      return { steps, warnings, requiresElevation: false };
    }

    for (let i = 0; i < commands.length; i++) {
      steps.push({
        order: startOrder + i,
        action: "script",
        description: i === 0 ? description : `${description} (${i + 1})`,
        destructive: false,
        command: commands[i],
      });
    }

    return {
      steps,
      warnings,
      requiresElevation: Boolean(requiresElevation),
    };
  }

  /**
   * Hilfsmethode: Copy-Command für Platform
   */
  private getCopyCommand(source: string, target: string): string {
    switch (this.platform) {
      case "windows":
        return `Copy-Item "${source}" "${target}" -Force`;
      case "linux":
      case "macos":
        return `cp "${source}" "${target}"`;
    }
  }

  /**
   * Schätzt Gesamtzeit
   */
  private estimateTotalTime(steps: ExecutionStep[]): string {
    // Vereinfacht: Zähle destruktive Steps als 5 min, andere als 1 min
    const totalMin = steps.reduce((sum, step) => {
      return sum + (step.destructive ? 5 : 1);
    }, 0);

    if (totalMin < 60) {
      return `~${totalMin} min`;
    }

    const hours = Math.floor(totalMin / 60);
    const minutes = totalMin % 60;
    
    return `~${hours}h ${minutes}min`;
  }
}

/**
 * Ergebnis eines Step
 */
interface StepResult {
  steps: ExecutionStep[];
  warnings: string[];
  requiresElevation: boolean;
}
