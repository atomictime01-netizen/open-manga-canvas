/**
 * A small PNG encoder and decoder built on node:zlib.
 * Encoder: 8-bit RGBA, non-interlaced. Decoder: 8-bit greyscale, RGB, palette, grey+alpha and
 * RGBA, non-interlaced. Anything else throws UnsupportedPngError.
 */
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const deflate = promisify(zlib.deflate);

export const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** Largest picture the decoder accepts, in pixels. */
export const MAX_DECODE_PIXELS = 4096 * 4096;

export class UnsupportedPngError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UnsupportedPngError';
	}
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

/** CRC-32 as used by PNG chunks. `previous` continues a running checksum. */
export function crc32(bytes: Uint8Array, previous = 0): number {
	let c = ~previous >>> 0;
	for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
	return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** Scanlines with the "Up" filter, which packs flat areas and vertical gradients well. */
function filterRows(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
	const stride = width * 4;
	const raw = new Uint8Array((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		const out = y * (stride + 1);
		const row = y * stride;
		if (y === 0) {
			raw[out] = 0;
			raw.set(rgba.subarray(0, stride), out + 1);
			continue;
		}
		raw[out] = 2;
		for (let x = 0; x < stride; x++) raw[out + 1 + x] = rgba[row + x] - rgba[row - stride + x];
	}
	return raw;
}

function assemble(width: number, height: number, compressed: Uint8Array): Uint8Array {
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header[8] = 8; // bit depth
	header[9] = 6; // colour type RGBA
	const parts = [PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))];
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function checkSize(rgba: ArrayLike<number>, width: number, height: number): void {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
		throw new RangeError('PNG size must be positive whole numbers');
	}
	if (rgba.length !== width * height * 4) throw new RangeError('Pixel buffer does not match the size');
}

/** Encode RGBA pixels as a PNG without blocking the event loop during compression. */
export async function encodePng(
	rgba: Uint8Array | Uint8ClampedArray,
	width: number,
	height: number,
	level = 6
): Promise<Uint8Array> {
	checkSize(rgba, width, height);
	return assemble(width, height, await deflate(filterRows(rgba, width, height), { level }));
}

/** Blocking variant, for small pictures such as previews. */
export function encodePngSync(
	rgba: Uint8Array | Uint8ClampedArray,
	width: number,
	height: number,
	level = 6
): Uint8Array {
	checkSize(rgba, width, height);
	return assemble(width, height, zlib.deflateSync(filterRows(rgba, width, height), { level }));
}

export interface PngChunk {
	type: string;
	data: Uint8Array;
	crcOk: boolean;
}

/** Split a PNG into its chunks, checking each checksum. Throws when the file is not a PNG. */
export function readPngChunks(bytes: Uint8Array): PngChunk[] {
	for (let i = 0; i < 8; i++) {
		if (bytes[i] !== PNG_SIGNATURE[i]) throw new UnsupportedPngError('Not a PNG file');
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const chunks: PngChunk[] = [];
	let offset = 8;
	while (offset + 12 <= bytes.length) {
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) throw new UnsupportedPngError('PNG is cut short');
		const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
		const data = bytes.subarray(offset + 8, offset + 8 + length);
		const crcOk = view.getUint32(offset + 8 + length) === crc32(bytes.subarray(offset + 4, offset + 8 + length));
		chunks.push({ type, data, crcOk });
		offset = end;
		if (type === 'IEND') break;
	}
	return chunks;
}

export interface DecodedPng {
	width: number;
	height: number;
	/** RGBA, 4 bytes per pixel. */
	data: Uint8ClampedArray;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode a PNG to RGBA pixels. */
export function decodePng(bytes: Uint8Array): DecodedPng {
	const chunks = readPngChunks(bytes);
	const header = chunks[0];
	if (!header || header.type !== 'IHDR' || header.data.length < 13) {
		throw new UnsupportedPngError('PNG has no header');
	}
	const hv = new DataView(header.data.buffer, header.data.byteOffset, header.data.byteLength);
	const width = hv.getUint32(0);
	const height = hv.getUint32(4);
	const depth = header.data[8];
	const colourType = header.data[9];
	const interlace = header.data[12];
	const channels = CHANNELS[colourType];
	if (depth !== 8 || !channels) throw new UnsupportedPngError('Only 8-bit PNG images are supported');
	if (interlace !== 0) throw new UnsupportedPngError('Interlaced PNG images are not supported');
	if (width < 1 || height < 1 || width * height > MAX_DECODE_PIXELS) {
		throw new UnsupportedPngError('PNG is too large');
	}

	let palette: Uint8Array | null = null;
	let paletteAlpha: Uint8Array | null = null;
	const idat: Uint8Array[] = [];
	for (const c of chunks) {
		if (c.type === 'IDAT') idat.push(c.data);
		else if (c.type === 'PLTE') palette = c.data;
		else if (c.type === 'tRNS') paletteAlpha = c.data;
	}
	if (colourType === 3 && !palette) throw new UnsupportedPngError('Palette PNG has no palette');

	const stride = width * channels;
	const expected = (stride + 1) * height;
	let raw: Uint8Array;
	try {
		raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 });
	} catch {
		throw new UnsupportedPngError('PNG pixel data is damaged');
	}
	if (raw.length < expected) throw new UnsupportedPngError('PNG pixel data is cut short');

	// Undo the per-row filters in place.
	const bpp = channels;
	for (let y = 0; y < height; y++) {
		const start = y * (stride + 1);
		const filter = raw[start];
		const row = start + 1;
		const prev = row - (stride + 1);
		for (let x = 0; x < stride; x++) {
			const left = x >= bpp ? raw[row + x - bpp] : 0;
			const up = y > 0 ? raw[prev + x] : 0;
			const upLeft = y > 0 && x >= bpp ? raw[prev + x - bpp] : 0;
			let value = raw[row + x];
			if (filter === 1) value += left;
			else if (filter === 2) value += up;
			else if (filter === 3) value += (left + up) >> 1;
			else if (filter === 4) value += paeth(left, up, upLeft);
			else if (filter !== 0) throw new UnsupportedPngError('PNG uses an unknown row filter');
			raw[row + x] = value & 0xff;
		}
	}

	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		let src = y * (stride + 1) + 1;
		let dst = y * width * 4;
		for (let x = 0; x < width; x++, dst += 4) {
			if (colourType === 6) {
				data[dst] = raw[src++];
				data[dst + 1] = raw[src++];
				data[dst + 2] = raw[src++];
				data[dst + 3] = raw[src++];
			} else if (colourType === 2) {
				data[dst] = raw[src++];
				data[dst + 1] = raw[src++];
				data[dst + 2] = raw[src++];
				data[dst + 3] = 255;
			} else if (colourType === 0) {
				const g = raw[src++];
				data[dst] = data[dst + 1] = data[dst + 2] = g;
				data[dst + 3] = 255;
			} else if (colourType === 4) {
				const g = raw[src++];
				data[dst] = data[dst + 1] = data[dst + 2] = g;
				data[dst + 3] = raw[src++];
			} else {
				const index = raw[src++];
				data[dst] = palette![index * 3] ?? 0;
				data[dst + 1] = palette![index * 3 + 1] ?? 0;
				data[dst + 2] = palette![index * 3 + 2] ?? 0;
				data[dst + 3] = paletteAlpha && index < paletteAlpha.length ? paletteAlpha[index] : 255;
			}
		}
	}
	return { width, height, data };
}
