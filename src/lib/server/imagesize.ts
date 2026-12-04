/**
 * Recognise PNG, JPEG and WebP files by their first bytes and read the pixel size from the
 * header, without decoding the picture.
 */

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface ImageInfo {
	mime: ImageMime;
	ext: 'png' | 'jpg' | 'webp';
	width: number;
	height: number;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
	let out = '';
	for (let i = 0; i < length && offset + i < bytes.length; i++) out += String.fromCharCode(bytes[offset + i]);
	return out;
}

function png(bytes: Uint8Array): ImageInfo | null {
	const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null;
	if (ascii(bytes, 12, 4) !== 'IHDR') return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { mime: 'image/png', ext: 'png', width: view.getUint32(16), height: view.getUint32(20) };
}

/** The EXIF orientation (1 to 8) stored in an APP1 segment, or 1 when there is none. */
function exifOrientation(segment: Uint8Array): number {
	if (ascii(segment, 0, 6) !== 'Exif\0\0' || segment.length < 14) return 1;
	const tiff = segment.subarray(6);
	const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
	const order = ascii(tiff, 0, 2);
	if (order !== 'II' && order !== 'MM') return 1;
	const little = order === 'II';
	const ifd = view.getUint32(4, little);
	if (ifd + 2 > tiff.length) return 1;
	const count = view.getUint16(ifd, little);
	for (let i = 0; i < count; i++) {
		const entry = ifd + 2 + i * 12;
		if (entry + 12 > tiff.length) break;
		if (view.getUint16(entry, little) === 0x0112) {
			const value = view.getUint16(entry + 8, little);
			return value >= 1 && value <= 8 ? value : 1;
		}
	}
	return 1;
}

function jpeg(bytes: Uint8Array): ImageInfo | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let orientation = 1;
	let offset = 2;
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) return null;
		const marker = bytes[offset + 1];
		if (marker === 0xff) {
			offset += 1; // padding byte
			continue;
		}
		// Markers that stand alone, with no length field.
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			offset += 2;
			continue;
		}
		if (marker === 0xd9 || marker === 0xda) return null; // image data reached without a frame header
		const length = view.getUint16(offset + 2);
		if (length < 2) return null;
		const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
		if (isFrameHeader) {
			if (offset + 9 > bytes.length) return null;
			const height = view.getUint16(offset + 5);
			const width = view.getUint16(offset + 7);
			// Orientations 5 to 8 are shown rotated a quarter turn.
			return orientation >= 5
				? { mime: 'image/jpeg', ext: 'jpg', width: height, height: width }
				: { mime: 'image/jpeg', ext: 'jpg', width, height };
		}
		if (marker === 0xe1) {
			orientation = exifOrientation(bytes.subarray(offset + 4, Math.min(bytes.length, offset + 2 + length)));
		}
		offset += 2 + length;
	}
	return null;
}

function webp(bytes: Uint8Array): ImageInfo | null {
	if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const kind = ascii(bytes, 12, 4);
	const done = (width: number, height: number): ImageInfo => ({ mime: 'image/webp', ext: 'webp', width, height });
	if (kind === 'VP8 ') {
		// Lossy: 3-byte frame tag, start code 9d 01 2a, then 14-bit width and height.
		if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
		return done(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
	}
	if (kind === 'VP8L') {
		// Lossless: signature byte 2f, then 14 bits of width-1 and 14 bits of height-1.
		if (bytes[20] !== 0x2f) return null;
		const bits = view.getUint32(21, true);
		return done((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
	}
	if (kind === 'VP8X') {
		// Extended: 24-bit canvas width-1 and height-1.
		const w = bytes[24] | (bytes[25] << 8) | (bytes[26] << 16);
		const h = bytes[27] | (bytes[28] << 8) | (bytes[29] << 16);
		return done(w + 1, h + 1);
	}
	return null;
}

/** The type and pixel size of an image file, or null when it is not a PNG, JPEG or WebP. */
export function sniffImage(bytes: Uint8Array): ImageInfo | null {
	const info = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
	if (!info || info.width < 1 || info.height < 1) return null;
	return info;
}
