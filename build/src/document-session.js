// The database file through Unity's `weunity.document.session()`. The editor only reads: it never calls
// `change`, so Unity never saves this tab, and `onReplace` brings each outside write (an app or an
// agent changing the database).

/** A document's content as `{ bytes }` (an ArrayBuffer), or `{ error }` when Unity sent text. */
export function decodeDatabase(content) {
  if (content?.kind === 'bytes' && content.bytes instanceof ArrayBuffer) {
    return { bytes: content.bytes }
  }
  return { error: 'Unity sent this file as text, but SQLite Browser reads database files as raw bytes.' }
}

export function openDatabaseSession() {
  return globalThis.weunity.document.session({
    decode: decodeDatabase,
    // Never called while the editor makes no edits; here so the session takes a bytes document.
    encode: (value) => ({ kind: 'bytes', bytes: value.bytes })
  })
}
