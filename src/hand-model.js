// Match Google's Hand Landmarker float16 / v1 artifact without shipping model weights.
const EXPECTED_BYTES = 7_819_105;
const EXPECTED_DIGEST = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';

export async function verifyHandModel(file) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Hand tracking requires HTTPS or localhost.');
  }
  const mismatch = 'Choose Google’s Hand Landmarker float16 v1 .task file.';
  if (file?.size !== EXPECTED_BYTES) throw new Error(mismatch);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== EXPECTED_DIGEST) throw new Error(mismatch);
  return bytes;
}
