// Copied into a converted Image Markup release's build/test/ and run in the build sandbox by
// review-evidence.mjs: the converted container keeps every fixed-width name at its original width,
// and save, reopen, stand-in note and clear round-trip byte for byte (issue orbty-ai/unity#65).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import * as box from '../src/container.js'

const source = readFileSync(new URL('../src/container.js', import.meta.url), 'latin1')
const has = (s) => source.includes(s)

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(box.crc32(out, 4, 8 + data.length), 8 + data.length)
  return out
}
function png(w, h, rgb) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2
  const row = Buffer.alloc(1 + w * 3)
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3)
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))
  ]))
}
function jpeg(scan = [1, 2, 3, 4, 5]) {
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const sof = [0xff, 0xc0, 0, 11, 8, 0, 2, 0, 2, 1, 1, 0x11, 0]
  return new Uint8Array([0xff, 0xd8, ...app0, 0xff, 0xdb, 0, 4, 0, 0, ...sof, 0xff, 0xda, 0, 3, 0, ...scan, 0xff, 0xd9])
}
const latin1 = (b) => Buffer.from(b).toString('latin1')
const scene = { v: 1, w: 2, h: 2, shapes: [] }
const cases = [
  ['png', png(2, 2, [255, 0, 0]), png(2, 2, [0, 0, 255])],
  ['jpeg', jpeg([9, 9]), jpeg()]
]

test('fixed-width names keep their original widths', () => {
  const pending = has('UNTY-PENDING\\0') || has('UNTY-PENDING\0')
  // Releases before the stand-in note (1.x) have no pending names at all.
  const pendingRelease = has('PENDING_CHUNK') || has('PENDING')
  assert.ok(has("'unTY'") || has('"unTY"'), 'PNG chunk unTY (orCA, 4 bytes)')
  assert.ok(has('UNTY-MARKUP\\0') || has('UNTY-MARKUP\0'), 'JPEG signature UNTY-MARKUP\\0 (12 bytes)')
  if (pendingRelease) {
    assert.ok(has("'unTp'") || has('"unTp"'), 'PNG pending chunk unTp (orCp, 4 bytes)')
    assert.ok(pending, 'JPEG pending signature UNTY-PENDING\\0 (13 bytes)')
  }
  assert.ok(!has('UNITY-PENDING') && !has('UNITY-MARKUP') && !/['"](?:orCA|orCp)['"]/.test(source))
})

test('save, reopen, stand-in note and clear round-trip byte for byte', () => {
  for (const [format, flattened, original] of cases) {
    const saved = box.writeMarkup(format, flattened, original, scene)
    // Reopen: the original under the markup comes back exactly; clearing saves it as the file.
    assert.ok(box.sameBytes(box.readMarkup(saved).original, original), `${format}: reopen`)
    if (!box.withPendingMark) continue
    const noted = box.withPendingMark(format, saved)
    const text = latin1(noted)
    if (format === 'png') {
      const at = text.indexOf('unTp')
      assert.ok(at > 0, 'png: unTp chunk present')
      assert.equal(noted.length - saved.length, 12 + Buffer.from(noted.subarray(at - 4, at)).readUInt32BE(0))
    } else {
      const at = text.indexOf('UNTY-PENDING\0')
      assert.ok(at > 0, 'jpeg: UNTY-PENDING\\0 segment present')
      assert.deepEqual([...noted.subarray(at - 4, at - 2)], [0xff, 0xe9], 'jpeg: in an APP9 segment')
      const length = Buffer.from(noted.subarray(at - 2, at)).readUInt16BE(0)
      assert.equal(length, 2 + 13 + (noted.length - saved.length - 4 - 13), 'jpeg: 13-byte signature')
      assert.equal(noted.length - saved.length, 2 + length)
    }
    // The note never counts toward the pixel CRC: the markup still reads; dropping it restores the save.
    assert.ok(box.sameBytes(box.readMarkup(noted).original, original), `${format}: noted file reopens`)
    if (box.withoutPendingMark) assert.ok(box.sameBytes(box.withoutPendingMark(format, noted), saved), `${format}: note removed`)
    assert.ok(box.sameBytes(box.writeMarkup(format, noted, original, scene), saved), `${format}: saving again drops it`)
    // A stand-in that is only a note over the plain image: clearing gives the original bytes back.
    const plainNoted = box.withPendingMark(format, original)
    if (box.withoutPendingMark) assert.ok(box.sameBytes(box.withoutPendingMark(format, plainNoted), original), `${format}: clear`)
  }
})

test('a JPEG noted by the earlier mirror spelling (UNITY-PENDING) opens as a plain image, losing no pixels', () => {
  if (!box.withPendingMark) return
  const [, flattened, original] = cases[1]
  const saved = box.writeMarkup('jpeg', flattened, original, scene)
  const noted = box.withPendingMark('jpeg', saved)
  const at = latin1(noted).indexOf('UNTY-PENDING\0')
  // The same segment as an earlier release wrote it: 14-byte signature, length one larger.
  const legacy = Buffer.concat([
    noted.subarray(0, at - 2),
    Buffer.from([0, 0]),
    Buffer.from('UNITY-PENDING\0', 'latin1'),
    noted.subarray(at + 13)
  ])
  legacy.writeUInt16BE(Buffer.from(noted.subarray(at - 2, at)).readUInt16BE(0) + 1, at - 2)
  const bytes = new Uint8Array(legacy)
  assert.equal(box.detectFormat(bytes), 'jpeg')
  // Unknown to this release, the segment counts toward the pixel CRC, so the markup does not match.
  assert.equal(box.readMarkup(bytes), null)
  if (box.withoutPendingMark) assert.ok(box.sameBytes(box.withoutPendingMark('jpeg', bytes), bytes), 'kept as an unknown APP9 segment')
  // The flattened image (markup burned in) and the embedded original bytes are untouched in the file.
  assert.ok(latin1(bytes).includes('UNTY-MARKUP\0'), 'markup segments with the original are still in the file')
})

test('opening that legacy JPEG in the editor: a plain image whose Clear and save keep the file byte for byte', async () => {
  let sync
  try {
    sync = await import('../src/document-sync.js')
  } catch {
    return // releases before the document session (1.x)
  }
  const [, flattened, original] = cases[1]
  const saved = box.writeMarkup('jpeg', flattened, original, scene)
  const noted = box.withPendingMark('jpeg', saved)
  const at = latin1(noted).indexOf('UNTY-PENDING\0')
  const legacy = Buffer.concat([noted.subarray(0, at), Buffer.from('UNITY-PENDING\0', 'latin1'), noted.subarray(at + 13)])
  legacy.writeUInt16BE(Buffer.from(noted.subarray(at - 2, at)).readUInt16BE(0) + 1, at - 2)
  const bytes = new Uint8Array(legacy)
  const value = sync.decodeImage({ bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })
  // Opens: no shapes, nothing to redraw; the whole file (legacy note and old markup segments included)
  // is both what is shown and what Clear all keeps.
  assert.equal(value.format, 'jpeg')
  assert.deepEqual(value.shapes, [])
  assert.equal(value.hadMarkup, false)
  assert.ok(box.sameBytes(value.file, bytes))
  assert.ok(box.sameBytes(value.original, bytes), 'Clear all saves the file unchanged')
  assert.ok(box.sameBytes(new Uint8Array(sync.encodeImage(value).bytes), bytes), 'saving untouched writes the same bytes')
  // New markup on top embeds the whole legacy file as its original, so clearing it later restores it exactly.
  const remarked = box.writeMarkup('jpeg', jpeg([7, 7]), value.original, scene)
  assert.ok(box.sameBytes(box.readMarkup(remarked).original, bytes))
})
