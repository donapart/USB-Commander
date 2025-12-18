/**
 * USB Commander – Profile Loader
 * 
 * Lädt Profile aus JSON/YAML-Dateien.
 */

import { readFile, readdir, writeFile, mkdir, unlink } from "fs/promises";
import { join, extname, basename } from "path";
import type { Profile } from "../core/types";
import type { ProfileWithMeta } from "./types";
import { validateProfile, PROFILE_TEMPLATES } from "./types";

/**
 * Profile Loader
 */
export class ProfileLoader {
  constructor(private profilesDir: string) {}

  /**
   * Alle Profile laden (Custom + Templates)
   */
  async loadAll(): Promise<ProfileWithMeta[]> {
    const custom = await this.loadCustomProfiles();
    return [...PROFILE_TEMPLATES, ...custom];
  }

  /**
   * Nur Custom-Profile laden
   */
  async loadCustomProfiles(): Promise<ProfileWithMeta[]> {
    const profiles: ProfileWithMeta[] = [];

    try {
      await mkdir(this.profilesDir, { recursive: true });
      const files = await readdir(this.profilesDir);

      for (const file of files) {
        const ext = extname(file).toLowerCase();
        if (ext !== ".json" && ext !== ".yaml" && ext !== ".yml") continue;

        try {
          const filePath = join(this.profilesDir, file);
          const content = await readFile(filePath, "utf-8");
          const profile = this.parseProfile(content, ext);
          
          if (profile) {
            profiles.push({
              ...profile,
              filePath,
              isTemplate: false,
            });
          }
        } catch (error) {
          console.error(`Failed to load profile ${file}:`, error);
        }
      }
    } catch (error) {
      console.error("Failed to load profiles:", error);
    }

    return profiles;
  }

  /**
   * Profile speichern
   */
  async save(profile: Profile, filename?: string): Promise<string> {
    const errors = validateProfile(profile);
    if (errors.length > 0) {
      throw new Error(`Invalid profile: ${errors.join(", ")}`);
    }

    await mkdir(this.profilesDir, { recursive: true });

    const name = filename || this.sanitizeFilename(profile.name);
    const filePath = join(this.profilesDir, `${name}.json`);
    
    const content = JSON.stringify({
      ...profile,
      updatedAt: new Date().toISOString(),
    }, null, 2);

    await writeFile(filePath, content, "utf-8");
    return filePath;
  }

  /**
   * Profile löschen
   */
  async delete(filePath: string): Promise<void> {
    await unlink(filePath);
  }

  /**
   * Template als Custom-Profile speichern
   */
  async createFromTemplate(template: ProfileWithMeta, customizations: Partial<Profile>): Promise<string> {
    const profile: Profile = {
      ...template,
      ...customizations,
      name: customizations.name || `${template.name} (Custom)`,
      createdAt: new Date().toISOString(),
    };

    // Template-spezifische Felder entfernen
    delete (profile as ProfileWithMeta).isTemplate;
    delete (profile as ProfileWithMeta).filePath;

    return this.save(profile);
  }

  /**
   * Profile parsen (JSON oder YAML)
   */
  private parseProfile(content: string, ext: string): Profile | null {
    try {
      if (ext === ".json") {
        return JSON.parse(content) as Profile;
      }
      
      if (ext === ".yaml" || ext === ".yml") {
        // Simple YAML parsing (für komplexe Fälle würde man js-yaml verwenden)
        return this.parseSimpleYaml(content);
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Einfacher YAML-Parser (für grundlegende Profile)
   */
  private parseSimpleYaml(content: string): Profile | null {
    // Für echte Nutzung: js-yaml verwenden
    // Hier nur ein Stub für JSON-Fallback
    try {
      // Versuche als JSON zu parsen (manche YAML ist JSON-kompatibel)
      return JSON.parse(content);
    } catch {
      console.warn("YAML parsing not fully implemented, use JSON format");
      return null;
    }
  }

  /**
   * Filename sanitizen
   */
  private sanitizeFilename(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .substring(0, 50);
  }
}
