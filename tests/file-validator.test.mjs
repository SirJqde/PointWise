import assert from "node:assert/strict";
import test from "node:test";
import { loadContentModulesInVm } from "./test-helpers.mjs";

const { validateFile } = loadContentModulesInVm();

function makeMockFile(bytes, name, type) {
  const buf = new Uint8Array(bytes);
  return {
    name,
    type,
    size: buf.byteLength,
    slice(start, end) {
      const sub = buf.slice(start, end);
      return {
        arrayBuffer: async () => sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength)
      };
    }
  };
}

const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34];

test("validateFile verifies magic-byte MIME types locally", async () => {
  const jpg = makeMockFile(JPEG_MAGIC, "photo.jpg", "image/jpeg");
  const okJpg = await validateFile(jpg, { allowedMimes: ["image/jpeg"] });
  assert.equal(okJpg.ok, true);

  const fakeJpg = makeMockFile(PNG_MAGIC, "photo.jpg", "image/jpeg");
  const badJpg = await validateFile(fakeJpg, { allowedMimes: ["image/jpeg"] });
  assert.equal(badJpg.ok, false);
  assert.ok(badJpg.errors.some((e) => e.includes("format")));

  const pdf = makeMockFile(PDF_MAGIC, "doc.pdf", "application/pdf");
  const okPdf = await validateFile(pdf, { allowedMimes: ["application/pdf"] });
  assert.equal(okPdf.ok, true);
});

test("validateFile enforces maxBytes size limit", async () => {
  const big = makeMockFile([...JPEG_MAGIC, ...new Array(2000).fill(0)], "big.jpg", "image/jpeg");
  const resBig = await validateFile(big, { allowedMimes: ["image/jpeg"], maxBytes: 100 });
  assert.equal(resBig.ok, false);
  assert.ok(resBig.errors.some((e) => e.includes("large")));

  const small = makeMockFile(JPEG_MAGIC, "small.jpg", "image/jpeg");
  const resSmall = await validateFile(small, { allowedMimes: ["image/jpeg"], maxBytes: 100000 });
  assert.equal(resSmall.ok, true);
});
