# USB Commander

**Professional USB Management for VS Code**

Flash ISOs, manage Ventoy, test with QEMU – with bulletproof Safety Guards and Audit Logging.

## Features

- 🔍 **Smart Discovery** – Erkennt USB-Geräte auf Windows, Linux & macOS
- 🛡️ **Safety Guards** – Blockiert System-Disks, warnt bei kritischen Operationen
- ⚡ **Flash Images** – ISO/IMG direkt auf USB schreiben (dd, balenaEtcher-kompatibel)
- � **Distro Library** – Integrierter Katalog für Ubuntu, Fedora, Windows & Tools
- 💾 **Persistence** – Erstelle `casper-rw` Persistence-Dateien für Live-Linux
- 🤖 **Unattended** – Generiere `autoinstall.yaml` & `autounattend.xml` Configs
- 📦 **Ventoy Support** – Multi-Boot USB mit einem Klick
- 🧪 **QEMU Test-Boot** – USB vor dem Neustart testen
- 📋 **Audit Logging** – JSONL-basiertes Logging aller Operationen
- 🌐 **Remote-Ready** – Funktioniert auch über SSH/WSL/Container
- 📂 **File Explorer** – Dateien auf dem USB-Stick direkt bearbeiten

## Quick Start

1. Extension installieren
2. Activity Bar → USB Commander
3. **Distro Library**: ISO auswählen & herunterladen
4. **Devices**: Rechtsklick auf Gerät → Flash/Backup/Test
5. **Jobs**: Fortschritt überwachen

## Advanced Features

### Distro Library
Lade aktuelle Linux-Distributionen und Tools direkt herunter.
- Ubuntu LTS, Fedora, Windows 11, MemTest86
- Automatische Checksummen-Prüfung

### Persistence Creator
Erstelle eine persistente Speicherdatei für Live-Systeme.
- Unterstützt `casper-rw` (Ubuntu) und `persistence.dat` (Debian/Ventoy)
- Wähle Größe (z.B. 4GB) und Zielort

### Unattended Installation
Generiere Konfigurationsdateien für die automatische Installation.
- **Ubuntu**: `autoinstall.yaml` (Cloud-Init)
- **Windows**: `autounattend.xml` (Answer File)
- Konfiguriere Hostname, User und Passwort im Wizard

### Native Raw Access
Direkter Zugriff auf Sektorebene (MBR/GPT) ohne externe Tools.
- `Debug: Read MBR` zum Analysieren des Bootsektors

## Safety-Konzept

### Blockiert (🚫)
- System-/Boot-Disk
- Nicht-USB Bus ohne Removable-Flag
- Größe > 2TB

### Warnung (⚠️)
- Bus-Typ unbekannt
- Aktive Mountpoints
- Ungewöhnliche Größe

### Bestätigung
Vor destruktiven Operationen muss ein Bestätigungscode eingegeben werden:
```
Tippe "ERASE /dev/sdb" zur Bestätigung
```

## Architektur

```
USB Commander
├── Core Types      (UsbDevice, Job, ExecutionPlan)
├── Discovery       (Windows/Linux/macOS Adapter)
├── Safety          (Policy + Confirmation)
├── Execution       (Jobs + Terminal Runner + Audit)
└── Extension       (Commands + TreeViews)
```

## Settings

| Setting | Default | Beschreibung |
|---------|---------|--------------|
| `usbCommander.safety.maxSizeGb` | 2048 | Max. Gerätegröße (GB) |
| `usbCommander.safety.confirmationMode` | typed | Bestätigungsmodus |
| `usbCommander.flash.verifyAfter` | false | Nach Flash verifizieren |
| `usbCommander.paths.qemu` | - | Pfad zu QEMU |
| `usbCommander.audit.enabled` | true | Audit-Logging aktiv |

## Commands

| Command | Shortcut | Beschreibung |
|---------|----------|--------------|
| `USB: Scan Devices` | Ctrl+Shift+U | Geräte scannen |
| `USB: Flash Image` | - | Image auf USB schreiben |
| `USB: Flash Wizard` | Ctrl+Shift+F | Geführter Flash-Assistent |
| `USB: Backup Device` | - | Gerät als Image sichern |
| `USB: Create Persistence` | - | Persistence-Datei erstellen |
| `USB: Generate Unattended` | - | Auto-Install Config generieren |
| `USB: Test Boot (QEMU)` | - | USB in QEMU testen |
| `USB: Health Check` | - | Gerät prüfen |

## Development

```bash
npm install
npm run build
# F5 in VS Code zum Debuggen
```

## License

MIT
