'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

// Real, decodable PNG (IHDR + IDAT + IEND with CRCs) so the strict
// raster validator accepts it; one variant pixel keeps hashes unique.
const zlib = require('node:zlib');
function crc32(buffer) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
  }
  let crc = 0xffffffff;
  for (const byte of buffer) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}
function pngDataUrl(width = 640, height = 400, variant = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  raw[1] = variant & 0xff; raw[2] = (variant >>> 8) & 0xff; raw[3] = (variant >>> 16) & 0xff;
  const png = Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function approveCaptainDocuments(req, captainToken, adminToken) {
  const documents = [];
  // Distinct captains have distinct identity documents. Deriving a PNG
  // variant from the captain token + type keeps every upload a valid
  // image with the same dimensions while giving each captain a unique
  // file hash, so referral account-link risk signals do not fire on
  // test fixtures.
  for (const documentType of ['national_id_front','national_id_back','selfie_front','selfie_left','selfie_right','driving_license','vehicle_license','vehicle_photo']) {
    const variant = crypto.createHash('sha256')
      .update(`${captainToken}:${documentType}`).digest().readUInt32BE(0);
    const uploaded = await req('/api/me/documents', { method: 'POST', token: captainToken, body: {
      documentType, dataUrl: pngDataUrl(640, 400, variant), fileName: `${documentType}.png`,
    } });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
    const reviewed = await req(`/api/admin/documents/${uploaded.data.document.id}/review`, {
      method: 'POST', token: adminToken, body: { status: 'approved', note: 'واضحة' },
    });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
    documents.push(reviewed.data.document);
  }
  return documents;
}

module.exports = { pngDataUrl, approveCaptainDocuments };
