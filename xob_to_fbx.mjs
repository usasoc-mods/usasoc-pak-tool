// Turns Arma Reforger / Enfusion .xob models into .fbx (binary FBX 7.4). Needs only Node.js, no packages.
// usage: node xob_to_fbx.mjs <file.xob or folder> [out folder]
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

// ---------- reading .xob ----------

class ModelError extends Error {}		// its message is written for the person using the tool

// Compressed data is a run of [u32 size, top bit set on the last block][LZ4 block]; matches can reach back into
// earlier blocks of the same run.
function lz4Run(src, start, outSize) {
	const out = Buffer.alloc(outSize);
	let i = start, w = 0;
	for (;;) {
		const h = src.readUInt32LE(i);
		i += 4;
		const end = i + (h & 0x7fffffff);
		if (end > src.length) throw new ModelError('compressed data is cut short');
		while (i < end) {
			const token = src[i++];
			let n = token >> 4;
			if (n === 15) { let b; do { b = src[i++]; n += b; } while (b === 255); }
			if (w + n > outSize) throw new ModelError('compressed data is damaged');
			src.copy(out, w, i, i + n);
			i += n; w += n;
			if (i >= end) break;
			const off = src[i] | src[i + 1] << 8;
			i += 2;
			n = token & 15;
			if (n === 15) { let b; do { b = src[i++]; n += b; } while (b === 255); }
			n += 4;
			if (!off || off > w || w + n > outSize) throw new ModelError('compressed data is damaged');
			for (; n > 0; n--, w++) out[w] = out[w - off];
		}
		i = end;
		if (h & 0x80000000) break;
	}
	if (w !== outSize) throw new ModelError('compressed data is damaged');
	return { data: out, used: i - start };
}

function parseXob(b) {
	if (b.length < 12 || b.toString('latin1', 0, 4) !== 'FORM') throw new ModelError('this is not an .xob model');
	const kind = b.toString('latin1', 8, 12);
	if (kind !== 'XOB9') throw new ModelError(`.xob version "${kind}" is not supported yet (only XOB9)`);
	const chunks = {};
	for (let o = 12; o + 8 <= b.length;) {
		const n = b.readUInt32BE(o + 4);
		chunks[b.toString('latin1', o, o + 4)] = b.subarray(o + 8, o + 8 + n);
		o += 8 + n;
	}
	const h = chunks.HEAD, packed = chunks.LODS;
	if (!h || !packed) throw new ModelError('the model has no mesh data');

	const nMat = h.readUInt16LE(44), nBone = h.readUInt16LE(46), nLod = h.readUInt32LE(48), strSize = h.readUInt32LE(56);
	let o = 60;
	const strings = h.toString('utf8', o, o + strSize).split('\0');
	o += strSize;
	const materials = [];
	for (let i = 0; i < nMat; i++, o += 4)
		materials.push({ name: strings[h.readUInt16LE(o)] || `Material_${i}`, path: strings[h.readUInt16LE(o + 2)] || '' });
	const bones = [];
	for (let i = 0; i < nBone; i++, o += 36)
		bones.push({
			name: strings[h.readUInt16LE(o)] || `Bone_${i}`, parent: -1, pos: [4, 8, 12].map(k => h.readFloatLE(o + k)),
			rot: [16, 20, 24, 28].map(k => h.readFloatLE(o + k)), next: h.readInt16LE(o + 32), child: h.readInt16LE(o + 34)
		});
	bones.forEach((b, i) => {
		for (let k = b.child, n = 0; k >= 0 && k < nBone && n < nBone; k = bones[k].next, n++) bones[k].parent = i;
	});

	const lods = [];
	for (let l = 0; l < nLod; l++) {
		if (h.toString('latin1', o, o + 4) !== 'LZO4') throw new ModelError('this model uses a layout that is not supported yet');
		const lod = { size: h.readUInt32LE(o + 28), stored: h.readUInt32LE(o + 24), parts: [] };
		const nPart = h.readUInt32LE(o + 4), nBox = h.readUInt32LE(o + 16);
		o += 32;
		for (let p = 0; p < nPart; p++) {
			const uvSets = h[o + 58], boneCount = h[o + 59];
			const part = {
				material: h.readUInt16LE(o + 56), tris: h.readUInt16LE(o + 44) + h.readUInt16LE(o + 62) * 65536, verts: h.readUInt16LE(o + 46),
				extra: h.readUInt16LE(o + 48), weightSets: h.readUInt16LE(o + 50), skinned: h[o + 60] > 0, uvBounds: []
			};
			for (let u = 0; u < uvSets; u++)
				part.uvBounds.push([0, 4, 8, 12].map(k => h.readFloatLE(o + 64 + 20 * u + k)));
			o += 64 + 20 * uvSets;
			part.bones = [...h.subarray(o, o + boneCount)];
			o += boneCount;
			lod.parts.push(part);
		}
		o += 28 * nBox;
		lods.push(lod);
	}

	// The mesh data is stored smallest LOD first.
	let at = 0;
	for (const lod of [...lods].reverse()) {
		const run = lz4Run(packed, at, lod.size);
		if (run.used !== lod.stored) throw new ModelError('the mesh data does not match its header');
		at += run.used;
		readLod(lod, run.data);
	}
	return { materials, bones, lods, hasCollision: !!chunks.COLL };
}

const unpack = (v, max) => v / max * 2 - 1;

function readLod(lod, d) {
	let o = 0;
	for (const p of lod.parts) {
		p.index = [];
		for (let i = 0; i < p.tris * 3; i++) p.index.push(d.readUInt16LE(o + i * 2));
		o += p.tris * 12;		// two index lists; the second one is for the game only
		p.pos = [];
		const weightSet = [];
		for (let i = 0; i < p.verts; i++, o += p.skinned ? 16 : 12) {
			p.pos.push([d.readFloatLE(o), d.readFloatLE(o + 4), d.readFloatLE(o + 8)]);
			if (p.skinned) weightSet.push(d.readUInt32LE(o + 12));
		}
		p.normal = [];
		for (let i = 0; i < p.verts; i++, o += 4) {
			const v = d.readUInt32LE(o);
			const n = [unpack(v >>> 21, 2047), unpack(v >>> 10 & 2047, 2047), unpack(v & 1023, 1023)];
			const len = Math.hypot(...n);
			p.normal.push(len > 0.5 ? n.map(c => c / len) : null);
		}
		p.uvs = p.uvBounds.map(() => []);
		for (let i = 0; i < p.verts; i++)
			p.uvBounds.forEach(([u0, u1, v0, v1], u) => {
				const at = (k, lo, hi) => lo + (d.readInt16LE(k) / 32767 + 1) / 2 * (hi - lo);
				p.uvs[u].push([at(o, u0, u1), 1 - at(o + 2, v0, v1)]);
				o += 4;
			});
		o += p.extra * (4 + 8 * Math.max(1, p.uvBounds.length));		// one block even without UVs
		// Each weight set is 4 bone slots and 3 weights; the 4th weight is what is left over.
		const sets = [];
		for (let i = 0; i < p.weightSets; i++, o += 16) {
			const w = [4, 8, 12].map(k => d.readFloatLE(o + k)), sum = new Map();
			w.push(1 - w[0] - w[1] - w[2]);
			w.forEach((v, k) => { if (v > 1e-4) { const b = p.bones[d[o + k]]; sum.set(b, (sum.get(b) || 0) + v); } });
			sets.push([...sum]);
		}
		p.weights = weightSet.map(i => sets[i]);
	}
	if (o !== d.length) throw new ModelError('this model uses a mesh layout that is not supported yet');
}

// ---------- building the mesh ----------

// The game is left-handed with Y up. Swapping Y and Z gives Blender's axes and mirrors the model, so the corner order
// of every triangle is flipped to keep the faces pointing out.
const swap = v => [v[0], v[2], v[1]];

function buildMesh(lod) {
	const verts = [], weights = [], polys = [], polyMat = [], normals = [], byKey = new Map(), faces = new Set();
	const uvSets = Math.max(0, ...lod.parts.map(p => p.uvs.length));
	const uvs = Array.from({ length: uvSets }, () => []);
	const vertexAt = (part, corner, layer) => {
		const w = part.weights[corner] || [], key = `${part.pos[corner]}|${w}|${layer}`;
		let id = byKey.get(key);
		if (id === undefined) { id = verts.length; verts.push(swap(part.pos[corner])); weights.push(w); byKey.set(key, id); }
		return id;
	};
	for (const p of lod.parts) {
		for (let t = 0; t < p.index.length; t += 3) {
			const corners = [p.index[t], p.index[t + 2], p.index[t + 1]];
			// The game splits a vertex at every UV seam and hard edge; join them again. Two faces on the same three
			// points (double-sided cloth, stacked decals) need their own vertices or the importer drops one.
			let ids, face;
			for (let layer = 0; !face || faces.has(face); layer++) {
				ids = corners.map(c => vertexAt(p, c, layer));
				face = [...ids].sort((a, b) => a - b).join();
			}
			faces.add(face);
			polys.push(ids);
			polyMat.push(p.material);
			const flat = faceNormal(corners.map(c => swap(p.pos[c])));
			for (const c of corners) {
				normals.push(p.normal[c] ? swap(p.normal[c]) : flat);
				for (let u = 0; u < uvSets; u++) uvs[u].push(p.uvs[u] ? p.uvs[u][c] : [0, 0]);
			}
		}
	}
	return { verts, weights, polys, polyMat, normals, uvs };
}

function faceNormal([a, b, c]) {
	const u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
	const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
	const len = Math.hypot(...n);
	return len > 0 ? n.map(v => v / len) : [0, 0, 1];
}

// ---------- bones ----------

// Matrices are three rows of [x, y, z, move].
const mul = (a, b) => a.map(r => [0, 1, 2, 3].map(c => r[0] * b[0][c] + r[1] * b[1][c] + r[2] * b[2][c] + (c === 3 ? r[3] : 0)));
const flat = m => [0, 1, 2, 3].flatMap(c => [m[0][c], m[1][c], m[2][c], c === 3 ? 1 : 0]);		// the order FBX wants
// Blender's own FBX setup: the scene is Y-up in centimeters, the model inside is Z-up in meters.
const TO_SCENE = [[100, 0, 0, 0], [0, 0, 100, 0], [0, -100, 0, 0]];

function localMatrix({ pos, rot }) {
	const len = Math.hypot(...rot) || 1;
	const [x, y, z, w] = [-rot[0] / len, -rot[2] / len, -rot[1] / len, rot[3] / len], [tx, ty, tz] = swap(pos);
	return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), tx],
		[2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), ty],
		[2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), tz]];
}

function inverse(m) {		// of a rotation with one even scale
	const s = m[0][0] ** 2 + m[1][0] ** 2 + m[2][0] ** 2;
	return [0, 1, 2].map(r => [m[0][r] / s, m[1][r] / s, m[2][r] / s, -(m[0][r] * m[0][3] + m[1][r] * m[1][3] + m[2][r] * m[2][3]) / s]);
}

function euler(m) {
	const deg = 180 / Math.PI, s = Math.max(-1, Math.min(1, -m[2][0]));
	return Math.abs(s) < 0.9999999 ? [Math.atan2(m[2][1], m[2][2]) * deg, Math.asin(s) * deg, Math.atan2(m[1][0], m[0][0]) * deg]
		: [Math.atan2(-m[1][2], m[1][1]) * deg, Math.asin(s) * deg, 0];
}

function buildRig(bones, meshes) {
	const used = new Set(meshes.flatMap(m => m.weights.flatMap(w => w.map(([b]) => b))));
	const rig = bones.map((b, i) => ({
		name: b.name, parent: b.parent, local: localMatrix(b),
		// slot_..., snap points and the like are markers, not bones
		limb: used.size > 0 && (used.has(i) || !/^(slot|snap|socket|COM_)|_IK_Target$|^EntityPosition$/i.test(b.name)),
		skip: i === 0 && b.name === 'Scene_Root' && !used.has(0)		// the game's own top node, not part of the model
	}));
	// Often the armature object itself is in the list, as the only bone under Scene_Root. Use it as the armature.
	const top = rig.flatMap((b, i) => b.parent < 0 || rig[b.parent].skip ? (b.skip || !b.limb ? [] : [i]) : []);
	let rootName = 'Armature';
	if (top.length === 1 && used.size && !used.has(top[0]) && !/^(root|hips)$/i.test(rig[top[0]].name)
		&& bones[top[0]].child >= 0 && bones[top[0]].pos.every(v => v === 0) && bones[top[0]].rot[3] === 1) {
		rootName = rig[top[0]].name;
		rig[top[0]].skip = true;
	}
	const world = i => (rig[i].world ??= mul(rig[i].parent < 0 ? TO_SCENE : world(rig[i].parent), rig[i].local));
	rig.forEach((_, i) => world(i));
	return { nodes: rig, skinned: used.size > 0, rootName, any: rig.some(b => !b.skip) };
}

// ---------- writing binary FBX 7.4 ----------

const S = v => ({ t: 'S', v }), I = v => ({ t: 'I', v }), L = v => ({ t: 'L', v }), D = v => ({ t: 'D', v }),
	C = v => ({ t: 'C', v }), R = v => ({ t: 'R', v }), DA = v => ({ t: 'd', v }), IA = v => ({ t: 'i', v });
const N = (name, props = [], kids = []) => ({ name, props, kids });
const P = (name, type, sub, flags, ...values) => N('P', [S(name), S(type), S(sub), S(flags), ...values]);
const named = (name, cls) => S(`${name}\0\x01${cls}`);

function propBytes({ t, v }) {
	let b;
	switch (t) {
		case 'S': case 'R': {
			const s = t === 'S' ? Buffer.from(v, 'utf8') : v;
			b = Buffer.alloc(5 + s.length); b.writeUInt32LE(s.length, 1); s.copy(b, 5); break;
		}
		case 'C': b = Buffer.from([0, v ? 1 : 0]); break;
		case 'I': b = Buffer.alloc(5); b.writeInt32LE(v, 1); break;
		case 'L': b = Buffer.alloc(9); b.writeBigInt64LE(BigInt(v), 1); break;
		case 'D': b = Buffer.alloc(9); b.writeDoubleLE(v, 1); break;
		case 'd': case 'i': {
			const size = t === 'd' ? 8 : 4, raw = Buffer.alloc(v.length * size);
			for (let k = 0; k < v.length; k++) t === 'd' ? raw.writeDoubleLE(v[k], k * 8) : raw.writeInt32LE(v[k], k * 4);
			const z = raw.length > 128 ? zlib.deflateSync(raw) : null, body = z || raw;
			b = Buffer.alloc(13);
			b.writeUInt32LE(v.length, 1); b.writeUInt32LE(z ? 1 : 0, 5); b.writeUInt32LE(body.length, 9);
			b = Buffer.concat([b, body]);
		}
	}
	b[0] = t.charCodeAt(0);
	return b;
}

function nodeBytes(node, start) {
	const name = Buffer.from(node.name, 'latin1');
	const props = Buffer.concat(node.props.map(propBytes));
	const parts = [Buffer.alloc(13), name, props];
	let at = start + 13 + name.length + props.length;
	for (const kid of node.kids) { const k = nodeBytes(kid, at); parts.push(k); at += k.length; }
	if (node.kids.length || !node.props.length) { parts.push(Buffer.alloc(13)); at += 13; }
	parts[0].writeUInt32LE(at, 0);
	parts[0].writeUInt32LE(node.props.length, 4);
	parts[0].writeUInt32LE(props.length, 8);
	parts[0][12] = name.length;
	return Buffer.concat(parts);
}

function fbxBytes(roots) {
	const head = Buffer.alloc(27);
	head.write('Kaydara FBX Binary  \0\x1a\0', 0, 'latin1');
	head.writeUInt32LE(7400, 23);
	const parts = [head];
	let at = head.length;
	for (const r of roots) { const b = nodeBytes(r, at); parts.push(b); at += b.length; }
	at += 13 + 16 + 4;
	const version = Buffer.alloc(4);
	version.writeUInt32LE(7400);
	parts.push(Buffer.alloc(13), Buffer.from('fabcab09d0c8d466b176fb831cf7267e', 'hex'), Buffer.alloc(4),
		Buffer.alloc(16 - at % 16), version, Buffer.alloc(120), Buffer.from('f85a8c6adef5d97eece90ce3758f290b', 'hex'));
	return Buffer.concat(parts);
}

const layerElement = (type, index) => N('LayerElement', [], [N('Type', [S(type)]), N('TypedIndex', [I(index)])]);

function geometryNode(id, name, m) {
	const kids = [
		N('Properties70'), N('GeometryVersion', [I(124)]),
		N('Vertices', [DA(m.verts.flat())]),
		N('PolygonVertexIndex', [IA(m.polys.flatMap(([a, b, c]) => [a, b, -c - 1]))]),
		N('LayerElementNormal', [I(0)], [
			N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygonVertex')]),
			N('ReferenceInformationType', [S('Direct')]), N('Normals', [DA(m.normals.flat())])]),
		N('LayerElementSmoothing', [I(0)], [
			N('Version', [I(102)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygon')]),
			N('ReferenceInformationType', [S('Direct')]), N('Smoothing', [IA(m.polys.map(() => 1))])])
	];
	m.uvs.forEach((uv, u) => {
		const list = [], ids = new Map(), index = uv.map(c => {
			const key = c.join();
			if (!ids.has(key)) { ids.set(key, list.length); list.push(c); }
			return ids.get(key);
		});
		kids.push(N('LayerElementUV', [I(u)], [
			N('Version', [I(101)]), N('Name', [S(u ? `UVMap${u + 1}` : 'UVMap')]), N('MappingInformationType', [S('ByPolygonVertex')]),
			N('ReferenceInformationType', [S('IndexToDirect')]), N('UV', [DA(list.flat())]), N('UVIndex', [IA(index)])]));
	});
	kids.push(N('LayerElementMaterial', [I(0)], [
		N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygon')]),
		N('ReferenceInformationType', [S('IndexToDirect')]), N('Materials', [IA(m.polyMat)])]));
	const first = ['LayerElementNormal', 'LayerElementSmoothing', ...(m.uvs.length ? ['LayerElementUV'] : []), 'LayerElementMaterial'];
	kids.push(N('Layer', [I(0)], [N('Version', [I(100)]), ...first.map(t => layerElement(t, 0))]));
	for (let u = 1; u < m.uvs.length; u++)
		kids.push(N('Layer', [I(u)], [N('Version', [I(100)]), layerElement('LayerElementUV', u)]));
	return N('Geometry', [L(id), named(name, 'Geometry'), S('Mesh')], kids);
}

function buildFbx(name, materials, meshes, rig) {
	const creator = 'CDD Darkline XOB to FBX';
	const matId = i => 3000000 + i, geoId = i => 1000000 + i, modelId = i => 2000000 + i;
	const vec = (x, y, z) => [D(x), D(y), D(z)];
	const objects = [], links = [];
	const link = (a, b) => links.push(N('C', [S('OO'), L(a), L(b)]));
	meshes.forEach((m, i) => objects.push(geometryNode(geoId(i), m.name, m)));
	meshes.forEach((m, i) => {
		// Same setup Blender writes: Z-up mesh in meters, turned and scaled by its object. Workbench knows it well.
		objects.push(N('Model', [L(modelId(i)), named(m.name, 'Model'), S('Mesh')], [
			N('Version', [I(232)]),
			N('Properties70', [], [
				P('Lcl Rotation', 'Lcl Rotation', '', 'A', ...vec(-90, 0, 0)), P('Lcl Scaling', 'Lcl Scaling', '', 'A', ...vec(100, 100, 100)),
				P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))]),
			N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
		link(modelId(i), 0);
	});
	meshes.forEach((m, i) => link(geoId(i), modelId(i)));
	materials.forEach((m, i) => objects.push(N('Material', [L(matId(i)), named(m.name, 'Material'), S('')], [
		N('Version', [I(102)]), N('ShadingModel', [S('Phong')]), N('MultiLayer', [I(0)]),
		N('Properties70', [], [P('DiffuseColor', 'Color', '', 'A', ...vec(0.8, 0.8, 0.8))])])));
	meshes.forEach((m, i) => materials.forEach((_, k) => link(matId(k), modelId(i))));

	const count = { attribute: 0, deformer: 0, pose: 0, model: meshes.length };
	if (rig.any) {
		const rootId = 5000000, boneId = i => 5100000 + i, attrId = i => 5200000 + i;
		const addNode = (id, attr, label, kind, m, parent, scale) => {
			objects.push(N('NodeAttribute', [L(attr), named(label, 'NodeAttribute'), S(kind)], kind === 'Null'
				? [N('TypeFlags', [S('Null')])] : [N('TypeFlags', [S('Skeleton')]), N('Properties70', [], [P('Size', 'double', 'Number', '', D(1))])]));
			objects.push(N('Model', [L(id), named(label, 'Model'), S(kind)], [N('Version', [I(232)]), N('Properties70', [], [
				P('Lcl Translation', 'Lcl Translation', '', 'A', ...vec(m[0][3], m[1][3], m[2][3])),
				P('Lcl Rotation', 'Lcl Rotation', '', 'A', ...vec(...euler(m))), P('Lcl Scaling', 'Lcl Scaling', '', 'A', ...vec(scale, scale, scale)),
				P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))]),
			N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
			link(id, parent); link(attr, id);
			count.attribute++; count.model++;
		};
		addNode(rootId, attrId(rig.nodes.length), rig.skinned ? rig.rootName : `${name}_slots`, 'Null', [[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0]], 0, 100);
		rig.nodes.forEach((b, i) => {
			const top = b.parent < 0 || rig.nodes[b.parent].skip;
			if (!b.skip) addNode(boneId(i), attrId(i), b.name, b.limb ? 'LimbNode' : 'Null', b.local, top ? rootId : boneId(b.parent), 1);
		});
		meshes.forEach((m, i) => {
			const byBone = new Map();
			m.weights.forEach((w, v) => w.forEach(([b, x]) => {
				if (!byBone.has(b)) byBone.set(b, [[], []]);
				byBone.get(b)[0].push(v); byBone.get(b)[1].push(x);
			}));
			if (!byBone.size) return;
			const skinId = 6000000 + i, pose = [[modelId(i), TO_SCENE], [rootId, TO_SCENE]];
			objects.push(N('Deformer', [L(skinId), named('Armature', 'Deformer'), S('Skin')], [N('Version', [I(101)]), N('Link_DeformAcuracy', [D(50)])]));
			link(skinId, geoId(i));
			count.deformer++;
			for (const [b, [index, weight]] of byBone) {
				const id = 7000000 + i * 100000 + b, bone = rig.nodes[b];
				objects.push(N('Deformer', [L(id), named(bone.name, 'SubDeformer'), S('Cluster')], [
					N('Version', [I(100)]), N('UserData', [S(''), S('')]), N('Indexes', [IA(index)]), N('Weights', [DA(weight)]),
					N('Transform', [DA(flat(mul(inverse(bone.world), TO_SCENE)))]), N('TransformLink', [DA(flat(bone.world))]),
					N('TransformAssociateModel', [DA(flat(TO_SCENE))])]));
				link(id, skinId); link(boneId(b), id);
				count.deformer++;
			}
			rig.nodes.forEach((b, k) => { if (b.limb && !b.skip) pose.push([boneId(k), b.world]); });
			objects.push(N('Pose', [L(6500000 + i), named(m.name, 'Pose'), S('BindPose')], [N('Type', [S('BindPose')]), N('Version', [I(100)]),
				N('NbPoseNodes', [I(pose.length)]), ...pose.map(([id, w]) => N('PoseNode', [], [N('Node', [L(id)]), N('Matrix', [DA(flat(w))])]))]));
			count.pose++;
		});
	}

	const type = (name, count, template, props) => N('ObjectType', [S(name)], [N('Count', [I(count)]),
		...(template ? [N('PropertyTemplate', [S(template)], [N('Properties70', [], props)])] : [])]);
	const now = new Date(), num = (n, v) => N(n, [I(v)]);
	return fbxBytes([
		N('FBXHeaderExtension', [], [
			num('FBXHeaderVersion', 1003), num('FBXVersion', 7400), num('EncryptionType', 0),
			N('CreationTimeStamp', [], [num('Version', 1000), num('Year', now.getFullYear()), num('Month', now.getMonth() + 1),
				num('Day', now.getDate()), num('Hour', now.getHours()), num('Minute', now.getMinutes()),
				num('Second', now.getSeconds()), num('Millisecond', now.getMilliseconds())]),
			N('Creator', [S(creator)])]),
		N('FileId', [R(Buffer.from('28b32aebb624ccc2bfc8b02aa92bfcf1', 'hex'))]),
		N('CreationTime', [S('1970-01-01 10:00:00:000')]),
		N('Creator', [S(creator)]),
		N('GlobalSettings', [], [num('Version', 1000), N('Properties70', [], [
			...[['UpAxis', 1], ['UpAxisSign', 1], ['FrontAxis', 2], ['FrontAxisSign', 1], ['CoordAxis', 0], ['CoordAxisSign', 1],
				['OriginalUpAxis', -1], ['OriginalUpAxisSign', 1]].map(([n, v]) => P(n, 'int', 'Integer', '', I(v))),
			P('UnitScaleFactor', 'double', 'Number', '', D(1)), P('OriginalUnitScaleFactor', 'double', 'Number', '', D(1))])]),
		N('Documents', [], [num('Count', 1), N('Document', [L(4000000), S('Scene'), S('Scene')], [N('RootNode', [L(0)])])]),
		N('References'),
		N('Definitions', [], [num('Version', 100), num('Count', 1 + meshes.length + count.model + materials.length + count.attribute + count.deformer + count.pose),
			type('GlobalSettings', 1),
			type('Geometry', meshes.length, 'FbxMesh', []),
			...(count.attribute ? [type('NodeAttribute', count.attribute)] : []),
			...(count.deformer ? [type('Deformer', count.deformer), type('Pose', count.pose)] : []),
			type('Model', count.model, 'FbxNode', [
				P('Lcl Translation', 'Lcl Translation', '', 'A', ...vec(0, 0, 0)), P('Lcl Rotation', 'Lcl Rotation', '', 'A', ...vec(0, 0, 0)),
				P('Lcl Scaling', 'Lcl Scaling', '', 'A', ...vec(1, 1, 1)), P('Visibility', 'Visibility', '', 'A', D(1))]),
			type('Material', materials.length, 'FbxSurfacePhong', [P('DiffuseColor', 'Color', '', 'A', ...vec(0.8, 0.8, 0.8))])]),
		N('Objects', [], objects),
		N('Connections', [], links),
		N('Takes', [], [N('Current', [S('')])])
	]);
}

export function convert(xob, name) {
	try {
		const model = parseXob(xob);
		const meshes = model.lods.map((lod, i) => ({ name: `${name}_LOD${i}`, ...buildMesh(lod) }));
		const rig = buildRig(model.bones, meshes);
		return { model, meshes, rig, fbx: buildFbx(name, model.materials, meshes, rig) };
	} catch (e) {
		throw e instanceof ModelError ? e : new ModelError('this file is damaged or cut short', { cause: e });
	}
}

export function summary({ model, meshes, rig }) {
	const nodes = rig.nodes.filter(b => !b.skip);
	return {
		lods: meshes.map(m => m.polys.length), materials: model.materials.map(m => m.name),
		bones: nodes.filter(b => b.limb).length, slots: nodes.filter(b => !b.limb).length, collision: model.hasCollision
	};
}

// ---------- typed commands ----------

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (rgb, s) => color ? `\x1b[38;2;${rgb}m${s}\x1b[0m` : s;
const glow = s => paint('176;84;214', s), soft = s => paint('128;104;150', s), bad = s => paint('255;110;130', s);

function banner() {
	console.log(glow('\n  C D D   D A R K L I N E'));
	console.log(soft('  xob to fbx  |  made for CptMuricah\n'));
	console.log(`${bad('  READ FIRST')}
  Only convert models you made or have permission to use. Never paid ones.
  Being able to open a model does not make it yours to share.
  Keep a backup of your work. This tool never changes or replaces your files.

${glow('  Brings back')}   every LOD, UVs, normals, material names, bones and weights
${glow('  Does not')}      textures, collision, animations, or the original quads (all triangles)
`);
}

// Never replaces a file: "crate.fbx", then "crate (2).fbx" and so on. Returns the path it used.
export function saveFbx(dir, name, fbx) {
	fs.mkdirSync(dir, { recursive: true });
	for (let n = 1; ; n++) {
		const file = path.join(dir, `${name}${n > 1 ? ` (${n})` : ''}.fbx`);
		try {
			fs.writeFileSync(file, fbx, { flag: 'wx' });
			return file;
		} catch (e) {
			if (e.code !== 'EEXIST') throw e;
		}
	}
}

export function findXobs(target) {
	if (!fs.statSync(target).isDirectory()) return [{ file: target, rel: path.basename(target) }];
	return fs.readdirSync(target, { recursive: true }).map(String).filter(f => f.toLowerCase().endsWith('.xob')).sort()
		.map(rel => ({ file: path.join(target, rel), rel }));
}

function main(args) {
	banner();
	const [input, outDir] = args;
	if (!input) {
		console.log('  Double-click "XOB to FBX.bat" for the window.\n');
		console.log('  Or type:  node xob_to_fbx.mjs <file.xob or folder> [out folder]\n');
		return 1;
	}
	let done = 0, failed = 0;
	if (!fs.existsSync(input)) { console.log(bad(`  Can't find ${input}`)); return 1; }
	const found = findXobs(input);
	if (!found.length) { console.log(bad(`  No .xob files in ${input}`)); return 1; }
	for (const { file, rel } of found) {
		const name = path.basename(file).replace(/\.xob$/i, '');
		const dir = outDir ? path.join(outDir, path.dirname(rel)) : path.dirname(file);
		try {
			const result = convert(fs.readFileSync(file), name), sum = summary(result);
			const saved = saveFbx(dir, name, result.fbx);
			console.log(glow(`  ${path.basename(saved)}`));
			console.log(soft(`    ${sum.lods.map((n, i) => `LOD${i} ${n} triangles`).join(', ')}`));
			console.log(soft(`    materials: ${sum.materials.join(', ')}`));
			if (sum.bones || sum.slots) console.log(soft(`    ${[sum.bones && `${sum.bones} bones with weights`, sum.slots && `${sum.slots} slot point${sum.slots > 1 ? 's' : ''}`].filter(Boolean).join(', ')}`));
			if (sum.collision) console.log(soft('    collision was not converted'));
			done++;
		} catch (e) {
			console.log(bad(`  ${name}: ${e.message}`));
			failed++;
		}
	}
	console.log(`\n  ${done} converted${failed ? `, ${failed} not converted` : ''}\n`);
	return failed ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)))
	process.exitCode = main(process.argv.slice(2));
