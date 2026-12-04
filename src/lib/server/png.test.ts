import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, decodePng, encodePng, encodePngSync, PNG_SIGNATURE, readPngChunks, UnsupportedPngError } from './png';

/** A picture where every channel of every pixel differs, so a wrong filter or stride shows. */
function testPixels(width: number, height: number): Uint8Array {
	const data = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			data[i] = (x * 37 + y * 11) & 0xff;
			data[i + 1] = (x * 5 + y * 91) & 0xff;
			data[i + 2] = (x ^ (y * 3)) & 0xff;
			data[i + 3] = (255 - x * 7 - y) & 0xff;
		}
	}
	return data;
}

describe('crc32', () => {
	it('matches the known check value', () => {
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
	});

	it('matches zlib and can be continued', () => {
		const bytes = testPixels(9, 4);
		expect(crc32(bytes)).toBe(zlib.crc32(bytes));
		expect(crc32(bytes.subarray(40), crc32(bytes.subarray(0, 40)))).toBe(zlib.crc32(bytes));
	});
});

describe('PNG encoder', () => {
	it('writes the signature and chunks with valid checksums', async () => {
		const png = await encodePng(testPixels(13, 7), 13, 7);
		expect(Array.from(png.subarray(0, 8))).toEqual(Array.from(PNG_SIGNATURE));

		const chunks = readPngChunks(png);
		expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
		expect(chunks.every((chunk) => chunk.crcOk)).toBe(true);

		// Check one checksum independently of our own table.
		const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
		const ihdrLength = view.getUint32(8);
		expect(ihdrLength).toBe(13);
		expect(view.getUint32(8 + 8 + ihdrLength)).toBe(zlib.crc32(png.subarray(12, 12 + 4 + ihdrLength)));

		const ihdr = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset, chunks[0].data.byteLength);
		expect(ihdr.getUint32(0)).toBe(13);
		expect(ihdr.getUint32(4)).toBe(7);
		expect(ihdr.getUint8(8)).toBe(8); // bit depth
		expect(ihdr.getUint8(9)).toBe(6); // RGBA
	});

	it('round-trips through the decoder', async () => {
		const pixels = testPixels(31, 17);
		const decoded = decodePng(await encodePng(pixels, 31, 17));
		expect(decoded.width).toBe(31);
		expect(decoded.height).toBe(17);
		expect(Array.from(decoded.data)).toEqual(Array.from(pixels));
	});

	it('gives the same pixels from the blocking variant', () => {
		const pixels = testPixels(4, 3);
		expect(Array.from(decodePng(encodePngSync(pixels, 4, 3)).data)).toEqual(Array.from(pixels));
	});

	it('rejects a buffer that does not match the size', async () => {
		await expect(encodePng(new Uint8Array(10), 2, 2)).rejects.toThrow(RangeError);
	});
});

describe('PNG decoder', () => {
	it('reports a damaged checksum', async () => {
		const png = await encodePng(testPixels(5, 5), 5, 5);
		png[8 + 8 + 2] ^= 0xff; // inside the IHDR data
		expect(readPngChunks(png)[0].crcOk).toBe(false);
	});

	it('refuses a file that is not a PNG', () => {
		expect(() => decodePng(new TextEncoder().encode('not a picture at all'))).toThrow(UnsupportedPngError);
	});
});
