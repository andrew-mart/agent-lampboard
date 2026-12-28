// @ts-check
// A picture for a prompt made ready to be sent: one picked from files, or one of a prompt that was sent before.

/** A phone photo is scaled down to this long side: enough for the agent to read it, far lighter to send. */
const maxSide = 2048;
/** A picture already this small and in a format the agent reads is sent unchanged: a screenshot keeps its sharpness. */
const keepBytes = 1.5 * 1024 * 1024;
const keptTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** How long the viewer is waited for: a request may be lost without a word. */
const answerMs = 30_000;

/**
 * @param {Blob} file
 * @returns {Promise<{ mediaType: string, blob: Blob } | undefined>} — none: the browser cannot read it as a picture, or draw it
 */
export async function readPicture(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const isKept = scale === 1 && file.size <= keepBytes && keptTypes.has(file.type);
    const picture = isKept ? { mediaType: file.type, blob: file } : { mediaType: 'image/jpeg', blob: await asJpeg(bitmap, scale) };
    bitmap.close();
    return picture;
  } catch {
    return undefined;
  }
}

/**
 * @param {ImageBitmap} bitmap @param {number} scale
 * @returns {Promise<Blob>}
 */
async function asJpeg(bitmap, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('The browser gave no 2D canvas to scale the picture on');
  // JPEG has no transparency: transparent parts of a PNG become white, not black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob === null ? reject(new Error('The picture could not be encoded as JPEG')) : resolve(blob)), 'image/jpeg', 0.85);
  });
}

/**
 * A picture of a prompt that was sent, which the viewer still has.
 * @param {string} address
 * @returns {Promise<Blob | undefined>} — none: it did not come, or not in good time
 */
export async function pictureSent(address) {
  const givingUp = new AbortController();
  const timer = setTimeout(() => givingUp.abort(), answerMs);
  try {
    const response = await fetch(address, { signal: givingUp.signal });
    return response.ok ? await response.blob() : undefined;
  } catch {
    return undefined; // out of reach, or given up
  } finally {
    clearTimeout(timer);
  }
}
