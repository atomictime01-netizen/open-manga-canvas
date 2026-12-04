import { describe, expect, it } from 'vitest';
import { sniffImage } from './imagesize';
import { encodePngSync } from './png';

const bytes = (...parts: Array<number[] | string>): Uint8Array =>
	Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? Array.from(part, (c) => c.charCodeAt(0)) : part)));

const u16be = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u16le = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u24le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const u32le = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

/** A JPEG that stops right after its frame header: enough to read the size. */
function jpegHeader(width: number, height: number, options: { orientation?: number; progressive?: boolean } = {}): Uint8Array {
	const app0 = [0xff, 0xe0, ...u16be(16), ...bytes('JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0])];
	const exif =
		options.orientation === undefined
			? []
			: (() => {
					// Little-endian TIFF with one IFD entry: tag 0x0112 (orientation), type SHORT.
					const tiff = [
						...bytes('II'),
						...u16le(42),
						...u32le(8),
						...u16le(1),
						...u16le(0x0112),
						...u16le(3),
						...u32le(1),
						...u16le(options.orientation),
						0,
						0,
						...u32le(0)
					];
					const body = [...bytes('Exif\0\0'), ...tiff];
					return [0xff, 0xe1, ...u16be(body.length + 2), ...body];
				})();
	// A quantisation table segment the reader has to step over.
	const dqt = [0xff, 0xdb, ...u16be(67), 0, ...new Array<number>(64).fill(1)];
	const sof = [0xff, options.progressive ? 0xc2 : 0xc0, ...u16be(11), 8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0];
	return Uint8Array.from([0xff, 0xd8, ...app0, ...exif, ...dqt, ...sof]);
}

function riff(chunk: string, payload: number[]): Uint8Array {
	const body = [...bytes('WEBP', chunk), ...u32le(payload.length), ...payload];
	return Uint8Array.from([...bytes('RIFF'), ...u32le(body.length), ...body]);
}

describe('sniffImage', () => {
	it('reads the size of a PNG', () => {
		const png = encodePngSync(new Uint8Array(40 * 25 * 4), 40, 25);
		expect(sniffImage(png)).toEqual({ mime: 'image/png', ext: 'png', width: 40, height: 25 });
	});

	it('reads the size of a baseline and a progressive JPEG', () => {
		expect(sniffImage(jpegHeader(640, 480))).toEqual({ mime: 'image/jpeg', ext: 'jpg', width: 640, height: 480 });
		expect(sniffImage(jpegHeader(1200, 1800, { progressive: true }))).toMatchObject({ width: 1200, height: 1800 });
	});

	it('swaps the sides of a JPEG that is stored rotated', () => {
		expect(sniffImage(jpegHeader(640, 480, { orientation: 6 }))).toMatchObject({ width: 480, height: 640 });
		expect(sniffImage(jpegHeader(640, 480, { orientation: 3 }))).toMatchObject({ width: 640, height: 480 });
	});

	it('reads the size of a lossy WebP', () => {
		const payload = [0x10, 0x00, 0x00, 0x9d, 0x01, 0x2a, ...u16le(320), ...u16le(200), 0, 0, 0, 0];
		expect(sniffImage(riff('VP8 ', payload))).toEqual({ mime: 'image/webp', ext: 'webp', width: 320, height: 200 });
	});

	it('reads the size of a lossless WebP', () => {
		const packed = (1000 - 1) | ((700 - 1) << 14);
		const payload = [0x2f, ...u32le(packed), 0, 0, 0, 0, 0];
		expect(sniffImage(riff('VP8L', payload))).toMatchObject({ mime: 'image/webp', width: 1000, height: 700 });
	});

	it('reads the canvas size of an extended WebP', () => {
		const payload = [0x10, 0, 0, 0, ...u24le(2048 - 1), ...u24le(1536 - 1)];
		expect(sniffImage(riff('VP8X', payload))).toMatchObject({ mime: 'image/webp', width: 2048, height: 1536 });
	});

	it('answers null for anything else', () => {
		expect(sniffImage(new Uint8Array(0))).toBeNull();
		expect(sniffImage(bytes('GIF89a', new Array<number>(40).fill(0)))).toBeNull();
		expect(sniffImage(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
		// A JPEG cut off before its frame header.
		expect(sniffImage(jpegHeader(640, 480).subarray(0, 30))).toBeNull();
	});
});
