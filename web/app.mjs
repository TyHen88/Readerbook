// PageVoice screens: Upload, Processing, Books (library), Reader (phone + tablet).
const app = document.getElementById("app");
const LIB = "readerbook.library";
const COVERS = ["#4b3fd6", "#0f7c8c", "#8a2f86", "#2a4fa8", "#a8452a"];
const lib = () => JSON.parse(localStorage.getItem(LIB) || "[]");
const saveLib = (l) => localStorage.setItem(LIB, JSON.stringify(l));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const bare = (t) => t.replace(/[^\p{L}\p{N}'-]/gu, "");

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = "Something went wrong. Please try again.";
    try { msg = (await r.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return r;
}

let timer, audio, speechTimer;
function halt() {
  clearInterval(speechTimer); speechTimer = null;
  try { speechSynthesis.cancel(); } catch {}
  if (audio) { audio.pause(); audio = null; }
}
function say(text, rate = 1) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US"; u.rate = rate * 0.95;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch {}
}

function tabs(on) {
  document.getElementById("t-up").className = on === "up" ? "on" : "";
  document.getElementById("t-bk").className = on === "bk" ? "on" : "";
}

function route() {
  clearInterval(timer); halt();
  const [, view, key, n] = location.hash.slice(1).split("/");
  if (view === "book" && key) return working(key);
  if (view === "read" && key) return reader(key, Number(n) || 1);
  if (view === "upload") return upload();
  return library();
}

/* ---------- Upload ---------- */
function upload(state = { lang: "en", agreed: false, warning: "" }) {
  tabs("up");
  const en = state.lang === "en";
  app.innerHTML = `<header class="top"><div><div class="brand">PageVoice</div></div></header>
  <h1>Turn a scanned book into pages you can hear</h1>
  <div class="demo glass" aria-hidden="true">
   ${en ? '<div><div class="w">example</div><div class="s">/ex.am.ple/</div></div>'
        : '<div><div class="w" lang="km">សៀវភៅ</div><div class="s">Text only</div></div>'}
  </div>
  <div class="steps"><span>Split</span><i></i><span>Read</span>${en ? "<i></i><span>Listen</span>" : ""}</div>
  <div class="lang" role="group" aria-label="Book language">
   <button type="button" data-lang="en" aria-pressed="${en}"><b>English</b><span>Text, audio, syllables</span></button>
   <button type="button" data-lang="km" aria-pressed="${!en}"><b lang="km">ខ្មែរ</b><span>Text only</span></button></div>
  <label class="check"><input type="checkbox" id="agree" ${state.agreed ? "checked" : ""}> I have the right to use this book</label>
  <input type="file" id="file" accept="application/pdf" hidden>
  <button type="button" class="btn primary" id="choose" style="width:100%">
   <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
   Choose PDF</button>
  <p class="muted">Up to 150 MB and 300 pages. Deleted after 24 hours. <a href="/removal">Request removal</a></p>
  <div class="warn" role="status">${esc(state.warning)}</div>`;
  app.querySelectorAll("[data-lang]").forEach((b) => b.addEventListener("click", () =>
    upload({ ...state, lang: b.dataset.lang, agreed: document.getElementById("agree").checked, warning: "" })));
  const agree = document.getElementById("agree");
  agree.addEventListener("change", () => { state.agreed = agree.checked; state.warning = ""; });
  const file = document.getElementById("file");
  document.getElementById("choose").addEventListener("click", () => {
    if (!agree.checked) { upload({ ...state, agreed: false, warning: "Please confirm you have the right to use this book." }); return; }
    file.click();
  });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    const body = new FormData();
    body.set("file", f); body.set("lang", state.lang); body.set("confirm_rights", "true");
    document.getElementById("choose").disabled = true;
    app.querySelector(".warn").textContent = "Uploading…";
    try {
      const d = await (await api("/books", { method: "POST", body })).json();
      saveLib([{ key: d.key, name: f.name.replace(/\.pdf$/i, ""), lang: state.lang, pages: d.pages, at: Date.now() }, ...lib()]);
      location.hash = `#/book/${d.key}`;
    } catch (err) { upload({ ...state, agreed: true, warning: err.message }); }
  });
}

/* ---------- Processing ---------- */
function working(key) {
  tabs("up");
  const tick = async () => {
    let b;
    try { b = await (await api(`/books/${key}`)).json(); }
    catch (err) { clearInterval(timer); app.innerHTML = `<p class="warn">${esc(err.message)}</p><a class="btn" href="#/">Books</a>`; return; }
    const km = b.lang === "km", total = b.pages.length;
    const hasText = (p) => ["done", "unclear", "failed"].includes(p.status);
    const read = b.pages.filter(hasText).length;
    const voice = km ? 0 : b.pages.filter((p) => p.audio || p.status === "unclear" || p.status === "failed").length;
    const first = km ? read : voice;
    const finished = km ? read === total : voice === total;
    const pct = Math.round(100 * (km ? read : (read + voice) / 2) / total);
    const stage = (name, n, last) => {
      const f = n / total, done = f >= 1;
      return `<div class="stage"><div class="dot ${done ? "done" : f > 0 ? "on" : ""}">${done ? "✓" : ""}</div>
       <div class="t"><div class="n"><span>${name}</span><span class="muted">${n} of ${total} · ${Math.floor(f * 100)}%</span></div>
       <div class="b"><i style="width:${f * 100}%"></i></div></div></div>`;
    };
    const title = finished ? "All pages are ready" : read < total ? "Reading your pages" : "Making the voice";
    const tiles = b.pages.map((p) => `<i class="${p.audio ? "voice" : p.status === "failed" ? "bad" : hasText(p) ? "text" : "split"}"></i>`).join("");
    app.innerHTML = `<header class="top"><div class="brand">PageVoice</div></header>
     <div class="panel glass"><div class="pct">${pct}%</div>
      <div class="bigbar" role="progressbar" aria-label="Whole book" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      <h2 style="margin-top:14px">${title}</h2><div class="muted" role="status">${finished ? "Finished" : read + " of " + total + " pages read"}</div></div>
     <div class="panel glass">${stage("Split pages", total)}${stage("Read text", read)}${km ? "" : stage("Make voice", voice)}</div>
     <div class="panel glass"><div class="tiles" role="img" aria-label="${read} of ${total} pages have text">${tiles}</div>
      <div class="legend"><span style="--c:#8f7bff">Split</span><span style="--c:#2fb8c6">Text</span>${km ? "" : '<span style="--c:#c4e8ff">Voice ready</span>'}<span style="--c:#ffb648">Failed</span></div></div>
     <a class="btn primary" style="width:100%;${read < 1 ? "opacity:.45;pointer-events:none" : ""}" href="#/read/${key}/1">${read < 1 ? "Waiting for page 1" : "Open page 1"}</a>`;
    if (finished) clearInterval(timer);
  };
  tick(); timer = setInterval(tick, 2000);
}

/* ---------- Library ---------- */
function library(filter = "all") {
  tabs("bk");
  const all = lib();
  const books = all.filter((b) => filter === "all" || b.lang === filter);
  const chip = (id, label) => `<button class="btn ${filter === id ? "on" : ""}" data-f="${id}" aria-pressed="${filter === id}">${label}</button>`;
  app.innerHTML = `<header class="top"><div class="brand">PageVoice</div></header>
   <div class="row" style="justify-content:space-between;margin-top:16px"><div><h2>My library</h2>
    <div class="muted">Books on this device. Each one is deleted after 24 hours.</div></div></div>
   <div class="chips" role="group" aria-label="Show books">${chip("all", "All")}${chip("en", "English")}${chip("km", "ខ្មែរ")}</div>
   ${books.length ? `<div class="shelf">${books.map((b, i) => `<div class="book">
     <button class="cover" data-open="${b.key}" style="background:${COVERS[i % COVERS.length]}" aria-label="${esc(b.name)}, ${b.lang === "en" ? "listen" : "read only"}, ${b.pages} pages">
      <b>${esc(b.name)}</b><span class="badge">${b.lang === "en" ? "🎧 Listen" : "Read only"}</span></button>
     <div class="muted">${b.pages} pages</div>
     <button class="btn" style="min-height:44px" data-del="${b.key}">Delete</button></div>`).join("")}</div>`
    : `<div class="empty glass panel"><p>No books here yet.</p><a class="btn primary" href="#/upload">+ Add book</a></div>`}
   <p><a class="btn" href="#/upload">+ Add book</a></p>`;
  app.querySelectorAll("[data-f]").forEach((b) => b.addEventListener("click", () => library(b.dataset.f)));
  app.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => (location.hash = `#/read/${b.dataset.open}/1`)));
  app.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Delete this book?")) return;
    try { await api(`/books/${b.dataset.del}`, { method: "DELETE" }); } catch {}
    saveLib(lib().filter((x) => x.key !== b.dataset.del)); library(filter);
  }));
}

/* ---------- Reader ---------- */
const R = { syl: true, size: 20, rate: 1, scan: false };
async function reader(key, n) {
  tabs("bk");
  let book;
  try { book = await (await api(`/books/${key}`)).json(); }
  catch (err) { app.innerHTML = `<p class="warn">${esc(err.message)}</p><a class="btn" href="#/">Books</a>`; return; }
  const total = book.pages.length, km = book.lang === "km";
  const step = innerWidth >= 800 ? 2 : 1;
  n = Math.min(Math.max(n, 1), total);
  const start = step === 2 ? n - ((n - 1) % 2) : n;       // left page of the spread
  const load = async (i) => { if (i > total) return null;
    try { return await (await api(`/books/${key}/pages/${i}`)).json(); } catch { return { number: i, missing: true, tokens: [] }; } };
  const pages = [await load(start), step === 2 ? await load(start + 1) : null];
  const cur = pages[0];
  let picked = { p: start, i: -1 };
  const tok = (p) => pages.find((x) => x && x.number === p)?.tokens || [];
  const readyCount = book.pages.filter((p) => p.status !== "waiting").length;
  const flip = (dir) => {
    const t = Math.max(1, Math.min(total, n + dir * step));
    if (t === n) return;
    const leaf = document.createElement("div");           // page-turn animation
    leaf.className = "leaf " + (dir > 0 ? "next" : "prev"); leaf.setAttribute("aria-hidden", "true");
    app.querySelector(".table").appendChild(leaf);
    setTimeout(() => (location.hash = `#/read/${key}/${t}`), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450);
  };

  const sheet = (pg, side, num) => {
    if (num > total) return `<div class="sheet ${side}"><div class="text"></div><div class="pno">End of book</div></div>`;
    const bad = pg && pg.status === "unclear";
    let inner;
    if (!pg || pg.missing) inner = '<p class="muted" style="color:#555">This page is still being read…</p>';
    else if (R.scan) inner = `<img alt="Scan of page ${num}" src="/books/${key}/pages/${num}/image">`;
    else {
      const fix = bad ? `<div class="fix"><label for="fix${num}">This page is not clear. Check the text.</label>
        <textarea id="fix${num}" lang="${book.lang}">${esc(pg.text)}</textarea>
        <button class="btn primary" data-confirm="${num}">Text is correct</button></div>` : "";
      const words = pg.tokens.map((t, i) => `<button class="w ${picked.p === num && picked.i === i ? "on" : ""} ${bad ? "bad" : ""}" data-p="${num}" data-i="${i}"
        style="font-size:${R.size}px" ${bad ? "disabled" : ""}><span>${esc(t.t)}</span>${R.syl && t.syl && !km ? `<span class="s">${esc(t.syl)}</span>` : ""}</button>`).join("");
      inner = (pg.status === "failed" ? `<p class="warn" style="color:#a33">Could not read this page. ${esc(pg.error)}</p>` : "") + fix + `<div class="text" lang="${book.lang}">${bad ? "" : words}</div>`;
    }
    return `<div class="sheet ${side}">${inner}<div class="pno">${num}</div>
      ${side === "left" ? `<button class="corner l" aria-label="Turn back" ${n <= 1 ? "disabled" : ""} data-flip="-1">‹</button>` : ""}
      ${side === "right" || step === 1 ? `<button class="corner r" aria-label="Turn to the next page" ${start + step > total ? "disabled" : ""} data-flip="1">›</button>` : ""}</div>`;
  };
  const left = sheet(pages[0], "left", start);
  const right = step === 2 ? sheet(pages[1], "right", start + 1) : "";
  const thumbs = book.pages.map((p) => {
    const on = p.number === n || (step === 2 && p.number === start + 1), bad = p.status === "unclear";
    return `<button class="th ${p.number === start ? "cur" : ""}" data-go="${p.number}" aria-label="Page ${p.number}${bad ? ", needs check" : ""}" ${on ? 'aria-current="true"' : ""}>
      <u style="width:90%"></u><u style="width:70%"></u><u style="width:85%"></u><u style="width:60%"></u><span>${p.number}</span>${bad ? "<em>!</em>" : ""}</button>`;
  }).join("");
  const rateLabel = R.rate + "×";
  app.innerHTML = `<header class="top"><div><div class="brand">PageVoice</div>
    <div class="sub">${readyCount} of ${total} pages ready</div></div></header>
   <div class="tools">${km ? '<span class="grow"></span>' : `<button class="btn grow ${R.syl ? "on" : ""}" id="syl" aria-pressed="${R.syl}">Syllables</button>`}
    <button class="btn ${R.scan ? "on" : ""}" id="scan" aria-pressed="${R.scan}">Scan</button>
    <button class="btn" id="sm" aria-label="Zoom out">A−</button><button class="btn" id="lg" aria-label="Zoom in">A+</button></div>
   <div class="table">${left}${right}</div>
   <nav class="thumbs" aria-label="Pages">${thumbs}</nav>
   <div class="player glass"><div class="bar" role="progressbar" aria-label="Place in page" aria-valuemin="0" aria-valuemax="100"><i id="pos" style="width:0"></i></div>
    <div class="r"><button class="wd" id="word"><b id="wb">Tap a word</b><span id="ws"></span></button>
     ${km ? "" : `<button class="btn" id="pw" aria-label="Previous word">‹</button>
     <button class="btn primary" id="play" style="min-width:64px" ${cur && cur.status === "done" ? "" : "disabled"}>Play</button>
     <button class="btn" id="nw" aria-label="Next word">›</button>
     <button class="btn" id="rate" aria-label="Reading speed">${rateLabel}</button>`}</div></div>`;

  const $ = (id) => document.getElementById(id);
  const pickWord = (p, i, speak = true) => {
    const t = tok(p); if (!t.length) return;
    i = Math.max(0, Math.min(t.length - 1, i));
    app.querySelector(".w.on")?.classList.remove("on");
    picked = { p, i };
    app.querySelector(`.w[data-p="${p}"][data-i="${i}"]`)?.classList.add("on");
    $("wb").textContent = bare(t[i].t) || t[i].t; $("ws").textContent = t[i].syl || "";
    $("pos").style.width = Math.round(((i + 1) / t.length) * 100) + "%";
    if (speak && !km) say(bare(t[i].t), R.rate);
  };
  app.querySelectorAll(".w").forEach((b) => b.addEventListener("click", () => { halt(); setPlay(false); pickWord(+b.dataset.p, +b.dataset.i); }));
  app.querySelectorAll("[data-flip]").forEach((b) => b.addEventListener("click", () => flip(+b.dataset.flip)));
  app.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => (location.hash = `#/read/${key}/${b.dataset.go}`)));
  app.querySelectorAll("[data-confirm]").forEach((b) => b.addEventListener("click", async () => {
    const num = +b.dataset.confirm, text = $("fix" + num).value;
    if (!text.trim()) return;
    try {
      await api(`/books/${key}/pages/${num}/text`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      reader(key, n);
    } catch (err) { alert(err.message); }
  }));
  $("syl")?.addEventListener("click", () => { R.syl = !R.syl; reader(key, n); });
  $("scan").addEventListener("click", () => { R.scan = !R.scan; reader(key, n); });
  $("sm").addEventListener("click", () => { R.size = Math.max(13, R.size - 2); reader(key, n); });
  $("lg").addEventListener("click", () => { R.size = Math.min(34, R.size + 2); reader(key, n); });
  $("word").addEventListener("click", () => { const t = tok(picked.p)[picked.i]; if (t && !km) say(bare(t.t), R.rate); });
  if (km) return;
  $("pw").addEventListener("click", () => { halt(); setPlay(false); pickWord(picked.p, picked.i < 0 ? 0 : picked.i - 1); });
  $("nw").addEventListener("click", () => { halt(); setPlay(false); pickWord(picked.p, picked.i + 1); });
  $("rate").addEventListener("click", () => { R.rate = R.rate === 1 ? 0.6 : R.rate === 0.6 ? 0.8 : 1; $("rate").textContent = R.rate + "×"; if (audio) audio.playbackRate = R.rate; });

  function setPlay(on) { const b = $("play"); if (b) b.textContent = on ? "Stop" : "Play"; }
  $("play").addEventListener("click", () => {
    if (audio || speechTimer) { halt(); setPlay(false); return; }
    const t = tok(start); if (!t.length) return;
    setPlay(true); pickWord(start, 0, false);
    if (cur.audio && cur.timings) {                       // real page audio, highlighted by word timings
      audio = new Audio(`/books/${key}/pages/${start}/audio`);
      audio.playbackRate = R.rate;
      audio.addEventListener("timeupdate", () => {
        const x = cur.timings.findIndex((w) => audio && audio.currentTime >= w.start && audio.currentTime < w.end);
        if (x >= 0 && x !== picked.i) pickWord(start, x, false);
      });
      audio.addEventListener("ended", () => { halt(); setPlay(false); });
      audio.play().catch(() => { halt(); setPlay(false); });
    } else {                                              // no audio file yet: device voice, approximate timing
      say(t.map((x) => x.t).join(" "), R.rate);
      let i = 0;
      speechTimer = setInterval(() => {
        i += 1;
        if (i >= t.length) { halt(); setPlay(false); } else pickWord(start, i, false);
      }, 420 / R.rate);
    }
  });
}

addEventListener("hashchange", route);
let lastStep = innerWidth >= 800;
addEventListener("resize", () => { const s = innerWidth >= 800; if (s !== lastStep) { lastStep = s; if (location.hash.startsWith("#/read")) route(); } });
route();
