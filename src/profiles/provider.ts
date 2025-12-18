/**
 * USB Commander – Profile Tree Provider
 */

import * as vscode from "vscode";
import type { ProfileWithMeta, ProfileCategory } from "./types";
import { ProfileLoader } from "./loader";

export class ProfileTreeProvider implements vscode.TreeDataProvider<ProfileItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<ProfileItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private profiles: ProfileWithMeta[] = [];
  private loader: ProfileLoader;

  constructor(profilesDir: string) {
    this.loader = new ProfileLoader(profilesDir);
  }

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  async load(): Promise<ProfileWithMeta[]> {
    this.profiles = await this.loader.loadAll();
    this.refresh();
    return this.profiles;
  }

  getProfiles(): ProfileWithMeta[] {
    return this.profiles;
  }

  getLoader(): ProfileLoader {
    return this.loader;
  }

  getTreeItem(element: ProfileItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ProfileItem): ProfileItem[] {
    if (element) {
      // Keine Kinder für Profile-Items
      return [];
    }

    if (this.profiles.length === 0) {
      return [new ProfileItem({
        name: "Keine Profile",
        description: "Klicke + um ein Profil zu erstellen",
        source: { type: "local", path: "" },
        target: { minSizeGb: 1 },
        steps: [],
      }, "info")];
    }

    // Gruppiert nach Kategorie
    const grouped = this.groupByCategory();
    const items: ProfileItem[] = [];

    // Templates zuerst
    const templates = this.profiles.filter(p => p.isTemplate);
    if (templates.length > 0) {
      items.push(new ProfileItem({
        name: "📚 Templates",
        source: { type: "local", path: "" },
        target: { minSizeGb: 0 },
        steps: [],
      }, "category"));
      templates.forEach(p => items.push(new ProfileItem(p, "profile")));
    }

    // Custom Profile
    const custom = this.profiles.filter(p => !p.isTemplate);
    if (custom.length > 0) {
      items.push(new ProfileItem({
        name: "📁 Eigene Profile",
        source: { type: "local", path: "" },
        target: { minSizeGb: 0 },
        steps: [],
      }, "category"));
      custom.forEach(p => items.push(new ProfileItem(p, "profile")));
    }

    return items;
  }

  private groupByCategory(): Map<ProfileCategory, ProfileWithMeta[]> {
    const grouped = new Map<ProfileCategory, ProfileWithMeta[]>();
    
    for (const profile of this.profiles) {
      const category = profile.category || "custom";
      if (!grouped.has(category)) {
        grouped.set(category, []);
      }
      grouped.get(category)!.push(profile);
    }

    return grouped;
  }
}

export class ProfileItem extends vscode.TreeItem {
  constructor(
    public readonly profile: ProfileWithMeta,
    public readonly itemType: "profile" | "category" | "info"
  ) {
    super(
      profile.name,
      itemType === "category" 
        ? vscode.TreeItemCollapsibleState.Expanded 
        : vscode.TreeItemCollapsibleState.None
    );

    this.contextValue = itemType === "profile" 
      ? (profile.isTemplate ? "template" : "profile")
      : itemType;

    if (itemType === "profile") {
      this.description = profile.description?.substring(0, 50);
      this.tooltip = this.buildTooltip();
      this.iconPath = this.getIcon();
    } else if (itemType === "category") {
      this.iconPath = new vscode.ThemeIcon("folder");
    } else {
      this.iconPath = new vscode.ThemeIcon("info");
    }
  }

  private buildTooltip(): string {
    const lines = [
      this.profile.name,
      this.profile.description || "",
      "",
      `Min. Größe: ${this.profile.target.minSizeGb} GB`,
      `Steps: ${this.profile.steps.map(s => s.type).join(" → ")}`,
    ];

    if (this.profile.tags && this.profile.tags.length > 0) {
      lines.push(`Tags: ${this.profile.tags.join(", ")}`);
    }

    if (this.profile.source.type === "download") {
      lines.push(`URL: ${this.profile.source.path}`);
    }

    return lines.join("\n");
  }

  private getIcon(): vscode.ThemeIcon {
    if (this.profile.icon) {
      // Emoji als Teil des Labels verwenden
    }

    const category = this.profile.category || "custom";
    switch (category) {
      case "linux":
        return new vscode.ThemeIcon("terminal-linux");
      case "windows":
        return new vscode.ThemeIcon("terminal-cmd");
      case "macos":
        return new vscode.ThemeIcon("terminal");
      case "rescue":
        return new vscode.ThemeIcon("tools");
      case "utility":
        return new vscode.ThemeIcon("package");
      default:
        return new vscode.ThemeIcon("file-code");
    }
  }
}
