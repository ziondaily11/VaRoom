const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { execFile } = require('child_process');
const { promisify } = require('util');
const ffmpegPath = require('ffmpeg-static');
const mediaStorageService = require('./mediaStorageService');

const execFileAsync = promisify(execFile);
const IMAGE_MAX_SIDE = 2000;
/** The longest side a stored listing video has; anything bigger is scaled to it. */
const MAX_VIDEO_LONG_SIDE = 1920;

function normalizeMimeType(mimeType) {
  return String(mimeType || '').toLowerCase();
}

function shouldResizeImage(width, height) {
  return width > IMAGE_MAX_SIDE || height > IMAGE_MAX_SIDE;
}

function resizeDimensionsForImage(width, height) {
  if (!width || !height) return { width, height };
  if (!shouldResizeImage(width, height)) {
    return { width, height };
  }

  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function optimizeImageBuffer(buffer, mimeType) {
  const normalizedType = normalizeMimeType(mimeType);
  if (!buffer || buffer.length === 0) {
    return { optimized: false, mimeType: normalizedType, buffer };
  }

  const supportedKinds = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!supportedKinds.has(normalizedType)) {
    return { optimized: false, mimeType: normalizedType, buffer };
  }

  const metadata = await sharp(buffer).metadata();
  const width = metadata.width || 0;
  const height = metadata.height || 0;

  if (!width || !height) {
    return { optimized: false, mimeType: normalizedType, buffer };
  }

  const targetDimensions = resizeDimensionsForImage(width, height);
  const shouldResize = targetDimensions.width !== width || targetDimensions.height !== height;

  let pipeline = sharp(buffer).rotate();
  if (shouldResize) {
    pipeline = pipeline.resize({
      width: targetDimensions.width,
      height: targetDimensions.height,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  let optimizedBuffer;
  if (normalizedType === 'image/jpeg') {
    optimizedBuffer = await pipeline.jpeg({ quality: 78, mozjpeg: true, progressive: true }).toBuffer();
    return {
      optimized: optimizedBuffer.length < buffer.length,
      mimeType: 'image/jpeg',
      buffer: optimizedBuffer,
    };
  }

  if (normalizedType === 'image/png') {
    optimizedBuffer = await pipeline.png({ compressionLevel: 9, quality: 80, effort: 10, palette: true }).toBuffer();
    return {
      optimized: optimizedBuffer.length < buffer.length,
      mimeType: 'image/png',
      buffer: optimizedBuffer,
    };
  }

  optimizedBuffer = await pipeline.webp({ quality: 78, effort: 6 }).toBuffer();
  return {
    optimized: optimizedBuffer.length < buffer.length,
    mimeType: 'image/webp',
    buffer: optimizedBuffer,
  };
}

async function optimizeVideoBuffer(buffer, mimeType) {
  const normalizedType = normalizeMimeType(mimeType);
  if (!buffer || buffer.length === 0 || !normalizedType.startsWith('video/')) {
    return { optimized: false, mimeType: normalizedType, buffer };
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varoom-media-'));
  const inputExt = normalizedType === 'video/quicktime' ? '.mov' : normalizedType === 'video/webm' ? '.webm' : '.mp4';
  const inputPath = path.join(tempDir, `input${inputExt}`);
  const outputPath = path.join(tempDir, 'optimized.mp4');

  try {
    await fs.writeFile(inputPath, buffer);
    const { stderr } = await execFileAsync(ffmpegPath, [
      '-hide_banner',
      '-i', inputPath,
      '-map', '0:v:0',
      '-c', 'copy',
      '-f', 'null',
      '-',
    ], { windowsHide: true, maxBuffer: 512 * 1024 * 1024 });
    const durationMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const dimensions = videoDimensionsFromProbe(stderr);
    const audioCodec = audioCodecFromProbe(stderr);
    if (!durationMatch) {
      throw new Error('Unable to determine video duration from media metadata');
    }
    const durationSeconds = Number(durationMatch[1]) * 3600 +
      Number(durationMatch[2]) * 60 +
      Number(durationMatch[3]);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error('Video has an invalid duration');
    }

    // Audio already in the container's own codec is kept as it is; re-encoding
    // it costs time and quality for nothing. `veryfast` encodes a 60-second
    // 1080p clip in about half the time `medium` takes, for a file of about
    // the same size at the same crf.
    const audio = audioCodec === null ? ['-an'] : audioCodec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac'];
    // A video browsers can already play keeps its own pixels: they are copied
    // into a file that starts playing before it has all arrived
    // (+faststart), which takes a moment instead of a minute of encoding.
    const copyVideo = playableAsIs(videoCodecFromProbe(stderr), dimensions);
    const video = copyVideo ? ['-c:v', 'copy'] : [
      '-vf', `scale='if(gt(iw,ih),min(${MAX_VIDEO_LONG_SIDE},iw),-2)':'if(gt(iw,ih),-2,min(${MAX_VIDEO_LONG_SIDE},ih))':force_original_aspect_ratio=decrease`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '28',
      '-pix_fmt', 'yuv420p',
    ];
    await execFileAsync(ffmpegPath, [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', inputPath,
      ...video,
      ...audio,
      '-movflags', '+faststart',
      '-max_muxing_queue_size', '9999',
      outputPath,
    ], { windowsHide: true, maxBuffer: 512 * 1024 * 1024 });

    // What came out is always what is stored, whether it was encoded again or
    // copied, and whether or not it is smaller than what was uploaded. It is
    // what makes the video playable in a browser at all: a phone records HEVC,
    // which Chrome cannot play, and keeping the smaller original left such a
    // video stored as it was uploaded and unplayable for every guest.
    const optimizedBuffer = await fs.readFile(outputPath);
    return {
      optimized: true,
      mimeType: 'video/mp4',
      buffer: optimizedBuffer,
      durationSeconds,
      width:dimensions.width,
      height:dimensions.height,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

/** The audio the uploaded file carries, or null when it carries none. */
function audioCodecFromProbe(output){
  const stream = String(output || '').match(/Stream #\d+:\d+[^\n]*Audio:\s*([a-z0-9_]+)/i);
  return stream ? stream[1].toLowerCase() : null;
}

/** The video the uploaded file carries, and how its pixels are stored. */
function videoCodecFromProbe(output){
  const stream = String(output || '').match(/Stream #\d+:\d+[^\n]*Video:\s*([a-z0-9]+)[^\n]*/i);
  if (!stream) return { codec: null, pixelFormat: null };
  const pixelFormat = stream[0].match(/\b(yuv[a-z0-9]+|gbrp[a-z0-9]*|nv1[12])\b/i);
  return { codec: stream[1].toLowerCase(), pixelFormat: pixelFormat ? pixelFormat[1].toLowerCase() : null };
}

/**
 * Whether this file can be stored as it is, with its pixels copied rather than
 * encoded again. Encoding is the whole cost of finishing a video — 57 seconds
 * of a 60-second job for a 9-second clip, on the one shared CPU the server
 * has — and it buys nothing for a file browsers can already play: H.264, in a
 * pixel format every decoder takes, no larger than the size we would scale to.
 * A phone's HEVC recording, which Chrome cannot play, still has to be encoded.
 */
function playableAsIs({ codec, pixelFormat }, { width, height }){
  return codec === 'h264'
    && (pixelFormat === null || pixelFormat === 'yuv420p')
    && width > 0 && height > 0 && Math.max(width, height) <= MAX_VIDEO_LONG_SIDE;
}

function videoDimensionsFromProbe(output){
  const videoStream = String(output || '').match(/Stream #\d+:\d+[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/);
  return videoStream ? { width:Number(videoStream[1]), height:Number(videoStream[2]) } : { width:0, height:0 };
}

async function inspectVideoDimensions(buffer, mimeType){
  const normalizedType = normalizeMimeType(mimeType);
  if (!buffer || !buffer.length || !normalizedType.startsWith('video/')) return { width:0, height:0 };
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'varoom-video-metadata-'));
  const inputExt = normalizedType === 'video/quicktime' ? '.mov' : normalizedType === 'video/webm' ? '.webm' : '.mp4';
  const inputPath = path.join(tempDir, `input${inputExt}`);
  try {
    await fs.writeFile(inputPath, buffer);
    const { stderr } = await execFileAsync(ffmpegPath, [
      '-hide_banner', '-i', inputPath, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'
    ], { windowsHide:true, maxBuffer:512 * 1024 * 1024 });
    return videoDimensionsFromProbe(stderr);
  } finally {
    await fs.rm(tempDir, { recursive:true, force:true });
  }
}

async function optimizeStoredMediaObject(objectKey, mimeType, fileName = '') {
  if (!objectKey || !mimeType) {
    return { optimized: false, objectKey, mimeType, originalSize: 0, optimizedSize: 0, outputContentType: mimeType || null };
  }

  const originalBuffer = await mediaStorageService.downloadR2Object(objectKey);
  const normalizedType = normalizeMimeType(mimeType);

  let result;
  if (normalizedType.startsWith('image/')) {
    result = await optimizeImageBuffer(originalBuffer, normalizedType);
  } else if (normalizedType.startsWith('video/')) {
    result = await optimizeVideoBuffer(originalBuffer, normalizedType);
  } else {
    return {
      optimized: false,
      objectKey,
      mimeType: normalizedType,
      originalSize: originalBuffer.length,
      optimizedSize: originalBuffer.length,
      outputContentType: normalizedType,
      reason: 'unsupported-media-type',
    };
  }

  if (!result.optimized || !result.buffer || result.buffer.length === 0) {
    return {
      optimized: false,
      objectKey,
      mimeType: normalizedType,
      originalSize: originalBuffer.length,
      optimizedSize: originalBuffer.length,
      outputContentType: normalizedType,
      reason: 'no-size-gain',
      durationSeconds: result.durationSeconds,
      width: result.width,
      height: result.height,
    };
  }

  await mediaStorageService.uploadR2Object(objectKey, result.buffer, result.mimeType);

  return {
    optimized: true,
    objectKey,
    mimeType: normalizedType,
    originalSize: originalBuffer.length,
    optimizedSize: result.buffer.length,
    outputContentType: result.mimeType,
    bytesSaved: originalBuffer.length - result.buffer.length,
    durationSeconds: result.durationSeconds,
    width: result.width,
    height: result.height,
  };
}

module.exports = {
  optimizeImageBuffer,
  optimizeVideoBuffer,
  optimizeStoredMediaObject,
  inspectVideoDimensions,
};
