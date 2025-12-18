/**
 * USB Commander – Plan Builder Tests
 */

import { PlanBuilder } from "../execution/plan-builder";
import type { UsbDevice } from "../core/types";

describe("PlanBuilder", () => {
  let builder: PlanBuilder;

  beforeEach(() => {
    builder = new PlanBuilder("linux");
  });

  describe("flash", () => {
    it("should generate flash plan for Linux", () => {
      const device = createMockDevice();
      const plan = builder.flash(device, "/path/to/image.iso", false);

      expect(plan.operation).toBe("flash");
      expect(plan.device).toBe(device);
      expect(plan.imagePath).toBe("/path/to/image.iso");
      expect(plan.steps.length).toBeGreaterThan(0);
      expect(plan.requiresElevation).toBe(true);
    });

    it("should include unmount steps", () => {
      const device = createMockDevice({
        partitions: [
          {
            index: 0,
            mountpoints: ["/mnt/usb"],
            sizeBytes: 1024 * 1024 * 1024,
          },
        ],
      });

      const plan = builder.flash(device, "/path/to/image.iso", false);

      const unmountStep = plan.steps.find(s => s.action === "unmount");
      expect(unmountStep).toBeDefined();
    });

    it("should include verification when requested", () => {
      const device = createMockDevice();
      const plan = builder.flash(device, "/path/to/image.iso", true);

      const verifyStep = plan.steps.find(s => s.action === "verify");
      expect(verifyStep).toBeDefined();
    });

    it("should mark destructive steps", () => {
      const device = createMockDevice();
      const plan = builder.flash(device, "/path/to/image.iso", false);

      const flashStep = plan.steps.find(s => s.action === "write");
      expect(flashStep?.destructive).toBe(true);
    });

    it("should generate proper commands for Linux", () => {
      const device = createMockDevice({ devicePath: "/dev/sdb" });
      const plan = builder.flash(device, "/path/to/image.iso", false);

      const writeStep = plan.steps.find(s => s.action === "write");
      expect(writeStep?.command).toContain("dd");
      expect(writeStep?.command).toContain("/dev/sdb");
    });
  });

  describe("backup", () => {
    it("should generate backup plan", () => {
      const device = createMockDevice();
      const plan = builder.backup(device, "/path/to/backup.img");

      expect(plan.operation).toBe("backup");
      expect(plan.steps.length).toBeGreaterThan(0);
    });

    it("should include dd command for Linux", () => {
      const device = createMockDevice({ devicePath: "/dev/sdb" });
      const plan = builder.backup(device, "/backup.img");

      const backupStep = plan.steps.find(s => s.action === "backup");
      expect(backupStep?.command).toContain("dd");
      expect(backupStep?.command).toContain("if=/dev/sdb");
      expect(backupStep?.command).toContain("of=/backup.img");
    });
  });

  describe("wipe", () => {
    it("should generate wipe plan", () => {
      const device = createMockDevice();
      const plan = builder.wipe(device);

      expect(plan.operation).toBe("wipe");
      expect(plan.steps.length).toBeGreaterThan(0);
      expect(plan.requiresElevation).toBe(true);
    });

    it("should mark all steps as destructive", () => {
      const device = createMockDevice();
      const plan = builder.wipe(device);

      const destructiveSteps = plan.steps.filter(s => s.destructive);
      expect(destructiveSteps.length).toBeGreaterThan(0);
    });
  });

  describe("platform-specific commands", () => {
    it("should generate macOS commands", () => {
      const macBuilder = new PlanBuilder("macos");
      const device = createMockDevice({ devicePath: "/dev/disk2", platform: "macos" });
      const plan = macBuilder.flash(device, "/path/to/image.iso", false);

      const writeStep = plan.steps.find(s => s.action === "write");
      expect(writeStep?.command).toContain("dd");
      expect(writeStep?.command).toContain("/dev/disk2");
    });

    it("should generate Windows placeholders", () => {
      const winBuilder = new PlanBuilder("windows");
      const device = createMockDevice({ platform: "windows" });
      const plan = winBuilder.flash(device, "C:\\image.iso", false);

      const writeStep = plan.steps.find(s => s.action === "write");
      expect(writeStep?.command).toContain("#");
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
