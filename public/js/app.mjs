// PageVoice app: Upload, Processing, Library, Reader (Phone + Tablet).
// Uses textContent and DOM creation only — never innerHTML.
import {
  deleteBook,
  getBookProgress,
  getPage,
  getSavedBook,
  isSampleBook,
  listBooks,
  pageAudioUrl,
  pageImageUrl,
  removeSavedBook,
  savePageText,
  updateLastPage,
  uploadBook,
} from "/js/api.mjs";

const SVG_NS = "http://www.w3.org/2000/svg";

const state = {
  screen: "upload", // "upload" | "working" | "books" | "reader"
  lang: "en",
  agreed: false,
  warning: "",
  filter: "all",
  books: [],
  job: null, // { key, fileName, lang, total, up, pages, t0 }
  reader: {
    key: null,
    title: "",
    lang: "en",
    pages: [],
    pageIndex: 0, // 0-based
    cache: {},    // 1-based page number -> page JSON
    drafts: {},   // 1-based page number -> edited text
    syl: true,
    size: 17,
    picked: -1,
    playing: false,
    rate: 1,
  },
};

let pollTimer = null;
let audioEl = null;
let speechTimer = null;
let lastScrolledThumb = -1;

const el = {
  stage: document.getElementById("pv-stage"),
  shell: document.querySelector(".pv-shell"),
  shelfScroll: document.querySelector(".pv-shelf-scroll"),
  topbar: document.getElementById("pv-topbar"),
  tabs: document.getElementById("pv-tabs"),
  screenUpload: document.getElementById("screen-upload"),
  screenWorking: document.getElementById("screen-working"),
  screenBooks: document.getElementById("screen-books"),
  screenReader: document.getElementById("screen-reader"),
  // Upload
  previewEn: document.getElementById("preview-en"),
  previewKm: document.getElementById("preview-km"),
  stepListenLine: document.getElementById("step-listen-line"),
  stepListenPill: document.getElementById("step-listen-pill"),
  btnEn: document.getElementById("lang-en"),
  btnKm: document.getElementById("lang-km"),
  agree: document.getElementById("agree-box"),
  fileInput: document.getElementById("pdf-input"),
  chooseBtn: document.getElementById("choose-btn"),
  warning: document.getElementById("upload-warning"),
  tabUpload: document.getElementById("tab-upload"),
  tabBooks: document.getElementById("tab-books"),
  // Processing
  workRing: document.getElementById("work-ring"),
  workPct: document.getElementById("work-pct"),
  workMeta: document.getElementById("work-meta"),
  workTitle: document.getElementById("work-title"),
  workEta: document.getElementById("work-eta"),
  workFlying: document.getElementById("work-flying"),
  workSettled: document.getElementById("work-settled"),
  flySheets: [0, 1, 2, 3].map((i) => document.getElementById(`fly-${i}`)),
  workStages: document.getElementById("work-stages"),
  workTiles: document.getElementById("work-tiles"),
  workLegend: document.getElementById("work-legend"),
  workOpen: document.getElementById("work-open"),
  // Library
  booksShelf: document.getElementById("books-shelf"),
  filterBtns: [...document.querySelectorAll("[data-filter]")],
  // Reader
  readerReady: document.getElementById("reader-ready"),
  readerBack: document.getElementById("reader-back"),
  readerSyl: document.getElementById("reader-syl"),
  readerSm: document.getElementById("reader-sm"),
  readerLg: document.getElementById("reader-lg"),
  readerSylWide: document.getElementById("reader-syl-wide"),
  readerSmWide: document.getElementById("reader-sm-wide"),
  readerLgWide: document.getElementById("reader-lg-wide"),
  readerFrame: document.getElementById("reader-frame"),
  sheetLeft: document.getElementById("sheet-left"),
  sheetRight: document.getElementById("sheet-right"),
  readerThumbs: document.getElementById("reader-thumbs"),
  readerPlayer: document.getElementById("reader-player"),
  playerBar: document.getElementById("player-bar"),
  playerFill: document.getElementById("player-fill"),
  playerWord: document.getElementById("player-word"),
  playerWordMain: document.getElementById("player-word-main"),
  playerWordSub: document.getElementById("player-word-sub"),
  playerPrev: document.getElementById("player-prev"),
  playerPlay: document.getElementById("player-play"),
  playerNext: document.getElementById("player-next"),
  playerRate: document.getElementById("player-rate"),
};

const isWide = () => window.innerWidth >= 800;
const hasText = (p) => p && (p.status === "done" || p.status === "unclear" || p.status === "failed");
const bareWord = (t) => String(t || "").replace(/[^\p{L}\p{N}'’-]/gu, "");

function clearChildren(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeSvgIcon(paths) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

function stopAudio() {
  clearInterval(speechTimer);
  speechTimer = null;
  try {
    window.speechSynthesis.cancel();
  } catch {}
  if (audioEl) {
    audioEl.pause();
    audioEl = null;
  }
  state.reader.playing = false;
}

function speakWord(text) {
  if (!text) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = state.reader.rate * 0.95;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch {}
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}

/* ---------------- Processing model ---------------- */
function computeModel(job) {
  const km = job.lang === "km";
  const total = job.total || 0;
  const denom = Math.max(total, 1);
  const pages = job.pages || [];
  const up = job.key ? 1 : job.up;
  const split = job.key ? total : 0;
  const read = pages.filter(hasText).length;
  const voice = km ? 0 : pages.filter((p) => p.audio || p.status === "unclear" || p.status === "failed").length;
  const finished = Boolean(job.key && total > 0 && read === total && (km || voice === total));
  const parts = km ? 3 : 4;
  const pct = finished
    ? 100
    : Math.min(99, Math.floor((100 * (up + split / denom + read / denom + (km ? 0 : voice / denom))) / parts));

  const elapsed = (Date.now() - job.t0) / 1000;
  const left = pct >= 5 ? Math.ceil((elapsed * (100 - pct)) / pct) : 0;
  const eta = finished
    ? "Finished"
    : pct < 5
      ? "Estimating time…"
      : "About " + (left >= 60 ? `${Math.floor(left / 60)} min ` : "") + `${left % 60} s left`;

  const ofTotal = (v) => `${v} of ${total || "…"}`;
  const makeStage = (name, frac, count, last) => ({
    name,
    frac,
    pctText: `${Math.floor(frac * 100)}%`,
    count,
    done: frac >= 1,
    active: frac > 0 && frac < 1,
    last,
  });

  const stages = [
    makeStage("Upload", up, up >= 1 ? "PDF received" : "Sending PDF", false),
    makeStage("Split pages", split / denom, ofTotal(split), false),
    makeStage("Read text", read / denom, ofTotal(read), km),
  ];
  if (!km) {
    stages.push(makeStage("Make voice", voice / denom, ofTotal(voice), true));
  }

  const tileCount = total || 50;
  const tiles = [];
  for (let i = 0; i < tileCount; i += 1) {
    const p = pages[i];
    if (!p || !job.key) tiles.push(job.key ? "split" : "wait");
    else if (p.status === "failed") tiles.push("bad");
    else if (p.audio || (km && hasText(p))) tiles.push("voice");
    else if (hasText(p)) tiles.push("read");
    else tiles.push("split");
  }

  const legend = [
    { label: "Waiting", kind: "wait" },
    { label: "Split", kind: "split" },
  ];
  if (km) {
    legend.push({ label: "Text ready", kind: "voice" });
  } else {
    legend.push({ label: "Text", kind: "read" });
    legend.push({ label: "Voice ready", kind: "voice" });
  }
  if (pages.some((p) => p.status === "failed")) {
    legend.push({ label: "Failed", kind: "bad" });
  }

  const pad = (k) => String(Math.min(Math.max(total, 1), read + 1 + k)).padStart(4, "0");
  const ready = Boolean(pages[0] && hasText(pages[0]));
  const statusTitle = finished
    ? "All pages are ready"
    : !job.key
      ? up < 1
        ? "Uploading your book"
        : "Splitting into pages"
      : read < total
        ? "Reading your pages"
        : "Making the voice";

  return {
    pct,
    eta,
    stages,
    tiles,
    legend,
    read,
    total,
    finished,
    ready,
    statusTitle,
    flyingLabels: [0, 1, 2, 3].map((k) => `p${pad(k)}`),
  };
}

function renderStages(stages, wide) {
  clearChildren(el.workStages);
  for (const s of stages) {
    const row = makeEl("div", "pv-stage-row");
    const dotClass = s.done
      ? "pv-stage-dot pv-stage-dot--done pv-anim"
      : s.active
        ? "pv-stage-dot pv-stage-dot--active pv-anim"
        : "pv-stage-dot pv-anim";

    if (!wide) {
      const rail = makeEl("div", "pv-stage-rail");
      rail.appendChild(makeEl("div", dotClass, s.done ? "✓" : ""));
      if (!s.last) {
        const connClass = s.active
          ? "pv-stage-conn pv-stage-conn--active pv-anim"
          : s.done
            ? "pv-stage-conn pv-stage-conn--done pv-anim"
            : "pv-stage-conn pv-anim";
        rail.appendChild(makeEl("div", connClass));
      }
      row.appendChild(rail);
    }

    const card = makeEl("div", wide ? "pv-stage-card" : "pv-stage-body");
    const head = makeEl("div", "pv-stage-head");
    if (wide) {
      head.appendChild(makeEl("div", dotClass, s.done ? "✓" : ""));
    }
    head.appendChild(makeEl("span", "pv-stage-name", s.name));
    if (!wide) {
      head.appendChild(makeEl("span", "pv-stage-stat", `${s.count} · ${s.pctText}`));
    }
    card.appendChild(head);

    if (wide) {
      card.appendChild(makeEl("div", "pv-stage-pct-big", s.pctText));
    }

    const bar = makeEl("div", "pv-bar");
    const fill = makeEl("div", "pv-bar-fill");
    fill.style.setProperty("--w", `${s.frac * 100}%`);
    if (s.active) fill.appendChild(makeEl("div", "pv-bar-shine pv-anim"));
    bar.appendChild(fill);
    card.appendChild(bar);

    if (wide) {
      card.appendChild(makeEl("div", "pv-stage-stat", s.count));
    }
    row.appendChild(card);

    if (wide && !s.last) {
      const hconnClass = s.active
        ? "pv-stage-hconn pv-stage-hconn--active pv-anim"
        : s.done
          ? "pv-stage-hconn pv-stage-hconn--done pv-anim"
          : "pv-stage-hconn pv-anim";
      row.appendChild(makeEl("div", hconnClass));
    }

    el.workStages.appendChild(row);
  }
}

function renderWorking() {
  if (!state.job) return;
  const wide = isWide();
  const m = computeModel(state.job);

  el.workRing.style.setProperty("--pct", `${m.pct}%`);
  el.workRing.setAttribute("aria-valuenow", String(m.pct));
  el.workPct.textContent = `${m.pct}%`;
  el.workMeta.textContent = `${wide ? "PageVoice · " : ""}${state.job.fileName} · ${m.total || "…"} pages`;
  el.workTitle.textContent = m.statusTitle;
  el.workEta.textContent = m.eta;

  el.workFlying.hidden = m.finished;
  el.workSettled.hidden = !m.finished;
  m.flyingLabels.forEach((label, i) => {
    el.flySheets[i].textContent = label;
  });

  renderStages(m.stages, wide);

  el.workTiles.setAttribute("aria-label", `${m.read} of ${m.total} pages have text`);
  clearChildren(el.workTiles);
  for (const kind of m.tiles) {
    el.workTiles.appendChild(makeEl("div", kind === "wait" ? "pv-tile" : `pv-tile pv-tile--${kind}`));
  }

  clearChildren(el.workLegend);
  for (const item of m.legend) {
    const wrap = makeEl("span", "pv-legend-item");
    wrap.appendChild(makeEl("span", item.kind === "wait" ? "pv-legend-swatch" : `pv-legend-swatch pv-legend-swatch--${item.kind}`));
    wrap.appendChild(document.createTextNode(item.label));
    el.workLegend.appendChild(wrap);
  }

  el.workOpen.disabled = !m.ready;
  el.workOpen.textContent = m.ready ? "Open page 1" : "Waiting for page 1";
}

/* ---------------- Library ---------------- */
let openSwipeSlot = null;

function closeSwipe(except = null) {
  if (openSwipeSlot && openSwipeSlot !== except) {
    openSwipeSlot.classList.remove("pv-book-slot--open");
    openSwipeSlot.style.removeProperty("--swipe");
    openSwipeSlot = null;
  }
}

function attachSwipeToDelete(slot, card, btn) {
  let startX = 0;
  let startY = 0;
  let baseX = 0;
  let lastX = 0;
  let dragging = false;
  let horizontal = false;

  const begin = (x, y) => {
    startX = x;
    startY = y;
    lastX = x;
    baseX = slot.classList.contains("pv-book-slot--open") ? -82 : 0;
    dragging = true;
    horizontal = false;
  };

  const move = (x, y, evt) => {
    if (!dragging) return;
    lastX = x;
    const dx = x - startX;
    const dy = y - startY;
    if (!horizontal) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        dragging = false;
        return;
      }
      if (Math.abs(dx) > 6) {
        horizontal = true;
        closeSwipe(slot);
        slot.classList.add("pv-book-slot--swiping");
        slot.classList.remove("pv-book-slot--open");
      }
    }
    if (horizontal) {
      if (evt && evt.cancelable) evt.preventDefault();
      const next = Math.max(-96, Math.min(0, baseX + dx));
      card.style.setProperty("--swipe", `${next}px`);
    }
  };

  const finish = () => {
    if (!dragging) return;
    dragging = false;
    slot.classList.remove("pv-book-slot--swiping");
    if (!horizontal) return;
    const finalX = Math.max(-96, Math.min(0, baseX + (lastX - startX)));
    card.style.removeProperty("--swipe");
    if (finalX < -34) {
      slot.classList.add("pv-book-slot--open");
      openSwipeSlot = slot;
    } else {
      slot.classList.remove("pv-book-slot--open");
      if (openSwipeSlot === slot) openSwipeSlot = null;
    }
    btn.dataset.swiped = "1";
    setTimeout(() => { delete btn.dataset.swiped; }, 260);
  };

  // Native touch events for smooth iOS/Android swipe without scroll interference
  card.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    begin(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  card.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1) return;
    move(e.touches[0].clientX, e.touches[0].clientY, e);
  }, { passive: false });
  card.addEventListener("touchend", finish);
  card.addEventListener("touchcancel", finish);

  // Mouse drag fallback for desktop
  const onMouseMove = (e) => move(e.clientX, e.clientY, e);
  const onMouseUp = () => {
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    finish();
  };
  card.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    begin(e.clientX, e.clientY);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });
}

function renderBooks() {
  openSwipeSlot = null;
  for (const btn of el.filterBtns) {
    btn.setAttribute("aria-pressed", String(btn.dataset.filter === state.filter));
  }

  clearChildren(el.booksShelf);
  const filtered = state.books.filter((b) => state.filter === "all" || b.lang === state.filter);

  filtered.forEach((book, idx) => {
    const slot = makeEl("div", "pv-book-slot");

    const delBtn = makeEl("button", "pv-book-del", "Delete");
    delBtn.type = "button";
    delBtn.setAttribute("aria-label", `Delete ${book.title}`);
    delBtn.addEventListener("click", async () => {
      delBtn.disabled = true;
      slot.classList.add("pv-book-slot--removing");
      await Promise.all([
        deleteBook(book.key),
        new Promise((res) => setTimeout(res, 220)),
      ]);
      state.books = await listBooks();
      render();
    });
    slot.appendChild(delBtn);

    const card = makeEl("div", "pv-book-card");
    const btn = makeEl("button", "pv-book-btn");
    btn.type = "button";
    btn.setAttribute(
      "aria-label",
      `${book.title}, ${book.lang === "en" ? "listen" : "read only"}, ${book.pages} pages`,
    );

    const cover = makeEl("span", `pv-cover pv-cover--${idx % 4}`);
    cover.appendChild(makeEl("span", "pv-cover-title", book.title));

    const badge = makeEl("span", "pv-cover-badge");
    if (book.lang === "en") {
      badge.appendChild(makeSvgIcon([
        "M4 15v-3a8 8 0 0 1 16 0v3",
        "M4 14h3v6H6a2 2 0 0 1-2-2z",
        "M20 14h-3v6h1a2 2 0 0 0 2-2z",
      ]));
      badge.appendChild(document.createTextNode("Listen"));
    } else {
      badge.appendChild(makeSvgIcon(["M5 6h14M5 12h14M5 18h9"]));
      badge.appendChild(document.createTextNode("Read only"));
    }
    cover.appendChild(badge);
    btn.appendChild(cover);

    btn.appendChild(makeEl("span", "pv-book-meta", `${book.pages} pages · ${book.hoursLeft ?? 24} h left`));

    const track = makeEl("span", "pv-book-track");
    const fill = makeEl("span", "pv-book-fill");
    fill.style.setProperty("--read", `${book.readPct || 0}%`);
    track.appendChild(fill);
    btn.appendChild(track);

    btn.addEventListener("click", () => {
      if (btn.dataset.swiped) return;
      if (slot.classList.contains("pv-book-slot--open")) {
        closeSwipe();
        return;
      }
      closeSwipe();
      openReader(book.key, book.lastPage || 1);
    });

    attachSwipeToDelete(slot, card, btn);
    card.appendChild(btn);
    slot.appendChild(card);
    el.booksShelf.appendChild(slot);
  });

  // "+ Add book" tile
  const addBtn = makeEl("button", "pv-book-btn");
  addBtn.type = "button";
  const addCover = makeEl("span", "pv-add-cover");
  addCover.appendChild(makeEl("span", "pv-add-plus", "+"));
  addCover.appendChild(document.createTextNode("Add book"));
  addBtn.appendChild(addCover);
  addBtn.addEventListener("click", () => navigate("#/upload"));
  el.booksShelf.appendChild(addBtn);
}

/* ---------------- Reader ---------------- */
const readerStep = () => (isWide() ? 2 : 1);
const readerSpreadStart = (idx) => idx - (idx % readerStep());

function triggerFlip(dir) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const leaf = makeEl("div", `pv-leaf ${dir > 0 ? "pv-leaf--next" : "pv-leaf--prev"}`);
  leaf.setAttribute("aria-hidden", "true");
  el.readerFrame.appendChild(leaf);
  setTimeout(() => leaf.remove(), 800);
}

function goReaderPage(newIndex) {
  const total = state.reader.pages.length;
  if (newIndex < 0 || newIndex >= total || newIndex === state.reader.pageIndex) return;
  stopAudio();
  const dir = Math.sign(readerSpreadStart(newIndex) - readerSpreadStart(state.reader.pageIndex));
  if (dir) triggerFlip(dir);
  state.reader.pageIndex = newIndex;
  state.reader.picked = -1;
  updateLastPage(state.reader.key, newIndex + 1);
  history.replaceState(null, "", `#/read/${state.reader.key}/${newIndex + 1}`);
  loadVisiblePages().then(render);
  render();
}

function pickWord(wordIndex, pageIndex) {
  const r = state.reader;
  if (r.lang === "km") return;
  const num = pageIndex + 1;
  const page = r.cache[num];
  if (!page || page.status === "unclear" || !page.tokens?.length) return;
  const clamped = Math.max(0, Math.min(page.tokens.length - 1, wordIndex));
  stopAudio();
  r.pageIndex = pageIndex;
  r.picked = clamped;
  render();
  speakWord(bareWord(page.tokens[clamped].t));
}

function renderSheet(container, pageIdx, side, wide) {
  clearChildren(container);
  const r = state.reader;
  const total = r.pages.length;

  if (pageIdx >= total) {
    container.appendChild(makeEl("div", "pv-page-scroll"));
    container.appendChild(makeEl("div", "pv-page-no", "End of book"));
    return;
  }

  const num = pageIdx + 1;
  const page = r.cache[num];
  const meta = r.pages[pageIdx];
  const needs = Boolean(page && page.status === "unclear");
  const km = r.lang === "km";

  const scroll = makeEl("div", "pv-page-scroll");

  if (!page) {
    const msg = meta && meta.status === "failed" ? "Could not read this page." : "Reading this page…";
    scroll.appendChild(makeEl("p", "pv-page-note", msg));
  } else if (page.status === "failed") {
    scroll.appendChild(makeEl("p", "pv-page-note", "Could not read this page."));
  } else if (km) {
    if (isSampleBook(r.key)) {
      const p = makeEl("p", "pv-km-text", page.text || "");
      p.setAttribute("lang", "km");
      scroll.appendChild(p);
    } else {
      // Khmer PDFs often have broken embedded Unicode; render the original scanned page cleanly
      const img = makeEl("img", "pv-km-scan");
      img.src = pageImageUrl(r.key, num);
      img.alt = `Page ${num}`;
      const zoomPct = Math.round((r.size / (wide ? 19 : 17)) * 100);
      img.style.setProperty("--km-zoom", `${Math.max(80, Math.min(180, zoomPct))}%`);
      scroll.appendChild(img);
    }
    scroll.appendChild(makeEl("p", "pv-km-note", "Text only. Khmer has no audio."));
  } else {
    const wordsWrap = makeEl("div", "pv-words");
    const list = page.tokens || [];
    if (!list.length && !needs) {
      scroll.appendChild(makeEl("p", "pv-page-note", "No text on this page."));
    } else {
      list.forEach((tok, i) => {
        const picked = !needs && pageIdx === r.pageIndex && i === r.picked;
        let cls = "pv-word-btn";
        if (picked) cls += " pv-word-btn--picked";
        if (needs && tok.low) cls += " pv-word-btn--low";
        const wBtn = makeEl("button", cls);
        wBtn.type = "button";
        wBtn.appendChild(makeEl("span", "pv-word-text", tok.t));
        if (r.syl && !needs && tok.syl) {
          wBtn.appendChild(makeEl("span", "pv-word-syl", tok.syl));
        }
        wBtn.addEventListener("click", () => pickWord(i, pageIdx));
        wordsWrap.appendChild(wBtn);
      });
      scroll.appendChild(wordsWrap);
    }
  }
  container.appendChild(scroll);

  if (needs) {
    const box = makeEl("div", "pv-fix-box");
    const id = `fix-${num}`;
    const label = makeEl("label", "pv-fix-label", "One word was not clear. Check the text.");
    label.setAttribute("for", id);
    const area = makeEl("textarea", "pv-fix-input");
    area.id = id;
    area.value = r.drafts[num] ?? (page.text || "");
    area.addEventListener("input", () => {
      r.drafts[num] = area.value;
    });
    const confirmBtn = makeEl("button", "pv-fix-btn", "Text is correct");
    confirmBtn.type = "button";
    confirmBtn.addEventListener("click", async () => {
      const nextText = (r.drafts[num] ?? area.value).trim();
      if (!nextText) return;
      confirmBtn.disabled = true;
      try {
        await savePageText(r.key, num, nextText);
        delete r.drafts[num];
        r.picked = -1;
        const freshBook = await getBookProgress(r.key);
        r.pages = freshBook.pages;
        r.cache[num] = await getPage(r.key, num);
        render();
      } catch (err) {
        confirmBtn.disabled = false;
        label.textContent = err.message;
      }
    });
    box.appendChild(label);
    box.appendChild(area);
    box.appendChild(confirmBtn);
    container.appendChild(box);
  }

  container.appendChild(makeEl("div", "pv-page-no", String(num)));

  const start = readerSpreadStart(r.pageIndex);
  if (side === "left") {
    const prevBtn = makeEl("button", "pv-corner pv-corner--prev", "‹");
    prevBtn.type = "button";
    prevBtn.setAttribute("aria-label", "Turn back");
    prevBtn.disabled = start <= 0;
    prevBtn.addEventListener("click", () => goReaderPage(Math.max(0, start - readerStep())));
    container.appendChild(prevBtn);
  }
  if (!wide || side === "right") {
    const nextBtn = makeEl("button", "pv-corner pv-corner--next", "›");
    nextBtn.type = "button";
    nextBtn.setAttribute("aria-label", "Turn to the next page");
    nextBtn.disabled = start + readerStep() >= total;
    nextBtn.addEventListener("click", () => goReaderPage(Math.min(total - 1, start + readerStep())));
    container.appendChild(nextBtn);
  }
}

function renderReader() {
  const r = state.reader;
  const wide = isWide();
  const km = r.lang === "km";
  const total = r.pages.length;
  const ready = r.pages.filter((p) => p.status === "done").length;

  el.readerFrame.style.setProperty("--reader-size", `${r.size}px`);
  el.readerReady.textContent = wide
    ? `${r.title} · ${km ? "ខ្មែរ" : "English"} · ${ready} of ${total} pages ready`
    : `${ready} of ${total} pages ready`;

  // Header controls for tablet vs phone
  el.readerSyl.hidden = km;
  el.readerSyl.setAttribute("aria-pressed", String(r.syl));
  el.readerSylWide.hidden = !wide || km;
  el.readerSylWide.setAttribute("aria-pressed", String(r.syl));
  el.readerSmWide.hidden = !wide;
  el.readerLgWide.hidden = !wide;

  const start = readerSpreadStart(r.pageIndex);
  renderSheet(el.sheetLeft, start, "left", wide);
  el.sheetRight.hidden = !wide;
  if (wide) {
    renderSheet(el.sheetRight, start + 1, "right", wide);
  }

  // Thumbnails
  clearChildren(el.readerThumbs);
  r.pages.forEach((pg, i) => {
    const cur = i === r.pageIndex;
    const bad = pg.status === "unclear";
    const btn = makeEl("button", cur ? "pv-thumb pv-thumb--cur" : "pv-thumb");
    btn.type = "button";
    btn.setAttribute("aria-label", `Page ${i + 1}${bad ? ", needs check" : ""}`);
    if (cur) btn.setAttribute("aria-current", "true");
    btn.appendChild(makeEl("span", "pv-thumb-line pv-thumb-line--90"));
    btn.appendChild(makeEl("span", "pv-thumb-line pv-thumb-line--70"));
    btn.appendChild(makeEl("span", "pv-thumb-line pv-thumb-line--85"));
    btn.appendChild(makeEl("span", "pv-thumb-line pv-thumb-line--60"));
    btn.appendChild(makeEl("span", "pv-thumb-no", String(i + 1)));
    if (bad) btn.appendChild(makeEl("span", "pv-thumb-bad", "!"));
    btn.addEventListener("click", () => goReaderPage(i));
    el.readerThumbs.appendChild(btn);
  });

  if (lastScrolledThumb !== r.pageIndex) {
    lastScrolledThumb = r.pageIndex;
    el.readerThumbs.querySelector('[aria-current="true"]')?.scrollIntoView({
      inline: "center",
      block: "nearest",
    });
  }

  // Player (English only)
  el.readerPlayer.hidden = km;
  if (!km) {
    const curPage = r.cache[r.pageIndex + 1];
    const tokens = curPage?.tokens || [];
    const word = tokens[r.picked];
    const needs = Boolean(curPage && curPage.status === "unclear");
    const pos = tokens.length && r.picked >= 0 ? Math.round(((r.picked + 1) / tokens.length) * 100) : 0;
    el.playerBar.setAttribute("aria-valuenow", String(pos));
    el.playerFill.style.setProperty("--pos", `${pos}%`);
    el.playerWordMain.textContent = word ? bareWord(word.t) || word.t : needs ? "Check first" : "Tap a word";
    el.playerWordSub.textContent = word ? word.syl || "" : "";
    el.playerPlay.textContent = r.playing ? "Stop" : wide ? "Play page" : "Play";
    el.playerPlay.disabled = needs || !tokens.length;
    el.playerRate.textContent = `${r.rate}×`;
  }
}

async function loadVisiblePages() {
  const r = state.reader;
  const start = readerSpreadStart(r.pageIndex);
  const nums = readerStep() === 2 ? [start + 1, start + 2] : [start + 1];
  await Promise.all(
    nums.map(async (num) => {
      if (num < 1 || num > r.pages.length) return;
      const existing = r.cache[num];
      const meta = r.pages[num - 1];
      if (!existing || (meta && meta.audio && !existing.audio)) {
        const fetched = await getPage(r.key, num);
        if (fetched) r.cache[num] = fetched;
      }
    }),
  );
}

async function openReader(key, pageNum = 1) {
  stopPolling();
  stopAudio();
  state.screen = "reader";
  lastScrolledThumb = -1;
  try {
    const book = await getBookProgress(key);
    const saved = getSavedBook(key);
    const r = state.reader;
    if (r.key !== key) {
      r.cache = {};
      r.drafts = {};
    }
    r.key = key;
    r.title = saved ? saved.title : "Book";
    r.lang = book.lang;
    r.pages = book.pages;
    r.pageIndex = Math.min(Math.max(pageNum - 1, 0), Math.max(book.pages.length - 1, 0));
    r.size = isWide() ? 19 : 17;
    r.picked = -1;
    history.replaceState(null, "", `#/read/${key}/${r.pageIndex + 1}`);
    await loadVisiblePages();
    render();

    // Poll in background while pages or audio are still finishing
    pollTimer = setInterval(async () => {
      if (state.screen !== "reader" || state.reader.key !== key) {
        stopPolling();
        return;
      }
      try {
        const latest = await getBookProgress(key);
        state.reader.pages = latest.pages;
        await loadVisiblePages();
        render();
        const allDone = latest.pages.every(
          (p) => p.status !== "waiting" && (latest.lang === "km" || p.audio || p.status !== "done"),
        );
        if (allDone) stopPolling();
      } catch {
        stopPolling();
      }
    }, 3000);
  } catch (err) {
    removeSavedBook(key);
    state.screen = "books";
    state.warning = err.message;
    await loadBooksScreen();
  }
}

/* ---------------- Upload ---------------- */
function renderUpload() {
  const isEn = state.lang === "en";
  el.previewEn.hidden = !isEn;
  el.previewKm.hidden = isEn;
  el.stepListenLine.hidden = !isEn;
  el.stepListenPill.hidden = !isEn;
  el.btnEn.setAttribute("aria-pressed", String(isEn));
  el.btnKm.setAttribute("aria-pressed", String(!isEn));
  el.agree.checked = state.agreed;
  el.warning.textContent = state.warning;
}

/* ---------------- Master render ---------------- */
function render() {
  const s = state.screen;
  const wide = isWide() && (s === "working" || s === "reader" || s === "books");
  const isReader = s === "reader";

  el.stage.classList.toggle("pv-stage--wide", wide);
  el.stage.classList.toggle("pv-stage--reader", isReader);

  el.topbar.hidden = isReader || (s === "working" && isWide());
  el.tabs.hidden = isReader;

  el.screenUpload.hidden = s !== "upload";
  el.screenWorking.hidden = s !== "working";
  el.screenBooks.hidden = s !== "books";
  el.screenReader.hidden = s !== "reader";

  const onUpload = s === "upload" || s === "working";
  el.tabUpload.classList.toggle("pv-tab-btn--active", onUpload);
  el.tabBooks.classList.toggle("pv-tab-btn--active", !onUpload);

  if (s === "upload") renderUpload();
  else if (s === "working") renderWorking();
  else if (s === "books") renderBooks();
  else if (s === "reader") renderReader();
}

function startJobPolling(key) {
  stopPolling();
  const tick = async () => {
    if (!state.job || state.job.key !== key || state.screen !== "working") {
      stopPolling();
      return;
    }
    try {
      const data = await getBookProgress(key);
      state.job.pages = data.pages;
      state.job.total = data.pages.length;
      state.job.lang = data.lang;
      if (computeModel(state.job).finished) stopPolling();
      render();
    } catch (err) {
      stopPolling();
      state.screen = "upload";
      state.warning = err.message;
      render();
    }
  };
  tick();
  pollTimer = setInterval(tick, 1500);
}

async function loadBooksScreen() {
  stopPolling();
  stopAudio();
  state.screen = "books";
  state.books = await listBooks();
  render();
}

function navigate(hash) {
  if (window.location.hash === hash) {
    route();
  } else {
    window.location.hash = hash;
  }
}

function route() {
  stopPolling();
  stopAudio();
  el.tabs.classList.remove("pv-tabs--hidden");
  if (el.shell) el.shell.scrollTop = 0;
  if (el.shelfScroll) el.shelfScroll.scrollTop = 0;
  const [, view, key, num] = window.location.hash.slice(1).split("/");
  if (view === "read" && key) {
    openReader(key, Number(num) || 1);
    return;
  }
  if (view === "book" && key) {
    const saved = getSavedBook(key);
    state.job = {
      key,
      fileName: saved ? saved.fileName : "book.pdf",
      lang: saved ? saved.lang : "en",
      total: saved ? saved.pages : 0,
      up: 1,
      pages: [],
      t0: saved ? saved.createdAt : Date.now(),
    };
    state.screen = "working";
    startJobPolling(key);
    render();
    return;
  }
  if (view === "books") {
    loadBooksScreen();
    return;
  }
  state.screen = "upload";
  render();
}

/* ---------------- Events ---------------- */
el.btnEn.addEventListener("click", () => {
  state.lang = "en";
  render();
});
el.btnKm.addEventListener("click", () => {
  state.lang = "km";
  render();
});
el.agree.addEventListener("change", () => {
  state.agreed = el.agree.checked;
  state.warning = "";
  render();
});
el.chooseBtn.addEventListener("click", () => {
  if (!state.agreed) {
    state.warning = "Tick the box first.";
    render();
    return;
  }
  el.fileInput.value = "";
  el.fileInput.click();
});

el.fileInput.addEventListener("change", async () => {
  const file = el.fileInput.files[0];
  if (!file) return;
  stopPolling();
  state.warning = "";
  state.job = {
    key: null,
    fileName: file.name,
    lang: state.lang,
    total: 0,
    up: 0,
    pages: [],
    t0: Date.now(),
  };
  state.screen = "working";
  render();

  try {
    const book = await uploadBook({
      file,
      lang: state.lang,
      confirmedRights: state.agreed,
      onProgress: (frac) => {
        if (state.job) {
          state.job.up = frac;
          render();
        }
      },
    });
    state.job.key = book.key;
    state.job.total = book.pages;
    state.job.up = 1;
    history.replaceState(null, "", `#/book/${book.key}`);
    startJobPolling(book.key);
    render();
  } catch (err) {
    state.screen = "upload";
    state.job = null;
    state.warning = err.message;
    render();
  }
});

el.workOpen.addEventListener("click", () => {
  if (!state.job || !state.job.key) return;
  navigate(`#/read/${state.job.key}/1`);
});

el.tabUpload.addEventListener("click", () => navigate("#/upload"));
el.tabBooks.addEventListener("click", () => navigate("#/books"));

for (const btn of el.filterBtns) {
  btn.addEventListener("click", () => {
    state.filter = btn.dataset.filter;
    render();
  });
}

el.readerBack.addEventListener("click", () => navigate("#/books"));

const toggleSyl = () => {
  state.reader.syl = !state.reader.syl;
  render();
};
const zoomOut = () => {
  state.reader.size = Math.max(13, state.reader.size - 2);
  render();
};
const zoomIn = () => {
  state.reader.size = Math.min(29, state.reader.size + 2);
  render();
};
el.readerSyl.addEventListener("click", toggleSyl);
el.readerSylWide.addEventListener("click", toggleSyl);
el.readerSm.addEventListener("click", zoomOut);
el.readerSmWide.addEventListener("click", zoomOut);
el.readerLg.addEventListener("click", zoomIn);
el.readerLgWide.addEventListener("click", zoomIn);

el.playerWord.addEventListener("click", () => {
  const page = state.reader.cache[state.reader.pageIndex + 1];
  const w = page?.tokens?.[state.reader.picked];
  if (w) speakWord(bareWord(w.t));
});

el.playerPrev.addEventListener("click", () => {
  pickWord(state.reader.picked <= 0 ? 0 : state.reader.picked - 1, state.reader.pageIndex);
});
el.playerNext.addEventListener("click", () => {
  pickWord(state.reader.picked + 1, state.reader.pageIndex);
});

el.playerRate.addEventListener("click", () => {
  const r = state.reader;
  r.rate = r.rate === 1 ? 0.6 : r.rate === 0.6 ? 0.8 : 1;
  if (audioEl) audioEl.playbackRate = r.rate;
  render();
});

el.playerPlay.addEventListener("click", () => {
  const r = state.reader;
  if (r.playing) {
    stopAudio();
    render();
    return;
  }
  const num = r.pageIndex + 1;
  const page = r.cache[num];
  const tokens = page?.tokens || [];
  if (!tokens.length || page.status === "unclear" || r.lang === "km") return;

  stopAudio();
  r.playing = true;
  r.picked = 0;
  render();

  if (page.audio && page.timings?.length) {
    audioEl = new Audio(pageAudioUrl(r.key, num));
    audioEl.playbackRate = r.rate;
    audioEl.addEventListener("timeupdate", () => {
      if (!audioEl) return;
      const idx = page.timings.findIndex((t) => audioEl.currentTime >= t.start && audioEl.currentTime < t.end);
      if (idx >= 0 && idx !== r.picked) {
        r.picked = idx;
        render();
      }
    });
    audioEl.addEventListener("ended", () => {
      stopAudio();
      render();
    });
    audioEl.play().catch(() => {
      stopAudio();
      render();
    });
  } else {
    speakWord(tokens.map((t) => t.t).join(" "));
    let i = 0;
    speechTimer = setInterval(() => {
      i += 1;
      if (i >= tokens.length) {
        stopAudio();
        r.picked = -1;
      } else {
        r.picked = i;
      }
      render();
    }, 420 / r.rate);
  }
});

function attachAutoHideBar(scroller) {
  if (!scroller) return;
  let lastY = 0;
  scroller.addEventListener("scroll", () => {
    const y = scroller.scrollTop;
    const delta = y - lastY;
    if (y <= 8) {
      el.tabs.classList.remove("pv-tabs--hidden");
    } else if (delta > 6) {
      el.tabs.classList.add("pv-tabs--hidden");
    } else if (delta < -6) {
      el.tabs.classList.remove("pv-tabs--hidden");
    }
    lastY = y;
  }, { passive: true });
}

attachAutoHideBar(el.shell);
attachAutoHideBar(el.shelfScroll);

window.addEventListener("hashchange", route);
window.addEventListener("resize", () => {
  if (state.screen === "reader") {
    loadVisiblePages().then(render);
  }
  render();
});

route();
