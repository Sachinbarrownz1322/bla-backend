import sharp from 'sharp';

const IMAGE_TYPES = [
  {
    mimeType: 'image/jpeg',
    safeExt: '.jpg',
    format: 'jpeg',
    matches: (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  },
  {
    mimeType: 'image/png',
    safeExt: '.png',
    format: 'png',
    matches: (buffer) => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mimeType: 'image/webp',
    safeExt: '.webp',
    format: 'webp',
    matches: (buffer) => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
  },
];

export async function sanitizeProfileImage(buffer, declaredMimeType) {
  const detected = IMAGE_TYPES.find((type) => type.matches(buffer));
  if (!detected || detected.mimeType !== declaredMimeType) {
    throw new Error('Image content is invalid or does not match the selected file type');
  }

  try {
    const options = { failOn: 'error', limitInputPixels: 40_000_000 };
    const metadata = await sharp(buffer, options).metadata();
    if (metadata.format !== detected.format || !metadata.width || !metadata.height) {
      throw new Error('Invalid image');
    }

    const image = sharp(buffer, options)
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });
    if (detected.format === 'jpeg') image.jpeg({ quality: 85, mozjpeg: true });
    else if (detected.format === 'png') image.png({ compressionLevel: 9 });
    else image.webp({ quality: 85 });

    return { buffer: await image.toBuffer(), safeExt: detected.safeExt };
  } catch {
    throw new Error('Uploaded file is not a valid supported image');
  }
}
