# Advanced Features

Now that you know the basics, let's explore USB Commander's powerful features!

## 🐧 Distro Library
Stop searching for ISOs manually. The built-in library lets you:
- Browse curated lists of Linux distros and tools.
- Download verified ISOs directly.
- Automatically verify checksums.

## 💾 Persistence Creator
Want to save files and settings in a Live Linux session?
1. Run command `USB: Create Persistence File`.
2. Choose size (e.g., 4096 MB).
3. Save as `casper-rw` (Ubuntu) or `persistence.dat`.
4. Copy to your Ventoy stick or flash alongside your ISO.

## 🤖 Unattended Installation
Deploy OSes faster by automating the setup.
1. Run command `USB: Generate Unattended Config`.
2. Choose **Ubuntu** or **Windows**.
3. Enter Hostname, User, and Password.
4. The extension generates `autoinstall.yaml` or `autounattend.xml`.
5. Place this file on your installation media.

## 📂 File Explorer
Manage files on your USB stick without leaving VS Code.
- Right-click a device -> **Explore Files**.
- The partition is mounted and added to your workspace.
- Edit `grub.cfg`, `ventoy.json`, or copy files directly.

## Ventoy Multi-Boot

Ventoy allows you to copy multiple ISOs to one USB drive and boot from any of them.

### Installing Ventoy

1. Right-click your device
2. Select **Install Ventoy**
3. Confirm the operation
4. Wait for installation to complete

### Adding ISOs to Ventoy

Once Ventoy is installed:
1. Run **USB: Add ISO to Ventoy**
2. Select an ISO file
3. The ISO is copied to your Ventoy drive
4. Repeat for more ISOs!

### Managing ISOs

- **List ISOs**: See all ISOs on your Ventoy drive
- **Delete ISO**: Remove unwanted ISOs
- **Update Ventoy**: Upgrade to the latest version

## QEMU Testing

Test your bootable USB or ISO without rebooting!

### Test a USB Drive

1. Right-click your device
2. Select **Test Boot (QEMU)**
3. Configure RAM and UEFI/BIOS mode
4. Watch it boot in a virtual machine

### Test an ISO Directly

Run **USB: Test ISO (QEMU)** to boot an ISO file without flashing.

## Profiles

Automate complex workflows with profiles!

### What are Profiles?

Profiles are JSON files that define a series of steps:
- Flash an ISO
- Verify the result
- Inject files
- Run scripts

### Creating a Profile

1. Run **USB: Create Profile**
2. Define steps in JSON format
3. Save to `.usb-commander/profiles/`

### Applying a Profile

1. Open the Profiles view
2. Right-click a profile
3. Select **Apply Profile**
4. Choose your target device

## Next Steps

Explore:
- Backup & Recovery
- Multi-Device Operations
- Boot Menu Editing
- ISO Verification
