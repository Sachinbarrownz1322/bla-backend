import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { sanitizeProfileImage } from '../src/utils/profileImage.js';

async function makeImage(format) {
  return sharp({
    create: {
      width: 4,
      height: 3,
      channels: 3,
      background: { r: 24, g: 49, b: 146 },
    },
  })[format]().toBuffer();
}

test('decodes and sanitizes valid JPEG, PNG, and WebP images', async (t) => {
  for (const [format, mimeType, safeExt] of [
    ['jpeg', 'image/jpeg', '.jpg'],
    ['png', 'image/png', '.png'],
    ['webp', 'image/webp', '.webp'],
  ]) {
    await t.test(format, async () => {
      const original = await makeImage(format);
      const sanitized = await sanitizeProfileImage(original, mimeType);
      const metadata = await sharp(sanitized.buffer).metadata();
      assert.equal(sanitized.safeExt, safeExt);
      assert.equal(metadata.format, format);
      assert.equal(metadata.width, 4);
      assert.equal(metadata.height, 3);
    });
  }
});

test('rejects MIME spoofing and unsupported file signatures', async () => {
  const png = await makeImage('png');
  await assert.rejects(() => sanitizeProfileImage(png, 'image/jpeg'));
  await assert.rejects(() => sanitizeProfileImage(Buffer.from('not an image'), 'image/png'));
});

test('rejects files with a supported signature but invalid image data', async () => {
  const jpegHeaderOnly = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]);
  await assert.rejects(() => sanitizeProfileImage(jpegHeaderOnly, 'image/jpeg'));
});

test('re-encoding removes trailing injected payload bytes', async () => {
  const png = await makeImage('png');
  const marker = Buffer.from('BLA_TEST_TRAILING_PAYLOAD');
  const sanitized = await sanitizeProfileImage(Buffer.concat([png, marker]), 'image/png');
  assert.equal(sanitized.buffer.includes(marker), false);
});
