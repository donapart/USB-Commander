# Safety & Best Practices

USB Commander includes powerful safety features to protect your data. Learn how to use them effectively!

## Safety Policy

USB Commander uses a 3-tier safety system:

### 🔴 Blocked Operations

These operations are **completely blocked**:
- System disks (OS drives)
- Disks over 2048 GB (configurable)
- Invalid/unrecognized devices

### 🟡 Warning Operations

These require **extra confirmation**:
- Devices between 128-512 GB
- Devices with important-sounding names
- Recently mounted devices

### 🟢 Safe Operations

Standard USB drives under 128 GB proceed with normal confirmation.

## Confirmation Modes

Configure how USB Commander asks for confirmation:

### Typed Confirmation (Default)

Most secure! Type a random code to confirm:
```
Type "xk9p" to confirm
```

### Dialog Confirmation

Simple "Yes/No" button confirmation.

### Both

Requires both dialog AND typed confirmation.

### Configuration

Open Settings → Extensions → USB Commander → Safety → Confirmation Mode

## Execution Plans

Before any destructive operation, USB Commander shows you exactly what will happen:

```
Execution Plan
==============
1. Unmount /dev/sdb1
2. Write ubuntu.iso to /dev/sdb (3.4 GB)
3. Verify checksum (optional)
4. Eject device

Estimated time: 5-10 minutes
```

Review carefully before confirming!

## Audit Logging

Every operation is logged for accountability:

- What was done
- When it was done
- Who did it
- Which device was affected
- Success/failure status

View logs: **USB: Show Audit Log**

## Backup & Recovery

### Automatic Backups

Enable automatic backups before dangerous operations:

Settings → USB Commander → Backup → Auto-backup

### Manual Backups

Right-click a device → **Backup Device**

Creates a full image you can restore later.

### Recovery

If something goes wrong:
1. Run **USB: Show Recovery**
2. Select the failed operation
3. Choose **Rollback** (if backup available)

## Best Practices

✅ **DO:**
- Always backup important data first
- Verify checksums for downloaded ISOs
- Review execution plans carefully
- Keep audit logs for compliance
- Test in QEMU before booting

❌ **DON'T:**
- Rush through confirmation dialogs
- Ignore size/name warnings
- Flash to devices you're not 100% sure about
- Disable safety features without good reason

## Next Steps

You're now ready to use USB Commander safely and confidently! Explore advanced features or start flashing.
