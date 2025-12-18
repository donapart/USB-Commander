/**
 * USB Commander – Safety Policy Tests
 */

import { DefaultSafetyPolicy } from "../safety/policy";
import type { UsbDevice } from "../core/types";
import { DEFAULT_SAFETY_CONFIG } from "../core/types";

describe("DefaultSafetyPolicy", () => {
  let policy: DefaultSafetyPolicy;

  beforeEach(() => {
    policy = new DefaultSafetyPolicy(DEFAULT_SAFETY_CONFIG);
  });

  describe("isBlocked", () => {
    it("should block system disks", () => {
      const device: UsbDevice = createMockDevice({
        isSystemDisk: true,
      });

      expect(policy.isBlocked(device)).toBe(true);
    });

    it("should block non-USB non-removable devices", () => {
      const device: UsbDevice = createMockDevice({
        busType: "sata",
        removable: false,
      });

      expect(policy.isBlocked(device)).toBe(true);
    });

    it("should block devices larger than maxSizeGb", () => {
      const device: UsbDevice = createMockDevice({
        sizeBytes: 3 * 1024 * 1024 * 1024 * 1024, // 3TB
      });

      expect(policy.isBlocked(device)).toBe(true);
    });

    it("should not block valid USB devices", () => {
      const device: UsbDevice = createMockDevice({
        busType: "usb",
        removable: true,
        sizeBytes: 32 * 1024 * 1024 * 1024, // 32GB
      });

      expect(policy.isBlocked(device)).toBe(false);
    });
  });

  describe("check", () => {
    it("should detect system disks", () => {
      const device: UsbDevice = createMockDevice({
        isSystemDisk: true,
      });

      const result = policy.check(device);

      expect(result.blocked).toBe(true);
      expect(result.details.isSystemDisk).toBe(true);
      expect(result.reasons).toContain("System-Disk");
    });

    it("should warn about unknown bus types", () => {
      const device: UsbDevice = createMockDevice({
        busType: "unknown",
      });

      const result = policy.check(device);

      expect(result.hasWarnings).toBe(true);
      expect(result.reasons.some(r => r.includes("Bus-Typ unbekannt"))).toBe(true);
    });

    it("should warn about mounted partitions", () => {
      const device: UsbDevice = createMockDevice({
        partitions: [
          {
            index: 0,
            mountpoints: ["/mnt/usb"],
            sizeBytes: 1024 * 1024 * 1024,
          },
        ],
      });

      const result = policy.check(device);

      expect(result.hasWarnings).toBe(true);
      expect(result.reasons.some(r => r.includes("gemountet"))).toBe(true);
    });

    it("should not warn about safe USB devices", () => {
      const device: UsbDevice = createMockDevice({
        busType: "usb",
        removable: true,
        sizeBytes: 16 * 1024 * 1024 * 1024, // 16GB
        partitions: [],
      });

      const result = policy.check(device);

      expect(result.blocked).toBe(false);
      expect(result.hasWarnings).toBe(false);
      expect(result.level).toBe("safe");
    });
  });

  describe("getConfirmText", () => {
    it("should generate confirm text for Linux", () => {
      const device: UsbDevice = createMockDevice({
        platform: "linux",
        devicePath: "/dev/sdb",
      });

      const text = policy.getConfirmText(device);

      expect(text).toBe("ERASE /dev/sdb");
    });

    it("should generate confirm text for Windows", () => {
      const device: UsbDevice = createMockDevice({
        platform: "windows",
        id: "1-abc123",
      });

      const text = policy.getConfirmText(device);

      expect(text).toBe("ERASE Disk 1");
    });
  });

  describe("validateConfirm", () => {
    it("should validate correct confirmation", () => {
      const device: UsbDevice = createMockDevice({
        platform: "linux",
        devicePath: "/dev/sdb",
      });

      const isValid = policy.validateConfirm(device, "ERASE /dev/sdb");

      expect(isValid).toBe(true);
    });

    it("should reject incorrect confirmation", () => {
      const device: UsbDevice = createMockDevice({
        platform: "linux",
        devicePath: "/dev/sdb",
      });

      const isValid = policy.validateConfirm(device, "erase /dev/sdb");

      expect(isValid).toBe(false);
    });

    it("should reject wrong device confirmation", () => {
      const device: UsbDevice = createMockDevice({
        platform: "linux",
        devicePath: "/dev/sdb",
      });

      const isValid = policy.validateConfirm(device, "ERASE /dev/sdc");

      expect(isValid).toBe(false);
    });
  });
});

/**
 * Helper: Creates a mock UsbDevice
 */
function createMockDevice(overrides: Partial<UsbDevice> = {}): UsbDevice {
  return {
    id: "test-device-1",
    label: "Test USB Drive",
    devicePath: "/dev/sdb",
    rawWritePath: "/dev/sdb",
    sizeBytes: 32 * 1024 * 1024 * 1024, // 32GB
    busType: "usb",
    removable: true,
    platform: "linux",
    isSystemDisk: false,
    dangerLevel: "safe",
    dangerReasons: [],
    partitions: [],
    metadata: {},
    ...overrides,
  };
}
