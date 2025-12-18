export interface DistroVersion {
    version: string;
    releaseDate: string;
    downloadUrl: string;
    checksum?: string;
    size?: number; // in bytes
    architecture: 'x64' | 'arm64' | 'x86';
}

export interface Distro {
    id: string;
    name: string;
    description: string;
    website: string;
    logoUrl?: string; // Light/Dark theme compatible icon path or URL
    category: 'Linux' | 'Windows' | 'Utility' | 'BSD';
    versions: DistroVersion[];
}

export interface CatalogSource {
    name: string;
    url: string;
    lastUpdated: number;
}
