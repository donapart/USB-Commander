import * as fs from 'fs';
import * as util from 'util';

const open = util.promisify(fs.open);
const read = util.promisify(fs.read);
const write = util.promisify(fs.write);
const close = util.promisify(fs.close);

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
}
