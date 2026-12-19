import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * Read one named entry from a ZIP (GitHub artifacts always arrive zipped; node:zlib has no
 * container reader). Returns null when the archive is malformed or has no such entry.
 * shortcut: no ZIP64 or encryption, switch to a zip library if artifacts ever need them.
 */
export function readZipEntry(buf: Buffer, entryName: string): string | null {
  try {
    let end = buf.length - 22;
    while (end >= 0 && buf.readUInt32LE(end) !== EOCD) end--;
    if (end < 0) return null;
    const entries = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    for (let i = 0; i < entries; i++) {
      if (buf.readUInt32LE(at) !== CENTRAL) return null;
      const method = buf.readUInt16LE(at + 10);
      const size = buf.readUInt32LE(at + 20);
      const nameLen = buf.readUInt16LE(at + 28);
      const local = buf.readUInt32LE(at + 42);
      if (buf.toString('utf8', at + 46, at + 46 + nameLen) === entryName) {
        if (buf.readUInt32LE(local) !== LOCAL) return null;
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + size);
        if (method === 0) return data.toString('utf8');
        return method === 8 ? inflateRawSync(data).toString('utf8') : null;
      }
      at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    }
    return null;
  } catch {
    return null;
  }
}
