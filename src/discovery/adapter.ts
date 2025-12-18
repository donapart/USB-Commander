/**
 * USB Commander – Discovery Adapter Interface
 */

import type { UsbDevice, Platform } from "../core/types";

/**
 * Discovery Adapter Interface
 */
export interface DiscoveryAdapter {
  readonly platform: Platform;
  scan(): Promise<UsbDevice[]>;
  hydrate?(device: UsbDevice): Promise<UsbDevice>;
}

/**
 * Discovery Error
 */
export class DiscoveryError extends Error {
  constructor(
    message: string,
    public readonly platform: Platform,
    public readonly cause?: unknown
  ) {
    super(`[${platform}] ${message}`);
    this.name = "DiscoveryError";
  }
}

/**
 * Factory für plattformspezifischen Adapter
 */
export async function getDiscoveryAdapter(platform: Platform): Promise<DiscoveryAdapter> {
  switch (platform) {
    case "windows": {
      const { WindowsDiscoveryAdapter } = await import("./windows");
      return new WindowsDiscoveryAdapter();
    }
    case "linux": {
      const { LinuxDiscoveryAdapter } = await import("./linux");
      return new LinuxDiscoveryAdapter();
    }
    case "macos": {
      const { MacOSDiscoveryAdapter } = await import("./macos");
      return new MacOSDiscoveryAdapter();
    }
    default:
      throw new DiscoveryError(`Unsupported platform: ${platform}`, platform);
  }
}
