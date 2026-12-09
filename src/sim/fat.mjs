// A FAT16 SD-card image built from a list of files, kept sparse in memory.
// Layout follows Microsoft's "FAT: General Overview of On-Disk Format" (v1.03):
// an MBR with one partition, a boot sector (BPB), two FATs, a fixed root
// directory and the data area. Names are stored as 8.3 short names (no long
// file names), which is what the Arduino SD library reads.

export const SECTOR = 512;

const PARTITION_START = 2048;          // first sector of the FAT16 partition
const VOLUME_SECTORS = 131072;         // 64 MiB volume
const SECTORS_PER_CLUSTER = 4;         // 2 KiB clusters -> ~32 700 clusters (FAT16 range)
const RESERVED_SECTORS = 4;
const FAT_COUNT = 2;
const ROOT_ENTRIES = 512;
const ROOT_SECTORS = (ROOT_ENTRIES * 32) / SECTOR;
const FAT_SECTORS = Math.ceil(((VOLUME_SECTORS / SECTORS_PER_CLUSTER) + 2) * 2 / SECTOR);
const FAT_START = PARTITION_START + RESERVED_SECTORS;
const ROOT_START = FAT_START + FAT_COUNT * FAT_SECTORS;
const DATA_START = ROOT_START + ROOT_SECTORS;
const CLUSTER_COUNT = Math.floor((PARTITION_START + VOLUME_SECTORS - DATA_START) / SECTORS_PER_CLUSTER);
export const CARD_SECTORS = PARTITION_START + VOLUME_SECTORS;

// 8.3 name: "rpnCalc.bmp" -> "RPNCALC BMP". Throws for names that don't fit.
export function shortName(name) {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).toUpperCase();
  const ext = (dot > 0 ? name.slice(dot + 1) : '').toUpperCase();
  const valid = /^[A-Z0-9_$~!#%&\-{}()@'`^]+$/;
  if (!base || base.length > 8 || ext.length > 3 || !valid.test(base) || (ext && !valid.test(ext))) {
    throw new Error(`"${name}" is not a valid 8.3 file name for the SD card`);
  }
  return base.padEnd(8, ' ') + ext.padEnd(3, ' ');
}

// FAT date/time for 17 Dec 2025 12:00 (fixed, so images are reproducible).
const FAT_DATE = ((2025 - 1980) << 9) | (12 << 5) | 17;
const FAT_TIME = 12 << 11;

function dirEntry(name11, attr, cluster, size) {
  const e = new Uint8Array(32);
  for (let i = 0; i < 11; i++) e[i] = name11.charCodeAt(i);
  e[11] = attr;
  const v = new DataView(e.buffer);
  v.setUint16(14, FAT_TIME, true); v.setUint16(16, FAT_DATE, true);   // created
  v.setUint16(18, FAT_DATE, true);                                     // accessed
  v.setUint16(22, FAT_TIME, true); v.setUint16(24, FAT_DATE, true);   // written
  v.setUint16(26, cluster, true);
  v.setUint32(28, size, true);
  return e;
}

export class SdImage {
  constructor() {
    this.sectors = new Map();          // sector number -> Uint8Array(512); missing = zeros
  }

  read(sector) {
    return this.sectors.get(sector) ?? new Uint8Array(SECTOR);
  }

  write(sector, data) {
    this.sectors.set(sector, Uint8Array.from(data.subarray(0, SECTOR)));
  }

  writeBytes(start, bytes) {
    for (let off = 0; off < bytes.length; off += SECTOR) {
      const block = new Uint8Array(SECTOR);
      block.set(bytes.subarray(off, off + SECTOR));
      this.sectors.set(start + off / SECTOR, block);
    }
  }

  // ---------- reading back (tests and debugging) ----------

  fatEntry(cluster) {
    const s = this.read(FAT_START + Math.floor((cluster * 2) / SECTOR));
    return new DataView(s.buffer).getUint16((cluster * 2) % SECTOR, true);
  }

  readCluster(cluster) {
    const out = new Uint8Array(SECTORS_PER_CLUSTER * SECTOR);
    const first = DATA_START + (cluster - 2) * SECTORS_PER_CLUSTER;
    for (let i = 0; i < SECTORS_PER_CLUSTER; i++) out.set(this.read(first + i), i * SECTOR);
    return out;
  }

  readChain(cluster) {
    const parts = [];
    for (let c = cluster, guard = 0; c >= 2 && c < 0xfff8 && guard < CLUSTER_COUNT; c = this.fatEntry(c), guard++) {
      parts.push(this.readCluster(c));
    }
    const out = new Uint8Array(parts.length * SECTORS_PER_CLUSTER * SECTOR);
    parts.forEach((p, i) => out.set(p, i * p.length));
    return out;
  }

  // Entries of a directory ('' = root): [{ name: 'RPNCALC.BMP', dir, cluster, size }]
  list(path = '') {
    let raw = new Uint8Array(ROOT_SECTORS * SECTOR);
    for (let i = 0; i < ROOT_SECTORS; i++) raw.set(this.read(ROOT_START + i), i * SECTOR);
    for (const part of path.split('/').filter(Boolean)) {
      const hit = parseDir(raw).find((e) => e.dir && e.name === part.toUpperCase());
      if (!hit) return null;
      raw = this.readChain(hit.cluster);
    }
    return parseDir(raw);
  }

  readFile(path) {
    const parts = path.split('/').filter(Boolean);
    const name = parts.pop().toUpperCase();
    const entry = this.list(parts.join('/'))?.find((e) => !e.dir && e.name === name);
    return entry ? this.readChain(entry.cluster).slice(0, entry.size) : null;
  }
}

function parseDir(raw) {
  const out = [];
  for (let off = 0; off + 32 <= raw.length; off += 32) {
    const first = raw[off];
    if (first === 0) break;
    if (first === 0xe5) continue;
    const attr = raw[off + 11];
    if (attr === 0x0f || attr & 0x08) continue;                     // long-name pieces, volume label
    const base = String.fromCharCode(...raw.subarray(off, off + 8)).trimEnd();
    const ext = String.fromCharCode(...raw.subarray(off + 8, off + 11)).trimEnd();
    if (base === '.' || base === '..') continue;
    const v = new DataView(raw.buffer, raw.byteOffset + off, 32);
    out.push({ name: ext ? `${base}.${ext}` : base, dir: !!(attr & 0x10), cluster: v.getUint16(26, true), size: v.getUint32(28, true) });
  }
  return out;
}

// files: [{ path: 'system/icons/standard/app32.bmp', data: Uint8Array }]
// dirs:  extra empty folders, e.g. ['system/program'].
export function buildSdImage(files, dirs = []) {
  // Folder tree.
  const root = { children: new Map(), files: [] };
  const folder = (path) => {
    let node = root;
    for (const part of path.split('/').filter(Boolean)) {
      const key = shortName(part);
      if (!node.children.has(key)) node.children.set(key, { children: new Map(), files: [] });
      node = node.children.get(key);
    }
    return node;
  };
  for (const d of dirs) folder(d);
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    const name = parts.pop();
    const node = folder(parts.join('/'));
    const key = shortName(name);
    if (node.files.some((x) => x.key === key)) throw new Error(`Two files map to the same 8.3 name: ${f.path}`);
    node.files.push({ key, data: f.data });
  }

  const img = new SdImage();
  const fat = new Uint16Array(CLUSTER_COUNT + 2);
  fat[0] = 0xfff8; fat[1] = 0xffff;
  let next = 2;
  const clusterBytes = SECTORS_PER_CLUSTER * SECTOR;
  const allocate = (bytes) => {
    const n = Math.max(1, Math.ceil(bytes / clusterBytes));
    if (next + n > CLUSTER_COUNT + 2) throw new Error('SD image is full');
    const first = next;
    for (let i = 0; i < n; i++) fat[first + i] = i === n - 1 ? 0xffff : first + i + 1;
    next += n;
    return first;
  };
  const clusterSector = (c) => DATA_START + (c - 2) * SECTORS_PER_CLUSTER;

  // Writes a directory's entries (and, recursively, its children); returns its first cluster (0 = root).
  const writeDir = (node, selfCluster, parentCluster) => {
    const entries = [];
    if (selfCluster) {
      entries.push(dirEntry('.          ', 0x10, selfCluster, 0));
      entries.push(dirEntry('..         ', 0x10, parentCluster, 0));
    }
    const childDirs = [];
    for (const [key, child] of node.children) {
      const bytes = (child.children.size + child.files.length + 2) * 32;
      const cluster = allocate(bytes);
      entries.push(dirEntry(key, 0x10, cluster, 0));
      childDirs.push([child, cluster]);
    }
    for (const f of node.files) {
      const cluster = f.data.length ? allocate(f.data.length) : 0;
      if (cluster) img.writeBytes(clusterSector(cluster), f.data);
      entries.push(dirEntry(f.key, 0x20, cluster, f.data.length));
    }
    const raw = new Uint8Array(Math.max(1, entries.length) * 32);
    entries.forEach((e, i) => raw.set(e, i * 32));
    if (selfCluster) {
      img.writeBytes(clusterSector(selfCluster), raw);
    } else {
      if (entries.length > ROOT_ENTRIES) throw new Error('Too many entries in the SD card root folder');
      img.writeBytes(ROOT_START, raw);
    }
    for (const [child, cluster] of childDirs) writeDir(child, cluster, selfCluster);
  };
  writeDir(root, 0, 0);

  // FATs.
  const fatBytes = new Uint8Array(fat.buffer);
  for (let i = 0; i < FAT_COUNT; i++) img.writeBytes(FAT_START + i * FAT_SECTORS, fatBytes);

  // Boot sector (BIOS parameter block, FAT16 extended).
  const boot = new Uint8Array(SECTOR);
  const b = new DataView(boot.buffer);
  boot.set([0xeb, 0x3c, 0x90], 0);
  boot.set([...'MSDOS5.0'].map((c) => c.charCodeAt(0)), 3);
  b.setUint16(11, SECTOR, true);
  boot[13] = SECTORS_PER_CLUSTER;
  b.setUint16(14, RESERVED_SECTORS, true);
  boot[16] = FAT_COUNT;
  b.setUint16(17, ROOT_ENTRIES, true);
  b.setUint16(19, 0, true);                       // total sectors (16-bit): 0, see 32-bit field
  boot[21] = 0xf8;                                // media: fixed disk
  b.setUint16(22, FAT_SECTORS, true);
  b.setUint16(24, 63, true);                      // sectors per track
  b.setUint16(26, 255, true);                     // heads
  b.setUint32(28, PARTITION_START, true);         // hidden sectors
  b.setUint32(32, VOLUME_SECTORS, true);
  boot[36] = 0x80;                                // drive number
  boot[38] = 0x29;                                // extended boot signature
  b.setUint32(39, 0x52454c31, true);              // volume serial
  boot.set([...'REL SD     '].map((c) => c.charCodeAt(0)), 43);
  boot.set([...'FAT16   '].map((c) => c.charCodeAt(0)), 54);
  boot[510] = 0x55; boot[511] = 0xaa;
  img.write(PARTITION_START, boot);

  // MBR with one FAT16 (LBA) partition.
  const mbr = new Uint8Array(SECTOR);
  const m = new DataView(mbr.buffer);
  mbr[446] = 0x00;                                // not bootable
  mbr.set([0xfe, 0xff, 0xff], 447);               // CHS start (LBA in use)
  mbr[450] = 0x0e;                                // type: FAT16 LBA
  mbr.set([0xfe, 0xff, 0xff], 451);               // CHS end
  m.setUint32(454, PARTITION_START, true);
  m.setUint32(458, VOLUME_SECTORS, true);
  mbr[510] = 0x55; mbr[511] = 0xaa;
  img.write(0, mbr);
  return img;
}
