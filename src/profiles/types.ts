/**
 * USB Commander – Profile Types
 */

import type { Profile, ProfileSource, ProfileTarget, ProfileStep } from "../core/types";

/**
 * Profile mit Metadaten für UI
 */
export interface ProfileWithMeta extends Profile {
  /** Dateipfad (wenn aus Datei geladen) */
  filePath?: string;
  /** Ist ein Template? */
  isTemplate?: boolean;
  /** Kategorie für Gruppierung */
  category?: ProfileCategory;
  /** Icon für UI */
  icon?: string;
}

export type ProfileCategory = 
  | "linux" 
  | "windows" 
  | "macos" 
  | "utility" 
  | "rescue" 
  | "custom";

/**
 * Built-in Profile Templates
 */
export const PROFILE_TEMPLATES: ProfileWithMeta[] = [
  {
    name: "Ubuntu Desktop",
    description: "Ubuntu Desktop Live USB – für Installation oder Try-Mode",
    source: {
      type: "download",
      path: "https://releases.ubuntu.com/24.04/ubuntu-24.04-desktop-amd64.iso",
      checksumType: "sha256",
    },
    target: {
      minSizeGb: 8,
      maxSizeGb: 256,
    },
    steps: [{ type: "flash" }, { type: "verify" }],
    tags: ["linux", "ubuntu", "desktop"],
    category: "linux",
    icon: "🐧",
    isTemplate: true,
  },
  {
    name: "Debian Netinst",
    description: "Debian Minimal Installer – Netzwerk-Installation",
    source: {
      type: "download",
      path: "https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/debian-12.5.0-amd64-netinst.iso",
      checksumType: "sha256",
    },
    target: {
      minSizeGb: 1,
      maxSizeGb: 32,
    },
    steps: [{ type: "flash" }],
    tags: ["linux", "debian", "minimal"],
    category: "linux",
    icon: "🌀",
    isTemplate: true,
  },
  {
    name: "Windows 11",
    description: "Windows 11 Installation Media",
    source: {
      type: "local",
      path: "",
    },
    target: {
      minSizeGb: 8,
      maxSizeGb: 64,
      preferFs: "ntfs",
    },
    steps: [{ type: "flash" }],
    tags: ["windows", "windows11"],
    category: "windows",
    icon: "🪟",
    isTemplate: true,
  },
  {
    name: "Proxmox VE",
    description: "Proxmox Virtual Environment Installer",
    source: {
      type: "download",
      path: "https://enterprise.proxmox.com/iso/proxmox-ve_8.1-1.iso",
      checksumType: "sha256",
    },
    target: {
      minSizeGb: 2,
      maxSizeGb: 32,
    },
    steps: [{ type: "flash" }],
    tags: ["linux", "proxmox", "virtualization"],
    category: "linux",
    icon: "📦",
    isTemplate: true,
  },
  {
    name: "SystemRescue",
    description: "System Rescue CD – Datenrettung & Diagnose",
    source: {
      type: "download",
      path: "https://sourceforge.net/projects/systemrescuecd/files/sysresccd-x86/11.00/systemrescue-11.00-amd64.iso/download",
      checksumType: "sha256",
    },
    target: {
      minSizeGb: 1,
      maxSizeGb: 16,
    },
    steps: [{ type: "flash" }],
    tags: ["rescue", "recovery", "tools"],
    category: "rescue",
    icon: "🔧",
    isTemplate: true,
  },
  {
    name: "Ventoy Multi-Boot",
    description: "Ventoy Installation – danach ISOs einfach kopieren",
    source: {
      type: "download",
      path: "https://github.com/ventoy/Ventoy/releases/latest",
    },
    target: {
      minSizeGb: 4,
    },
    steps: [{ type: "script", config: { engine: "ventoy" } }],
    tags: ["ventoy", "multiboot"],
    category: "utility",
    icon: "🚀",
    isTemplate: true,
  },
];

/**
 * Profile-Validierung
 */
export function validateProfile(profile: Partial<Profile>): string[] {
  const errors: string[] = [];

  if (!profile.name || profile.name.trim() === "") {
    errors.push("Name ist erforderlich");
  }

  if (!profile.source) {
    errors.push("Source ist erforderlich");
  } else {
    if (!profile.source.type) {
      errors.push("Source-Typ ist erforderlich");
    }
    if (profile.source.type === "local" && !profile.source.path) {
      errors.push("Lokaler Pfad ist erforderlich");
    }
    if (profile.source.type === "download" && !profile.source.path) {
      errors.push("Download-URL ist erforderlich");
    }
  }

  if (!profile.target) {
    errors.push("Target ist erforderlich");
  } else {
    if (typeof profile.target.minSizeGb !== "number" || profile.target.minSizeGb <= 0) {
      errors.push("Minimale Größe muss > 0 sein");
    }
  }

  if (!profile.steps || profile.steps.length === 0) {
    errors.push("Mindestens ein Step ist erforderlich");
  }

  return errors;
}
