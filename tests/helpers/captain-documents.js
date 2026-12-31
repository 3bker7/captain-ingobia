'use strict';
const assert = require('node:assert/strict');

// Minimal structurally valid PNG header/trailer accepted by the server's
// dependency-free dimension parser (signature + IHDR + IEND).
function pngDataUrl(width = 640, height = 400) {
  const bytes = Buffer.alloc(45);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; bytes[25] = 2;
  bytes.writeUInt32BE(0, 33);
  bytes.write('IEND', 37, 'ascii');
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

async function approveCaptainDocuments(req, captainToken, adminToken) {
  const documents = [];
  for (const documentType of ['national_id','driving_license','vehicle_license','vehicle_photo']) {
    const uploaded = await req('/api/me/documents', { method: 'POST', token: captainToken, body: {
      documentType, dataUrl: pngDataUrl(), fileName: `${documentType}.png`,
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
