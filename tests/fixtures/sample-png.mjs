import { encodeRgbaToPngBuffer } from '../../desktop/lib/png-icon.mjs'

// The test gateway must return an actual decodable image, not base64-encoded text.
export const samplePngBase64 = encodeRgbaToPngBuffer(1, 1, Uint8Array.of(31, 120, 210, 255)).toString('base64')
