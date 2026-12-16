// Lists (and with PAK_OUT=<dir> extracts) files in Arma Reforger .pak archives without loading them whole.
// Reads only the chunk headers and the FILE directory. usage: [PAK_OUT=<dir>] node pak_list.mjs <pak dir> [path substring ...]
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
const OUT = process.env.PAK_OUT;		// set: also extract the matches under this folder

function readTree(buf) {
	const files = [];
	let o = 0;
	function entry(prefix) {
		const type = buf[o];
		const nameLen = buf[o + 1];
		const name = buf.toString('latin1', o + 2, o + 2 + nameLen);
		o += 2 + nameLen;
		const full = prefix ? prefix + '/' + name : name;
		if (type === 0) {
			const count = buf.readUInt32LE(o);
			o += 4;
			for (let i = 0; i < count; i++)
				entry(full);
		} else {
			const offset = buf.readUInt32LE(o);
			const stored = buf.readUInt32LE(o + 4);
			const original = buf.readUInt32LE(o + 8);
			const compressed = buf.readUInt32LE(o + 16) !== 0;
			o += 24;
			files.push({ path: full, size: original, offset, stored, compressed });
		}
	}
	while (o < buf.length)
		entry('');
	return files;
}

const [pakDir, ...wants] = process.argv.slice(2);
const want = wants.map(w => w.toLowerCase());
for (const pak of fs.readdirSync(pakDir).filter(f => f.endsWith('.pak')).sort()) {
	const fd = fs.openSync(path.join(pakDir, pak), 'r');
	const size = fs.fstatSync(fd).size;
	const head = Buffer.alloc(12);
	fs.readSync(fd, head, 0, 12, 0);
	let o = 12;
	const h = Buffer.alloc(8);
	while (o + 8 <= size) {
		fs.readSync(fd, h, 0, 8, o);
		const tag = h.toString('ascii', 0, 4);
		const len = h.readUInt32BE(4);
		if (tag === 'FILE') {
			const buf = Buffer.alloc(len);
			fs.readSync(fd, buf, 0, len, o + 8);
			for (const f of readTree(buf)) {
				const p = f.path.replace(/^\/+/, '');
				if (!want.length || want.some(w => p.toLowerCase().includes(w))) {
					console.log(`${pak}  ${p}  ${f.size}`);
					if (OUT) {
						let data = Buffer.alloc(f.stored);
						fs.readSync(fd, data, 0, f.stored, f.offset);
						if (f.compressed) data = zlib.inflateSync(data);
						const dest = path.join(OUT, p);
						fs.mkdirSync(path.dirname(dest), { recursive: true });
						fs.writeFileSync(dest, data);
					}
				}
			}
		}
		o += 8 + len;
	}
	fs.closeSync(fd);
}
