# Changelog

## [1.2.0] - 2025-12-19

### 🎯 Neue Features: Sicherheit & Zuverlässigkeit

#### Risiko-Analyse System
- **RiskAnalyzer**: 0-100 Risiko-Score vor jeder Operation
  - System-Disk Erkennung (90 Punkte)
  - Größen-Anomalien (>256GB = 20 Punkte)
  - Bus-Typ Prüfung (nicht-USB = 60 Punkte)
  - Fehlende Seriennummer (10 Punkte)
  - Aktive Mountpoints (15 Punkte)
  - Destruktive Operationen (25 Punkte)
- Farbkodierte Risiko-Stufen: 🟢 Safe → 🔴 Critical
- Markdown-Report mit detaillierten Faktoren
- Automatischer Abbruch bei kritischem Risiko

#### Trust Store
- Hardware-basierte Geräteidentifikation
- Seriennummer + Vendor + Model Fingerprint
- Notiz-Funktion für eigene Labels
- Warnung bei unbekannten Geräten
- Persistente Speicherung in `trusted-devices.json`

#### Auto-Unmount
- Automatisches Trennen vor Schreibvorgängen
- Plattform-spezifische Implementierung (Windows/Linux/macOS)
- Benutzerbestätigung bei gemounteten Partitionen

### 💿 Neue Engines

#### Factory Reset (DiskManager)
- **Windows**: Diskpart-basiert mit clean + exFAT format
- **Linux**: wipefs + parted + mkfs.exfat
- **macOS**: diskutil eraseDisk
- Vollständiges Zurücksetzen auf Werkseinstellungen

#### Netboot.xyz
- Automatischer Download von netboot.xyz Image
- PXE-Boot Umgebung auf USB
- Integration mit DownloaderEngine

#### Windows To Go
- Vollautomatische Windows-auf-USB Installation (nur Windows)
- ISO-Mounting + WIM-Extraktion + DISM Apply
- Bootfähig mit bcdboot
- PowerShell-Automatisierung

#### Clone Engine
- 1:N USB-Stick Kloning
- Native Performance (Windows: Direct I/O, Linux/macOS: dd)
- Fortschrittsanzeige pro Gerät
- Optionale Verifizierung

### 🔧 Erweiterte Features

#### Device Details
- Vollständige Hardware-Info: Vendor, Model, Serial, Bus-Type
- Partitions-Details: FS-Type, Label, Größe, Mountpoints
- Trust-Status Anzeige
- Markdown-formatierte Übersicht

#### Raspberry Pi Headless Setup
- SSH aktivieren (`ssh` Datei)
- User-Konfiguration (`userconf.txt` mit OpenSSL SHA-512 Hash)
- WiFi-Setup (`wpa_supplicant.conf`)
- Automatische Boot-Partition Erkennung

#### Image Verification
- MD5, SHA1, SHA256 Hash-Berechnung
- Fortschrittsanzeige
- Hash-Vergleich mit Sollwerten
- Markdown-Report

### 🔐 Sicherheits-Verbesserungen
- Risiko-Analyse wird automatisch vor jeder Flash-Operation ausgeführt
- Trust-basierte Geräte-Verifizierung
- Auto-Unmount verhindert "Gerät ist beschäftigt"-Fehler
- Native Backup/Wipe mit Fortschrittsanzeige und Geschwindigkeit

### 🛠 Technische Verbesserungen
- Neue Module:
  - `src/engines/disk-manager.ts`
  - `src/engines/netboot.ts`
  - `src/engines/windows-to-go.ts`
  - `src/engines/clone.ts`
  - `src/engines/rpi.ts`
  - `src/safety/risk-analyzer.ts`
  - `src/safety/trust-store.ts`
  - `src/safety/unmounter.ts`
  - `src/safety/verifier.ts`
- Erweiterte `RawDeviceHandler`: `backupDevice()`, `wipeDevice()`
- Buffer-Typ-Annotationen für Stream-Handler
- Fixed: DownloaderEngine API-Aufruf (`download` vs `downloadFile`)

### 📋 Neue Commands
- `USB: Factory Reset` - Gerät auf Werkseinstellungen zurücksetzen
- `USB: Create Netboot Stick` - Netboot.xyz auf USB flashen
- `USB: Windows To Go` - Bootfähiges Windows auf USB
- `USB: Secure Wipe` - Vollständiges Überschreiben mit Nullen
- `USB: Clone Device` - 1:N Kloning
- `Device Details` - Hardware- und Partitions-Info
- `Als vertrauenswürdig markieren` - Gerät zum Trust Store hinzufügen
- `Aus Vertrauensliste entfernen` - Gerät aus Trust Store entfernen
- `RPi: Headless Setup` - Raspberry Pi SSH/WiFi Konfiguration
- `Verify Image Hash` - Checksummen berechnen und prüfen

### 🐛 Bugfixes
- TypeScript-Fehler: Template-Literal-Syntax in PowerShell-Skripten behoben
- Fehlende `path` und `os` Imports in commands/index.ts
- Ungültige `requiresElevation`-Property entfernt
- Buffer-Typ-Annotationen in Stream-Handlern korrigiert

## [1.0.0] - 2025-12-18

### Initiales Release
- USB-Geräte-Erkennung für Windows, Linux, macOS
- ISO/IMG Flash-Funktion
- Distro Library mit Download-Manager
- Ventoy Support
- QEMU Test-Boot
- Safety Guards & Audit Logging
- Persistence Creator
- Unattended Installation Generator
- Native MBR/GPT Raw Access
