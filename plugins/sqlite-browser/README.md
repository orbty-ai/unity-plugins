# SQLite Browser for Unity

Open SQLite databases in a Unity editor tab. Browse every table, view, index and trigger, and scroll or filter through millions of rows without leaving Unity. It only reads: nothing in the database changes.

![SQLite Browser showing the tracks table of a music database, with its tables, views and triggers listed on the left](../../assets/unity-sqlite-browser/tracks.png)

![Filtering rows in a light theme, with a cell's full value shown below the grid](../../assets/unity-sqlite-browser/filter.png)

## Use it

After installing it from **Settings → Plugins**, open any `.db`, `.sqlite`, `.sqlite3` or `.db3` file from the file explorer. To see the raw file instead, switch the tab to **Source**.

- **Tables:** pick one on the left to see its rows. The grid only draws the rows on screen, so tables with millions of rows scroll smoothly.
- **Filter rows:** type in the box at the top right to keep rows where any column contains the text.
- **Cell values:** select a cell to see its full value below the grid. Long text wraps and binary values show as hex.
- **Schema:** see the `CREATE` statement of any table, view, index or trigger. Views show their query, since a view stores no rows of its own.
- **Copy:** copy the selected cell with ⌘C or Ctrl+C.

The browser follows your Unity theme and reloads when the file changes on disk.

## Good to know

- **Read-only.** To change data, use the `sqlite3` command line or your app.
- **Files up to 64 MB.** That is the most Unity hands to a plugin editor. A large file can take a few seconds to show its first rows.
- **Recent writes may be missing.** In a database that uses write-ahead logging, the newest changes can sit in a separate `-wal` file that this browser doesn't read; it shows a notice when that may be the case. Reopen the file after the app closes the database.
- **No network.** The browser runs in Unity's sandbox for plugin editors, with no network access, and reads the file with its own SQLite reader. Encrypted databases can't be opened.

## License

MIT. See [LICENSE](LICENSE).
