import * as fs from 'fs';
import * as util from 'util';

const open = util.promisify(fs.open);
const read = util.promisify(fs.read);
const write = util.promisify(fs.write);
const close = util.promisify(fs.close);
const fstat = util.promisify(fs.fstat);

export class RawDeviceHandler {
    /**
     * Reads a specific sector from a device.
     * @param devicePath Path to the device (e.g. /dev/sdb or \\.\PhysicalDrive1)
     * @param sector Sector number (LBA)
     * @param sectorSize Sector size (default 512)
     */
    public async readSector(devicePath: string, sector: number, sectorSize: number = 512): Promise<Buffer> {
        let fd: number | undefined;
        try {
            // 'rs' = Open file for reading in synchronous mode. Instructs the operating system to bypass the local file system cache.
            // On Windows, we might need just 'r' and rely on OS buffering or lack thereof for raw devices.
            // Note: On Windows, node fs can open \\.\PhysicalDriveN if running as Admin.
            const flags = process.platform === 'win32' ? 'r' : 'rs'; 
            fd = await open(devicePath, flags);
            
            const buffer = Buffer.alloc(sectorSize);
            const position = sector * sectorSize;
            
            const { bytesRead } = await read(fd, buffer, 0, sectorSize, position);
            
            if (bytesRead !== sectorSize) {
                throw new Error(`Incomplete read: expected ${sectorSize}, got ${bytesRead}`);
            }
            
            return buffer;
        } catch (error) {
            throw new Error(`Failed to read sector ${sector} from ${devicePath}: ${error}`);
        } finally {
            if (fd !== undefined) await close(fd);
        }
    }

    /**
     * Writes a buffer to a specific sector.
     * WARNING: Destructive operation.
     */
    public async writeSector(devicePath: string, sector: number, data: Buffer, sectorSize: number = 512): Promise<void> {
        if (data.length !== sectorSize) {
            throw new Error(`Data length (${data.length}) does not match sector size (${sectorSize})`);
        }

        let fd: number | undefined;
        try {
            // 'r+' = Open file for reading and writing.
            // 'rs+' = Open file for reading and writing in synchronous mode.
            const flags = process.platform === 'win32' ? 'r+' : 'rs+';
            fd = await open(devicePath, flags);
            
            const position = sector * sectorSize;
            
            const { bytesWritten } = await write(fd, data, 0, sectorSize, position);
            
            if (bytesWritten !== sectorSize) {
                throw new Error(`Incomplete write: expected ${sectorSize}, got ${bytesWritten}`);
            }
        } catch (error) {
            throw new Error(`Failed to write sector ${sector} to ${devicePath}: ${error}`);
        } finally {
            if (fd !== undefined) await close(fd);
        }
    }

    /**
     * Creates a backup of the entire device to a file.
     * @param devicePath Source device path
     * @param imagePath Target file path
     * @param sizeBytes Total size of device (for progress)
     * @param onProgress Callback for progress (0-100)
     */
    public async backupDevice(
        devicePath: string, 
        imagePath: string, 
        sizeBytes: number,
        onProgress?: (percent: number, speed: string) => void
    ): Promise<void> {
        const chunkSize = 4 * 1024 * 1024; // 4MB chunks
        const buffer = Buffer.alloc(chunkSize);
        
        let sourceFd: number | undefined;
        let targetFd: number | undefined;
        
        try {
            // Open Source (Device)
            const readFlags = process.platform === 'win32' ? 'r' : 'rs';
            sourceFd = await open(devicePath, readFlags);

            // Open Target (File)
            targetFd = await open(imagePath, 'w');

            let bytesProcessed = 0;
            const startTime = Date.now();
            let lastProgressTime = 0;

            while (bytesProcessed < sizeBytes) {
                // Calculate remaining bytes
                const remaining = sizeBytes - bytesProcessed;
                const currentChunkSize = Math.min(chunkSize, remaining);

                // Read
                const { bytesRead } = await read(sourceFd, buffer, 0, currentChunkSize, bytesProcessed);
                if (bytesRead === 0) break; // EOF

                // Write
                await write(targetFd, buffer, 0, bytesRead, null); // null position = append

                bytesProcessed += bytesRead;

                // Progress
                const now = Date.now();
                if (onProgress && (now - lastProgressTime > 500 || bytesProcessed === sizeBytes)) {
                    const percent = (bytesProcessed / sizeBytes) * 100;
                    const elapsedSeconds = (now - startTime) / 1000;
                    const speedBytesPerSec = bytesProcessed / elapsedSeconds;
                    const speedMbPerSec = (speedBytesPerSec / 1024 / 1024).toFixed(1);
                    
                    onProgress(percent, `${speedMbPerSec} MB/s`);
                    lastProgressTime = now;
                }
            }
        } catch (error) {
            throw new Error(`Backup failed: ${error}`);
        } finally {
            if (sourceFd !== undefined) await close(sourceFd);
            if (targetFd !== undefined) await close(targetFd);
        }
    }

    /**
     * Wipes the device by writing zeros.
     * @param devicePath Target device path
     * @param sizeBytes Size to wipe (or first N bytes)
     * @param onProgress Callback
     */
    public async wipeDevice(
        devicePath: string,
        sizeBytes: number,
        onProgress?: (percent: number, speed: string) => void
    ): Promise<void> {
        const chunkSize = 4 * 1024 * 1024; // 4MB
        const buffer = Buffer.alloc(chunkSize, 0); // Zero filled

        let fd: number | undefined;

        try {
            const flags = process.platform === 'win32' ? 'r+' : 'rs+';
            fd = await open(devicePath, flags);

            let bytesProcessed = 0;
            const startTime = Date.now();
            let lastProgressTime = 0;

            while (bytesProcessed < sizeBytes) {
                const remaining = sizeBytes - bytesProcessed;
                const currentChunkSize = Math.min(chunkSize, remaining);

                const { bytesWritten } = await write(fd, buffer, 0, currentChunkSize, bytesProcessed);
                
                bytesProcessed += bytesWritten;

                const now = Date.now();
                if (onProgress && (now - lastProgressTime > 500 || bytesProcessed === sizeBytes)) {
                    const percent = (bytesProcessed / sizeBytes) * 100;
                    const elapsedSeconds = (now - startTime) / 1000;
                    const speedBytesPerSec = bytesProcessed / elapsedSeconds;
                    const speedMbPerSec = (speedBytesPerSec / 1024 / 1024).toFixed(1);
                    
                    onProgress(percent, `${speedMbPerSec} MB/s`);
                    lastProgressTime = now;
                }
            }
        } catch (error) {
            throw new Error(`Wipe failed: ${error}`);
        } finally {
            if (fd !== undefined) await close(fd);
        }
    }
}
