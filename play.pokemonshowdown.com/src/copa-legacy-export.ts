/* eslint-disable no-restricted-globals, no-restricted-syntax */
import type { CopaCampaignCrop } from "./copa-accounts";

interface CopaLegacyPokemon {
	name: string;
	species: string;
	url: string;
	shiny: boolean;
	crop: CopaCampaignCrop;
}
interface CopaLegacyRow {
	game: string;
	number?: number;
	team: (CopaLegacyPokemon | null)[];
}
const copaLegacyWidth = 1600;
const copaLegacyHeader = 156;
const copaLegacyRow = 190;
const copaLegacyFooter = 66;

function copaLegacyPngChunk(kind: string, data: Uint8Array) {
	const chunk = new Uint8Array(data.length + 12);
	const view = new DataView(chunk.buffer);
	view.setUint32(0, data.length);
	for (let index = 0; index < 4; index++) chunk[index + 4] = kind.charCodeAt(index);
	chunk.set(data, 8);
	let crc = -1;
	for (let index = 4; index < chunk.length - 4; index++) {
		crc ^= chunk[index];
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	view.setUint32(chunk.length - 4, ~crc);
	return chunk;
}

// Render one horizontal strip at a time to stay below mobile canvas size limits.
async function copaLegacyPng(height: number, draw: (write: (strip: ImageData) => Promise<void>) => Promise<void>) {
	const compressor = new CompressionStream('deflate');
	const writer = compressor.writable.getWriter();
	const compressed = new Response(compressor.readable).arrayBuffer();
	try {
		await draw(async strip => {
			const stride = strip.width * 4;
			const bytes = new Uint8Array((stride + 1) * strip.height);
			for (let y = 0; y < strip.height; y++) {
				bytes.set(strip.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
			}
			await writer.write(bytes);
		});
		await writer.close();
	} catch (error) {
		await writer.abort().catch(() => {});
		await compressed.catch(() => {});
		throw error;
	}
	const header = new Uint8Array(13);
	const dimensions = new DataView(header.buffer);
	dimensions.setUint32(0, copaLegacyWidth);
	dimensions.setUint32(4, height);
	header.set([8, 6], 8);
	return new Blob([
		new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
		copaLegacyPngChunk('IHDR', header),
		copaLegacyPngChunk('IDAT', new Uint8Array(await compressed)),
		copaLegacyPngChunk('IEND', new Uint8Array(0)),
	], { type: 'image/png' });
}

async function loadCopaLegacySprite(pokemon: CopaLegacyPokemon) {
	const source = new URL(pokemon.url, location.href);
	const official = source.hostname === 'play.pokemonshowdown.com' &&
		/^\/sprites\/gen5(?:-shiny)?\/[a-z0-9][a-z0-9-]{0,63}\.png$/.test(source.pathname);
	const url = official ?
		new URL(`https://copa-rinha-showdown.onrender.com/copa-rinha/legacy-sprites${source.pathname.slice(8)}`) :
		source;
	const image = new Image();
	if (url.origin !== location.origin) image.crossOrigin = 'anonymous';
	image.src = url.href;
	try {
		await image.decode();
	} catch {
		throw new Error(`Não foi possível carregar o sprite de ${pokemon.species}. Tente novamente.`);
	}
	return image;
}

function copaLegacyLabel(
	ctx: CanvasRenderingContext2D, value: string, x: number, y: number, width: number, shiny = false
) {
	const words = value.split(/\s+/);
	let first = '';
	while (words.length && (!first || ctx.measureText(`${first} ${words[0]}`).width <= width)) {
		first = [first, words.shift()].filter(Boolean).join(' ');
	}
	const last = words.join(' ') || first;
	if (words.length) ctx.fillText(first, x, y - 11, width);
	if (!shiny) {
		ctx.fillText(last, x, y + (words.length ? 11 : 0), width);
		return;
	}
	const textWidth = Math.min(width - 19, ctx.measureText(last).width);
	const lineY = y + (words.length ? 11 : 0);
	ctx.fillText(last, x - 9.5, lineY, width - 19);
	// Draw the star directly, independent of platform emoji and font fallback.
	ctx.save();
	ctx.translate(x + textWidth / 2 + 3, lineY);
	ctx.fillStyle = '#ffd66b';
	ctx.beginPath();
	for (let point = 0; point < 10; point++) {
		const angle = point * Math.PI / 5 - Math.PI / 2;
		const radius = point % 2 ? 3.5 : 8;
		ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
	}
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

export async function exportCopaLegacy(name: string, color: string, rows: CopaLegacyRow[]) {
	const canvas = document.createElement('canvas');
	canvas.width = copaLegacyWidth;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx || typeof CompressionStream === 'undefined') throw new Error('Este navegador não consegue gerar o PNG.');
	await Promise.all(['700 48px "Barlow Condensed"', '600 22px Inter', '400 18px Inter'].map(async font => {
		if (!(await document.fonts.load(font)).length) throw new Error('Não foi possível carregar a tipografia da Copa.');
	}));
	function strip(height: number) {
		canvas.height = height;
		ctx!.fillStyle = '#0b1524';
		ctx!.fillRect(0, 0, canvas.width, height);
		ctx!.textAlign = 'center';
		ctx!.textBaseline = 'middle';
		ctx!.imageSmoothingEnabled = false;
		return ctx!;
	}
	const sprites = new Map<string, Promise<HTMLImageElement>>();
	const imageFor = (pokemon: CopaLegacyPokemon) => {
		const cached = sprites.get(pokemon.url);
		if (cached) return cached;
		const image = loadCopaLegacySprite(pokemon);
		if (sprites.size >= 64) sprites.delete(sprites.keys().next().value!);
		sprites.set(pokemon.url, image);
		return image;
	};
	return copaLegacyPng(copaLegacyHeader + rows.length * copaLegacyRow + copaLegacyFooter, async write => {
		const header = strip(copaLegacyHeader);
		header.fillStyle = '#f1f6ff';
		header.font = '700 52px "Barlow Condensed"';
		header.fillText('LEGADO DO HALL DA FAMA', 800, 58);
		header.fillStyle = color;
		header.font = '700 36px "Barlow Condensed"';
		header.fillText(name, 800, 110, 1520);
		header.fillStyle = '#4bcae6';
		header.fillRect(32, 145, 1536, 2);
		await write(header.getImageData(0, 0, canvas.width, canvas.height));

		for (const row of rows) {
			const images = await Promise.all(row.team.map(async pokemon => pokemon && imageFor(pokemon)));
			const body = strip(copaLegacyRow);
			body.fillStyle = '#13243a';
			body.fillRect(32, 5, 238, 180);
			body.strokeStyle = '#29425a';
			body.strokeRect(32.5, 5.5, 237, 179);
			body.fillStyle = '#edf5ff';
			body.font = '600 23px Inter';
			copaLegacyLabel(body, row.game, 151, row.number === undefined ? 95 : 82, 208);
			if (row.number !== undefined) {
				body.fillStyle = '#7edbed';
				body.font = '400 18px Inter';
				body.fillText(`#${row.number}`, 151, 121);
			}
			for (let index = 0; index < row.team.length; index++) {
				const pokemon = row.team[index];
				const x = 282 + index * 216;
				body.fillStyle = '#112034';
				body.fillRect(x, 5, 206, 180);
				body.strokeRect(x + 0.5, 5.5, 205, 179);
				body.fillStyle = '#0b1728';
				const frameX = x + 3, frameY = 9, width = 200, height = 120;
				body.fillRect(frameX, frameY, width, height);
				const image = images[index];
				if (!pokemon || !image) continue;
				const { x: dx, y: dy, zoom } = pokemon.crop;
				// Mirror object-fit: contain, then scale around the 5:3 frame center and translate.
				const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight) * zoom;
				const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
				body.save();
				body.beginPath();
				body.rect(frameX, frameY, width, height);
				body.clip();
				body.drawImage(image, frameX + width * (0.5 + dx) - w / 2, frameY + height * (0.5 + dy) - h / 2, w, h);
				body.restore();
				body.fillStyle = '#edf5ff';
				body.font = '600 19px Inter';
				copaLegacyLabel(body, pokemon.name, x + 103, 155, 188, pokemon.shiny);
			}
			await write(body.getImageData(0, 0, canvas.width, canvas.height));
		}

		const footer = strip(copaLegacyFooter);
		footer.fillStyle = '#29425a';
		footer.fillRect(32, 10, 1536, 1);
		footer.fillStyle = '#adbed2';
		footer.font = '400 18px Inter';
		footer.textAlign = 'left';
		const count = rows.length === 1 ? '1 campanha registrada' : `${rows.length} campanhas registradas`;
		footer.fillText(count, 32, 38);
		footer.textAlign = 'right';
		footer.fillText('Copa Rinha', 1568, 38);
		await write(footer.getImageData(0, 0, canvas.width, canvas.height));
	});
}
