// The XOB to FBX window: a page served only to this computer. Started by "XOB to FBX.bat".
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { convert, summary, findXobs } from './xob_to_fbx.mjs';

const here = import.meta.dirname, outDir = path.join(here, 'FBX');
const token = randomBytes(16).toString('hex');		// so no other web page can talk to this one
const made = [];

function save(data, fileName) {
	const name = path.basename(fileName).replace(/\.xob$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'model';
	try {
		const result = convert(data, name);
		fs.mkdirSync(outDir, { recursive: true });
		let file = path.join(outDir, `${name}.fbx`);
		for (let n = 2; fs.existsSync(file); n++) file = path.join(outDir, `${name} (${n}).fbx`);
		fs.writeFileSync(file, result.fbx);
		made.push(file);
		return { id: made.length - 1, name: path.basename(file), ...summary(result) };
	} catch (e) {
		return { name, error: e.message };
	}
}

function findBlender() {
	const found = [];
	const add = f => { if (f && fs.existsSync(f)) found.push(f); };
	add(process.env.BLENDER);
	for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
		const dir = path.join(root, 'Blender Foundation');
		if (fs.existsSync(dir))
			for (const d of fs.readdirSync(dir).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) add(path.join(dir, d, 'blender.exe'));
		add(path.join(root, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'));
	}
	const ask = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); } catch { return ''; } };
	// Whatever opens .blend files (portable installs too), then Steam libraries on other drives, then the PATH.
	if (!found.length) add(ask('reg', ['query', 'HKCR\\blendfile\\shell\\open\\command', '/ve']).match(/"([^"]+\.exe)"/)?.[1]?.replace(/blender-launcher\.exe$/i, 'blender.exe'));
	if (!found.length) {
		const steam = ask('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']).match(/REG_SZ\s+(.+)/)?.[1].trim();
		const list = steam && path.join(steam, 'steamapps', 'libraryfolders.vdf');
		if (list && fs.existsSync(list))
			for (const m of fs.readFileSync(list, 'utf8').matchAll(/"path"\s+"([^"]+)"/g))
				add(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'Blender', 'blender.exe'));
	}
	if (!found.length) add(ask('where', ['blender']).split(/\r?\n/)[0]);
	return found[0];
}

function launch(exe, args) {
	return new Promise((resolve, reject) => {
		const p = spawn(exe, args, { detached: true, stdio: 'ignore' });
		p.once('error', reject);
		p.once('spawn', () => { p.unref(); resolve(); });
	});
}

const started = process.argv.slice(2).flatMap(target => {
	try { return findXobs(target).map(({ file }) => save(fs.readFileSync(file), file)); } catch (e) { return [{ name: path.basename(target), error: e.message }]; }
});

let windows = 0, quit;
const server = http.createServer(async (req, res) => {
	const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
	try {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (req.headers.host !== `127.0.0.1:${server.address().port}`) return send(403, {});
		if (url.pathname === '/') return send(200, fs.readFileSync(path.join(here, 'app', 'index.html'), 'utf8').replace('{{token}}', token), 'text/html; charset=utf-8');
		if (url.pathname === '/cdd_darkline.png') return send(200, fs.readFileSync(path.join(here, 'app', 'cdd_darkline.png')), 'image/png');
		if ((req.headers['x-token'] || url.searchParams.get('token')) !== token) return send(403, {});
		if (url.pathname === '/live') {		// stays open as long as the window does; the tool closes with it
			clearTimeout(quit);
			windows++;
			res.writeHead(200, { 'Content-Type': 'text/event-stream' });
			res.write(': hi\n\n');
			res.on('close', () => { if (!--windows) quit = setTimeout(() => process.exit(), 5000); });
			return;
		}
		if (url.pathname === '/started') return send(200, started);
		if (req.method !== 'POST') return send(404, {});
		if (url.pathname === '/convert') {
			const parts = [];
			for await (const p of req) parts.push(p);
			return send(200, save(Buffer.concat(parts), url.searchParams.get('name') || 'model'));
		}
		const file = made[url.searchParams.get('id')];
		if (!file || !fs.existsSync(file)) return send(200, { error: 'That .fbx is no longer there. Convert the model again.' });
		if (url.pathname === '/folder') { await launch('explorer.exe', [`/select,${file}`]); return send(200, {}); }
		if (url.pathname === '/blender') {
			const blender = findBlender();
			if (!blender) return send(200, { noBlender: true });
			await launch(blender, ['--python', path.join(here, 'app', 'open_in_blender.py'), '--', file]);
			return send(200, { opened: true });
		}
		send(404, {});
	} catch (e) {
		if (!res.headersSent) send(500, { error: e.message });
	}
});

server.on('error', e => { if (e.code === 'EADDRINUSE') server.listen(0, '127.0.0.1'); else throw e; });
server.on('listening', () => {
	const url = `http://127.0.0.1:${server.address().port}/`;
	console.log(`CDD Darkline - XOB to FBX is running at ${url}\nClose its window to stop it.`);
	if (process.env.NO_WINDOW) return;
	const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
		.map(d => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(f => fs.existsSync(f));
	const open = edge ? launch(edge, [`--app=${url}`, '--window-size=1180,820']) : launch(os.platform() === 'win32' ? 'explorer.exe' : 'xdg-open', [url]);
	open.catch(() => console.log(`Open ${url} in your browser.`));
});
server.listen(47321, '127.0.0.1');		// the same address each time, so the page remembers you read the caution
