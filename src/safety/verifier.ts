import * as fs from 'fs';
import * as crypto from 'crypto';

export interface HashResult {
    md5: string;
    sha1: string;
    sha256: string;
}

export class ImageVerifier {
    
    public async calculateHashes(filePath: string, onProgress?: (percent: number) => void): Promise<HashResult> {
        return new Promise((resolve, reject) => {
            const md5 = crypto.createHash('md5');
            const sha1 = crypto.createHash('sha1');
            const sha256 = crypto.createHash('sha256');

            const stream = fs.createReadStream(filePath);
            const size = fs.statSync(filePath).size;
            let read = 0;

            stream.on('data', (chunk: string | Buffer) => {
                md5.update(chunk);
                sha1.update(chunk);
                sha256.update(chunk);
                
                read += chunk.length;
                if (onProgress) {
                    onProgress((read / size) * 100);
                }
            });

            stream.on('error', (err) => reject(err));

            stream.on('end', () => {
                resolve({
                    md5: md5.digest('hex'),
                    sha1: sha1.digest('hex'),
                    sha256: sha256.digest('hex')
                });
            });
        });
    }

    public verify(calculated: string, expected: string): boolean {
        return calculated.toLowerCase().trim() === expected.toLowerCase().trim();
    }
}
