import * as vscode from 'vscode';
import { DistroCatalogService } from '../library/catalog';
import { Distro, DistroVersion } from '../library/types';

export class DistroTreeProvider implements vscode.TreeDataProvider<DistroItem | VersionItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<DistroItem | VersionItem | undefined | null | void> = new vscode.EventEmitter<DistroItem | VersionItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<DistroItem | VersionItem | undefined | null | void> = this._onDidChangeTreeData.event;

    constructor(private catalogService: DistroCatalogService) {}

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: DistroItem | VersionItem): vscode.TreeItem {
        return element;
    }

    async getChildren(element?: DistroItem | VersionItem): Promise<(DistroItem | VersionItem)[]> {
        if (!element) {
            // Root: List Distros
            const catalog = await this.catalogService.getCatalog();
            return catalog.map(distro => new DistroItem(distro));
        } else if (element instanceof DistroItem) {
            // Child: List Versions
            return element.distro.versions.map(version => new VersionItem(version, element.distro));
        }
        return [];
    }
}

export class DistroItem extends vscode.TreeItem {
    constructor(public readonly distro: Distro) {
        super(distro.name, vscode.TreeItemCollapsibleState.Collapsed);
        this.tooltip = `${distro.name} - ${distro.category}`;
        this.description = distro.category;
        this.iconPath = new vscode.ThemeIcon('server'); // Placeholder icon
    }
}

export class VersionItem extends vscode.TreeItem {
    constructor(public readonly version: DistroVersion, public readonly distro: Distro) {
        super(version.version, vscode.TreeItemCollapsibleState.None);
        this.tooltip = `Released: ${version.releaseDate}`;
        this.description = version.architecture;
        this.iconPath = new vscode.ThemeIcon('cloud-download');
        this.contextValue = 'distroVersion';
        
        this.command = {
            command: 'usb-commander.downloadDistro',
            title: 'Download',
            arguments: [this]
        };
    }
}
