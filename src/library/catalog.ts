import * as vscode from 'vscode';
import { Distro, DistroVersion } from './types';
import * as https from 'https';

export class DistroCatalogService {
    private static instance: DistroCatalogService;
    private catalog: Distro[] = [];
    
    // Mock data for initial implementation
    private readonly DEFAULT_CATALOG: Distro[] = [
        {
            id: 'ubuntu',
            name: 'Ubuntu',
            description: 'The most popular Linux distribution for desktop and server.',
            website: 'https://ubuntu.com',
            category: 'Linux',
            versions: [
                {
                    version: '24.04 LTS',
                    releaseDate: '2024-04-25',
                    downloadUrl: 'https://releases.ubuntu.com/24.04/ubuntu-24.04-desktop-amd64.iso',
                    architecture: 'x64'
                },
                {
                    version: '22.04.4 LTS',
                    releaseDate: '2024-02-22',
                    downloadUrl: 'https://releases.ubuntu.com/jammy/ubuntu-22.04.4-desktop-amd64.iso',
                    architecture: 'x64'
                }
            ]
        },
        {
            id: 'fedora',
            name: 'Fedora Workstation',
            description: 'A polished, easy to use operating system for laptop and desktop computers.',
            website: 'https://fedoraproject.org',
            category: 'Linux',
            versions: [
                {
                    version: '40',
                    releaseDate: '2024-04-23',
                    downloadUrl: 'https://download.fedoraproject.org/pub/fedora/linux/releases/40/Workstation/x86_64/iso/Fedora-Workstation-Live-x86_64-40-1.14.iso',
                    architecture: 'x64'
                }
            ]
        },
        {
            id: 'windows11',
            name: 'Windows 11',
            description: 'The latest version of Windows.',
            website: 'https://microsoft.com',
            category: 'Windows',
            versions: [
                {
                    version: '23H2',
                    releaseDate: '2023-10-31',
                    downloadUrl: 'https://software.download.prss.microsoft.com/dbazure/Win11_23H2_English_x64v2.iso', // Note: These links expire, this is a placeholder
                    architecture: 'x64'
                }
            ]
        },
        {
            id: 'memtest86',
            name: 'MemTest86',
            description: 'Memory testing software.',
            website: 'https://www.memtest86.com/',
            category: 'Utility',
            versions: [
                {
                    version: '10.7',
                    releaseDate: '2024-01-01',
                    downloadUrl: 'https://www.memtest86.com/downloads/memtest86-usb.zip',
                    architecture: 'x64'
                }
            ]
        }
    ];

    private constructor() {
        this.catalog = this.DEFAULT_CATALOG;
    }

    public static getInstance(): DistroCatalogService {
        if (!DistroCatalogService.instance) {
            DistroCatalogService.instance = new DistroCatalogService();
        }
        return DistroCatalogService.instance;
    }

    public async getCatalog(): Promise<Distro[]> {
        if (this.catalog === this.DEFAULT_CATALOG) {
            await this.refreshCatalog();
        }
        return this.catalog;
    }

    public async refreshCatalog(): Promise<void> {
        try {
            // Fetch from a public JSON endpoint (using a Gist or similar for now)
            // This is a placeholder URL that would point to a real maintained catalog
            const CATALOG_URL = 'https://raw.githubusercontent.com/usb-commander/catalog/main/distros.json';
            
            const data = await this.fetchJson<Distro[]>(CATALOG_URL);
            if (data && Array.isArray(data)) {
                this.catalog = data;
            } else {
                // Fallback if fetch fails or returns invalid data
                this.catalog = this.DEFAULT_CATALOG;
            }
        } catch (error) {
            console.error('Failed to fetch catalog:', error);
            // Fallback to default
            this.catalog = this.DEFAULT_CATALOG;
        }
    }

    private fetchJson<T>(url: string): Promise<T> {
        return new Promise((resolve, reject) => {
            https.get(url, (res) => {
                if (res.statusCode !== 200) {
                    reject(new Error(`Request failed with status code ${res.statusCode}`));
                    return;
                }

                let data = '';
                res.on('data', (chunk) => data += chunk);
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(data));
                    } catch (e) {
                        reject(e);
                    }
                });
            }).on('error', reject);
        });
    }

    public getDistroById(id: string): Distro | undefined {
        return this.catalog.find(d => d.id === id);
    }
}
