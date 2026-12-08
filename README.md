# Homework Splitter · Handwritten Answers

Turn a textbook PDF or Word assignment into one page per question, write your answers by hand with a pen tablet, and export everything as a single PDF.

**[Try it online](https://ruolinlai.github.io/HomeworkSplitter/)** · **[Download for Windows](https://github.com/RuolinLai/HomeworkSplitter/releases)**

Everything runs locally on your computer. No account is needed and nothing is uploaded to the internet.

The interface is available in **English and Chinese**. Use the `EN` / `中文` button in the top-right corner to switch. The first time, the app picks the language of your system.

## How it works

### 1. Upload

Choose a PDF or Word file and type the questions you were assigned, just as your teacher wrote them, for example `#1, 4ef, 6-9`.

![Upload page: choose a file and enter the assigned questions](docs/screenshots/upload.png)

### 2. Check the questions

The app finds each question and draws a coloured box around it. Text shared by several questions, like a table, is detected as **shared material** (dashed box) and shown with each of those questions. A question that runs onto the next column or page is kept together, as with question 7 (1/2) here. If something is off, you can move, resize, split, merge or delete the boxes.

![Checking the detected questions](docs/screenshots/segment.png)

### 3. Answer by hand

Each question gets its own sheet. Write on it with a pen tablet, using pens in several colours and sizes, a highlighter, an eraser and a lasso. The sidebar shows which questions are done, and your work is saved automatically.

![Writing answers by hand](docs/screenshots/answer.png)

### 4. Export

All questions and your handwritten answers are combined into one PDF, with your name, subject and date at the top, ready to hand in.

![The exported PDF](docs/screenshots/export.png)

## Requirements

- Windows 10 or 11
- [Node.js](https://nodejs.org) 24 or newer (only needed for the web version)
- A pen tablet such as a Wacom is recommended. Without one, you can turn on mouse drawing.
- To upload Word files: Microsoft Word or LibreOffice. Without either, save the file as PDF in Word first.

## Three ways to run it

All three use the same code and look the same.

| | Online version | Desktop version | Local web version |
|---|---|---|---|
| Start | Open <https://ruolinlai.github.io/HomeworkSplitter/> | Desktop / Start-menu icon | Double-click `start.bat` |
| Install | Nothing | [Download from Releases](https://github.com/RuolinLai/HomeworkSplitter/releases) | Node.js 24+ |
| Export PDF | Downloaded to the browser's Downloads folder | "Save as" dialog, then buttons to open the PDF or show it in its folder | Downloaded to the browser's Downloads folder |
| Word upload | Not supported: save as PDF first | Converted directly by the app | Needs the `start.bat` console window to stay open |

**Your homework is not shared between versions,** or between browsers and computers. Each one keeps its own saved work on that device, so pick one and stick with it.

### Online version

Open <https://ruolinlai.github.io/HomeworkSplitter/> in Chrome or Edge. Everything still runs on your own computer: your PDFs and handwriting are never uploaded.

### Local web version

Double-click `start.bat`. The first run installs dependencies and builds the app automatically. It then starts a local server at <http://localhost:5317> and opens your browser.

Keep the black console window open while you use the app. Closing it stops Word conversion.

### Desktop version

Download `HomeworkSplitter_<version>_x64-setup.exe` from [Releases](https://github.com/RuolinLai/HomeworkSplitter/releases) and run it. Administrator rights are not needed. Windows may warn that the installer is unsigned: click **More info → Run anyway**. To build the installer yourself, see [Building the desktop version](#building-the-desktop-version).

## Using the app

### Choosing questions

Type the questions the way your teacher wrote them, for example `#1, 4ef, 5cef, 6-9`.

- `6-9` means questions 6 to 9.
- `4ef` means only parts e and f of question 4. If parts are not split into separate pages, the question is labelled "4ef".
- You can also limit the page range. Answer pages at the back of a textbook (with "Answers" as the footer or heading) are skipped automatically.

### Writing

- Only the pen writes. Drag with a finger or use the mouse wheel to scroll.
- No pen tablet? Turn on **Allow mouse drawing** (the mouse icon) in the toolbar.
- The pen's eraser end or side button works as a temporary eraser.

### Keyboard shortcuts

On the answer page:

| Key | Action |
|---|---|
| `Ctrl+Z` | Undo |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |
| `P` / `H` / `E` / `L` | Pen / Highlighter / Eraser / Lasso |
| `Delete` or `Backspace` | Delete the lasso selection |
| `Esc` | Clear the selection |
| `PageUp` / `PageDown` or `Alt+←` / `Alt+→` | Previous / next question |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / zoom out / reset zoom |

On the question-checking page:

| Key | Action |
|---|---|
| `Delete` or `Backspace` | Delete the selected box |
| `Esc` | Cancel the selection or the current tool |
| `PageUp` / `PageDown` | Previous / next page |

### Saving

Your work is saved in the browser's local storage (IndexedDB) about 1 second after each stroke. To continue unfinished homework, open it from the home page.

Clearing your browser data deletes saved homework. Export a PDF when you finish.

### Scanned PDFs and Word files

- **Scanned PDFs** (no text layer) are read with offline OCR (Tesseract), at about 5 seconds per page. Only English text is recognised.
- **Word files** are converted with Microsoft Word first, then LibreOffice. If neither is installed, the app asks you to save the file as PDF yourself.

## Troubleshooting

| Problem | Fix |
|---|---|
| The pen draws with no pressure, or does not draw at all | In the Wacom driver settings, turn on **Windows Ink** for your browser. |
| "Can't reach the local server" | The `start.bat` window was closed. Double-click `start.bat` again, then refresh the page. |
| Code changes don't show up in the web version | `start.bat` only builds when `web/dist` is missing. Run `npm run build` or delete `web/dist`. |
| Port 5317 is already in use | Set another port first, for example `set PORT=5400` in the same console, then run `node server/index.ts --open`. |

## Development

```bash
npm install
node server/index.ts   # local server (Word → PDF at /convert), port 5317
npm run dev            # Vite dev server at :5173; /convert is proxied to 5317
npm test               # question detection, range parsing, sample-PDF integration tests
npm run typecheck      # TypeScript check only
npm run build          # type check + build to web/dist
```

`samples/sample-textbook.pdf` is a test file generated by `node scripts/make-sample.mjs`. It covers single and double columns, figures, questions spanning pages, sub-parts and shared material.

`scripts/copy-assets.mjs` runs before `dev` and `build`. It copies the pdf.js and Tesseract files into `web/public/` so the app works fully offline.

### Project layout

```
server/index.ts      Express server: serves web/dist and converts Word → PDF
web/src/
  pages/             Upload → Segment (check questions) → Answer → Export
  pdf/               PDF loading, text lines, column and question detection, OCR
  ink/               Pen canvas, strokes and tools
  export/            Builds the final PDF (pdf-lib)
  store/             App state (zustand) and saving (Dexie / IndexedDB)
  platform.ts        The only place where web and desktop behave differently
  i18n.tsx           Language switch; UI text is written as tr('中文', 'English')
src-tauri/           Desktop app (Tauri 2 + Rust)
scripts/             Asset copy and sample-PDF generator
```

### Building the desktop version

You need Rust with the GNU toolchain and MinGW, and `%USERPROFILE%\.cargo\bin` must be on your `PATH`.

```bash
npm run desktop:build   # builds the installer
npm run desktop:dev     # dev mode with live reload
```

The installer is written to `src-tauri/target/release/bundle/nsis/`.

### Deploying the online version

`.github/workflows/pages.yml` builds the app and publishes it to GitHub Pages on every push to `main`. It builds with `VITE_BASE=/<repo name>/` (the site lives under that sub-path) and `VITE_STATIC_SITE=1` (no local server, so Word upload is turned off).

### Adding or changing UI text

Write every visible string as `tr('中文', 'English')`. Inside React components, get `tr` from `useTr()` so the component re-renders when the language changes. Messages from the local server and the desktop app follow the language sent in the `x-lang` request header.

## License

[MIT](LICENSE)
