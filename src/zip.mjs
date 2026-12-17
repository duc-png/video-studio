import { crc32 } from 'node:zlib';
import { PROJECT_ARCHIVE_LIMITS } from '../../openmotion/shared/project-archive.ts';
import { readProjectZip } from '../../openmotion/shared/project-zip.ts';

export function makeNativeZip(files) {
  if (files.size > PROJECT_ARCHIVE_LIMITS.files) throw new Error('ZIP vượt giới hạn số tệp của OpenMotion.');
  const local = [];
  const central = [];
  let offset = 0;
  let directorySize = 0;
  for (const [path, bytes] of files) {
    const name = Buffer.from(path, 'utf8');
    const checksum = crc32(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(0x0021, 12);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    local.push(header, name, bytes);
    central.push(entry, name);
    offset += header.length + name.length + bytes.length;
    directorySize += entry.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  if (offset + directorySize + end.length > PROJECT_ARCHIVE_LIMITS.bytes) throw new Error('ZIP vượt giới hạn dung lượng của OpenMotion.');
  const zip = Buffer.concat([...local, ...central, end]);
  const decoded = readProjectZip(zip);
  if (decoded.size !== files.size || ![...files].every(([name, data]) => decoded.get(name)?.equals(data))) {
    throw new Error('Trình đọc ZIP của OpenMotion không đọc lại được đầy đủ các tệp.');
  }
  return zip;
}
