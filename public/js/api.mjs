// Data layer for PageVoice. Talks to FastAPI for real books & pages;
// falls back to sample data when no books have been uploaded yet.

const LIB_KEY = "pagevoice.library";

const SAMPLE_BOOKS = [
  {
    id: "BK-3f9a1c2e",
    key: "sample-en-1",
    title: "English for Beginners",
    fileName: "english-for-beginners.pdf",
    lang: "en",
    pages: 5,
    hoursLeft: 23,
    readPct: 40,
    lastPage: 1,
    sample: true,
  },
  {
    id: "BK-7b2d4e10",
    key: "sample-en-2",
    title: "Garden Stories",
    fileName: "garden-stories.pdf",
    lang: "en",
    pages: 5,
    hoursLeft: 19,
    readPct: 12,
    lastPage: 1,
    sample: true,
  },
  {
    id: "BK-9c4f1a88",
    key: "sample-en-3",
    title: "Numbers and Colors",
    fileName: "numbers-and-colors.pdf",
    lang: "en",
    pages: 5,
    hoursLeft: 8,
    readPct: 0,
    lastPage: 1,
    sample: true,
  },
  {
    id: "BK-1a8e5d03",
    key: "sample-km-1",
    title: "រៀនអាន",
    fileName: "khmer-reader.pdf",
    lang: "km",
    pages: 2,
    hoursLeft: 5,
    readPct: 70,
    lastPage: 1,
    sample: true,
  },
];

const SAMPLE_EN_PAGES = [
  {
    number: 1,
    status: "done",
    lang: "en",
    text: "This example is important. Every morning, beautiful birds sing.",
    tokens: [
      { t: "This", syl: "" },
      { t: "example", syl: "/ex.am.ple/" },
      { t: "is", syl: "" },
      { t: "important.", syl: "/im.por.tant/" },
      { t: "Every", syl: "/ev.ery/" },
      { t: "morning,", syl: "/morn.ing/" },
      { t: "beautiful", syl: "/beau.ti.ful/" },
      { t: "birds", syl: "" },
      { t: "sing.", syl: "" },
    ],
  },
  {
    number: 2,
    status: "done",
    lang: "en",
    text: "The children open their books and read aloud.",
    tokens: [
      { t: "The", syl: "" },
      { t: "children", syl: "/chil.dren/" },
      { t: "open", syl: "/o.pen/" },
      { t: "their", syl: "" },
      { t: "books", syl: "" },
      { t: "and", syl: "" },
      { t: "read", syl: "" },
      { t: "aloud.", syl: "/a.loud/" },
    ],
  },
  {
    number: 3,
    status: "done",
    lang: "en",
    text: "A garden needs water, sunlight and patience.",
    tokens: [
      { t: "A", syl: "" },
      { t: "garden", syl: "/gar.den/" },
      { t: "needs", syl: "" },
      { t: "water,", syl: "/wa.ter/" },
      { t: "sunlight", syl: "/sun.light/" },
      { t: "and", syl: "" },
      { t: "patience.", syl: "/pa.tience/" },
    ],
  },
  {
    number: 4,
    status: "done",
    lang: "en",
    text: "Today we will learn numbers and colors.",
    tokens: [
      { t: "Today", syl: "/to.day/" },
      { t: "we", syl: "" },
      { t: "will", syl: "" },
      { t: "learn", syl: "" },
      { t: "numbers", syl: "/num.bers/" },
      { t: "and", syl: "" },
      { t: "colors.", syl: "/col.ors/" },
    ],
  },
  {
    number: 5,
    status: "unclear",
    lang: "en",
    text: "The little river runs beside the vi1lage.",
    tokens: [
      { t: "The", syl: "" },
      { t: "little", syl: "/lit.tle/" },
      { t: "river", syl: "/riv.er/" },
      { t: "runs", syl: "" },
      { t: "beside", syl: "/be.side/" },
      { t: "the", syl: "" },
      { t: "vi1lage.", syl: "", low: true },
    ],
  },
];

const SAMPLE_KM_PAGES = [
  {
    number: 1,
    status: "done",
    lang: "km",
    text: "សៀវភៅនេះសម្រាប់អ្នកចាប់ផ្ដើមរៀនភាសាអង់គ្លេស។",
    tokens: [],
  },
  {
    number: 2,
    status: "done",
    lang: "km",
    text: "ការអានជារៀងរាល់ថ្ងៃជួយឱ្យអ្នករីកចម្រើន។",
    tokens: [],
  },
];

const sampleEdits = new Map();

function readSavedBooks() {
  try {
    return JSON.parse(localStorage.getItem(LIB_KEY) || "[]");
  } catch {
    return [];
  }
}

function writeSavedBooks(books) {
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(books));
  } catch {}
}

export function getSavedBook(key) {
  return readSavedBooks().find((b) => b.key === key)
    || SAMPLE_BOOKS.find((b) => b.key === key)
    || null;
}

export function updateLastPage(key, pageNumber) {
  const saved = readSavedBooks();
  const book = saved.find((b) => b.key === key);
  if (book) {
    book.lastPage = pageNumber;
    book.readPct = Math.round((100 * pageNumber) / Math.max(book.pages, 1));
    writeSavedBooks(saved);
  }
}

export function removeSavedBook(key) {
  writeSavedBooks(readSavedBooks().filter((b) => b.key !== key));
}

const DISMISSED_KEY = "pagevoice.dismissed";
function readDismissed() {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "[]");
  } catch {
    return [];
  }
}

export async function deleteBook(key) {
  const isSample = SAMPLE_BOOKS.some((b) => b.key === key);
  if (isSample) {
    const next = [...new Set([...readDismissed(), key])];
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {}
    return;
  }
  removeSavedBook(key);
  try {
    await fetch(`/books/${encodeURIComponent(key)}`, { method: "DELETE" });
  } catch {}
}

export async function listBooks() {
  const saved = readSavedBooks();
  const now = Date.now();
  const real = saved.map((b) => ({
    ...b,
    hoursLeft: Math.max(0, Math.ceil((b.createdAt + 24 * 3600 * 1000 - now) / 3600000)),
    readPct: b.readPct ?? Math.round((100 * (b.lastPage || 0)) / Math.max(b.pages || 1, 1)),
  }));
  if (real.length) return real;
  const dismissed = new Set(readDismissed());
  return structuredClone(SAMPLE_BOOKS.filter((b) => !dismissed.has(b.key)));
}

export function uploadBook({ file, lang, confirmedRights, onProgress }) {
  if (!confirmedRights) {
    return Promise.reject(new Error("Tick the box first."));
  }
  if (lang !== "en" && lang !== "km") {
    return Promise.reject(new Error("Language must be English or Khmer."));
  }
  if (!file) {
    return Promise.reject(new Error("Please choose a PDF file."));
  }

  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.set("file", file);
    body.set("lang", lang);
    body.set("confirm_rights", "true");

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/books");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.min(0.99, e.loaded / e.total));
      }
    };
    xhr.onerror = () => reject(new Error("Could not reach the server. Check your connection."));
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status !== 200) {
        reject(new Error(data.detail || "Upload failed. Please try again."));
        return;
      }
      const entry = {
        key: data.key,
        id: data.id,
        title: file.name.replace(/\.pdf$/i, ""),
        fileName: file.name,
        lang,
        pages: data.pages,
        createdAt: Date.now(),
        lastPage: 1,
        readPct: 0,
      };
      writeSavedBooks([entry, ...readSavedBooks().filter((b) => b.key !== entry.key)]);
      resolve(entry);
    };
    xhr.send(body);
  });
}

export async function getBookProgress(key) {
  const sample = SAMPLE_BOOKS.find((b) => b.key === key);
  if (sample) {
    const src = sample.lang === "km" ? SAMPLE_KM_PAGES : SAMPLE_EN_PAGES;
    return {
      id: sample.id,
      lang: sample.lang,
      pages: src.map((p) => {
        const edited = sampleEdits.get(`${key}:${p.number}`);
        return {
          number: p.number,
          id: `${sample.id}-p${String(p.number).padStart(4, "0")}`,
          status: edited ? "done" : p.status,
          audio: false,
        };
      }),
    };
  }

  const r = await fetch(`/books/${encodeURIComponent(key)}`);
  if (!r.ok) {
    let msg = "Book not found.";
    try {
      msg = (await r.json()).detail || msg;
    } catch {}
    throw new Error(msg);
  }
  return r.json();
}

export async function getPage(key, number) {
  const sample = SAMPLE_BOOKS.find((b) => b.key === key);
  if (sample) {
    const src = sample.lang === "km" ? SAMPLE_KM_PAGES : SAMPLE_EN_PAGES;
    const found = src.find((p) => p.number === number);
    if (!found) return null;
    const edited = sampleEdits.get(`${key}:${number}`);
    if (edited) {
      return {
        ...found,
        status: "done",
        text: edited,
        tokens: sample.lang === "en"
          ? edited.split(/\s+/).filter(Boolean).map((t) => ({ t, syl: "" }))
          : [],
      };
    }
    return structuredClone(found);
  }

  const r = await fetch(`/books/${encodeURIComponent(key)}/pages/${number}`);
  if (!r.ok) return null;
  return r.json();
}

export async function savePageText(key, number, text) {
  const sample = SAMPLE_BOOKS.find((b) => b.key === key);
  if (sample) {
    sampleEdits.set(`${key}:${number}`, text);
    return getPage(key, number);
  }

  const r = await fetch(`/books/${encodeURIComponent(key)}/pages/${number}/text`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!r.ok) {
    let msg = "Could not save text.";
    try {
      msg = (await r.json()).detail || msg;
    } catch {}
    throw new Error(msg);
  }
  return r.json();
}

export function pageAudioUrl(key, number) {
  return `/books/${encodeURIComponent(key)}/pages/${number}/audio`;
}

export function pageImageUrl(key, number) {
  return `/books/${encodeURIComponent(key)}/pages/${number}/image`;
}

export function isSampleBook(key) {
  return SAMPLE_BOOKS.some((b) => b.key === key);
}
