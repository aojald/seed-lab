# Seed Lab

**Search randomness. Manage what remains.**

A browser companion for the [Cyma Forma RND Synth](https://www.cyma.space/).  
It helps you explore the synth’s seed space, audition patches on the hardware, and keep a small library of keepers — all in the browser, with no server-side backend.

Live demo (when deployed): your GitHub Pages URL for this repo.

---

## What it does

The RND builds patches from a 32-bit **seed**. Seed Lab lets you:

1. **Search** — scan seeds offline against filters (engine, scale, tempo, play style, track count, …) and list matches with human-readable 3-word phrases.
2. **Audition** — send a seed to the connected RND over USB MIDI, step through hits, like / dislike without leaving the search page.
3. **Device** — load / read the current seed, watch for changes, tweak live mix controls (volume, scale, tonic, reverb).
4. **Library** — store liked and passed seeds in the browser, add notes, import / export JSON backups.

Nothing is uploaded to a cloud API: search runs locally (Web Workers), MIDI talks only to your USB device, and the library lives in `localStorage` until you export it.

---

## How it works

### Seeds & phrases

Each patch is identified by a seed (`0x……`). Seed Lab also shows a **3-word phrase** (BIP39-style wordlist + checksum) for the same value, so you can copy / share seeds as words or hex interchangeably.

### Search

Filters describe what you want (e.g. Acid on all tracks, loop vs one-off, tempo range). A background worker scans a range of the seed space and returns hits that match. You can:

- continue from where the last scan stopped  
- hide seeds you’ve already rated  
- skip disliked seeds during the scan  

Keyboard (when not typing in a field):

| Key | Action |
|-----|--------|
| `J` / `↓` | Next hit + send to device |
| `K` / `↑` | Previous hit + send |
| `Space` | Re-send current seed |
| `L` | Like |
| `D` | Dislike (then auto-advance) |

### Device & MIDI

Uses the browser **Web MIDI** API (Chrome or Edge recommended; allow SysEx). Typical flow: unlock → send seed → stay unlocked so the sequencer keeps running. Live controls send standard MIDI CCs / notes to the RND.

**Reverb (CC91):** applied on the RND’s stereo mix output. The four USB audio channels are dry (pre-reverb), so you won’t hear reverb changes over USB stems — use the hardware mix / headphones out.

**Scale & tonic:** changing them on the Device page can lock those choices on the RND and change which engines a seed produces. Search always assumes unlocked. Power-cycle the RND to clear locks if predictions no longer match.

### Library

Liked / disliked seeds, optional notes, filters, and JSON import/export. Data stays in that browser profile unless you export.

---

## Requirements

- Chrome or Edge (Web MIDI + SysEx)
- RND Synth connected over USB to **the same computer** running the page
- HTTPS or `localhost` (required by browsers for MIDI)

Hosting only serves the static UI; the synth must be plugged into the machine you’re using.

---

## Run locally

```bash
./serve.sh
# → http://127.0.0.1:8790/
```

Or any static file server in this directory (ES modules won’t load from `file://`).

---

## Deploy (GitHub Pages)

This repo is static files only (plus `.nojekyll`).

1. Push `main` to GitHub.
2. **Settings → Pages** → Deploy from branch → `main` / `/ (root)`.
3. Open the Pages URL GitHub shows for the repo.

Optional helper (needs [GitHub CLI](https://cli.github.com/) logged in):

```bash
./publish.sh
```

---

## Privacy

- No accounts, no analytics baked into the app.
- Library and last search filters stay in your browser storage.
- Export the library if you want a backup or to move machines.
