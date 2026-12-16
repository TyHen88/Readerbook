const app = document.getElementById("app");
const LIB = "readerbook.library";
const lib = () => JSON.parse(localStorage.getItem(LIB) || "[]");
const saveLib = (l) => localStorage.setItem(LIB, JSON.stringify(l));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = "Something went wrong.";
    try { msg = (await r.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return r;
}

let timer;
function route() {
  clearInterval(timer);
  const [, view, key, n] = location.hash.slice(1).split("/");
  if (view === "book" && key) return progress(key);
  if (view === "read" && key) return reader(key, Number(n) || 1);
  if (view === "upload") return upload();
  return library();
}

function library() {
  const books = lib();
  app.innerHTML = `<h1>Books</h1><p><a class="btn" href="#/upload">+ Upload a book</a></p>
   <div class="books">${books.map((b) => `<div class="card book"><a class="book" href="#/read/${b.key}/1">
   <strong>${esc(b.name)}</strong><br><span class="tag">${b.lang === "en" ? "Read &amp; listen" : "Read only"}</span>
   <p class="muted">${b.pages} pages</p></a><button class="ghost" data-del="${b.key}">Delete</button></div>`).join("") || '<p class="muted">No books yet on this device.</p>'}</div>`;
}

document.addEventListener("click", async (e) => {
  const key = e.target.dataset?.del;
  if (!key || !confirm("Delete this book?")) return;
  try { await api(`/books/${key}`, { method: "DELETE" }); } catch {}
  saveLib(lib().filter((b) => b.key !== key)); library();
});

function upload() {
  app.innerHTML = `<nav><a href="#/">&larr; Books</a></nav><h1>Upload a book</h1>
  <form class="card" id="f">
   <label class="drop"><div style="font-size:40px">⬆</div><div id="fname">Tap to choose a PDF</div>
    <input type="file" name="file" accept="application/pdf" hidden required></label>
   <label>Language <select name="lang"><option value="en">English (text + audio)</option>
    <option value="km">Khmer (text only)</option></select></label>
   <label><input type="checkbox" name="confirm_rights" value="true" required>
    I confirm I may use this book.</label>
   <p class="muted">Up to 150 MB and 300 pages. Files are deleted after 24 hours. Only upload books you have the right to use. <a href="/removal">Request removal</a></p>
   <button>Upload</button> <span id="msg" class="err"></span></form>`;
  const f = document.getElementById("f");
  f.file.addEventListener("change", () => (document.getElementById("fname").textContent = f.file.files[0]?.name || "Tap to choose a PDF"));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = f.querySelector("button"); btn.disabled = true;
    const msg = document.getElementById("msg"); msg.textContent = "";
    try {
      const body = new FormData(f);
      if (!f.confirm_rights.checked) body.set("confirm_rights", "false");
      const d = await (await api("/books", { method: "POST", body })).json();
      const name = f.file.files[0].name.replace(/\.pdf$/i, "");
      saveLib([{ key: d.key, name, lang: f.lang.value, pages: d.pages }, ...lib()]);
      location.hash = `#/book/${d.key}`;
    } catch (err) { msg.textContent = err.message; btn.disabled = false; }
  });
}

function progress(key) {
  const tick = async () => {
    try {
      const b = await (await api(`/books/${key}`)).json();
      const done = b.pages.filter((p) => p.status !== "waiting").length;
      const pct = Math.round((100 * done) / b.pages.length);
      app.innerHTML = `<nav><a href="#/">&larr; Books</a></nav><h1>Processing</h1><div class="card">
       <div class="bar" role="progressbar" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
       <p>${done} of ${b.pages.length} pages (${pct}%)</p>
       ${done === b.pages.length ? `<a class="btn" href="#/read/${key}/1">Open book</a>` : '<a class="btn ghost" href="#/read/' + key + '/1">Read ready pages</a>'}</div>`;
      if (done === b.pages.length) clearInterval(timer);
    } catch (err) { app.innerHTML = `<p class="err">${esc(err.message)}</p>`; clearInterval(timer); }
  };
  tick(); timer = setInterval(tick, 2000);
}

async function reader(key, n) {
  let book;
  try { book = await (await api(`/books/${key}`)).json(); }
  catch (err) { app.innerHTML = `<p class="err">${esc(err.message)}</p><a href="#/">Back</a>`; return; }
  const total = book.pages.length;
  n = Math.min(Math.max(n, 1), total);
  let page = null;
  try { page = await (await api(`/books/${key}/pages/${n}`)).json(); } catch {}
  const go = (i) => `#/read/${key}/${i}`;
  const text = page?.text ?? "";
  let i = -1;
  const words = text.split(/(\s+)/).map((w) => (/\S/.test(w) ? `<span data-i="${++i}">${esc(w)}</span>` : esc(w))).join("");
  app.innerHTML = `<nav><a href="#/">&larr; Books</a></nav>
   <div class="reader"><div class="pageimg card"><a href="/books/${key}/pages/${n}/pdf" target="_blank" aria-label="Open page ${n} as PDF"><img alt="Scanned page ${n}" src="/books/${key}/pages/${n}/image"></a></div>
   <div class="card">${!page ? '<p class="muted">This page is still being read…</p>' : `
    ${page.status === "unclear" ? '<p class="err">This page is unclear. Please check the text.</p>' : ""}
    ${page.status === "failed" ? `<p class="err">Could not read this page. ${esc(page.error)}</p>` : ""}
    ${page.audio ? `<audio id="au" controls preload="none" src="/books/${key}/pages/${n}/audio" style="width:100%"></audio>` :
      book.lang === "en" && page.status === "unclear" ? '<p class="muted">Audio is made after you check the text.</p>' : ""}
    <div class="words" lang="${book.lang}" id="words">${words}</div>
    <details><summary>Fix the text</summary><textarea id="t">${esc(text)}</textarea>
     <button id="save">Save</button> <span id="s" class="muted"></span></details>`}
   <p class="pager"><button class="ghost" ${n < 2 ? "disabled" : ""} onclick="location.hash='${go(n - 1)}'">‹ Prev</button>
      Page ${n} / ${total}
      <button class="ghost" ${n >= total ? "disabled" : ""} onclick="location.hash='${go(n + 1)}'">Next ›</button></p></div></div>
   <div class="strip">${book.pages.map((p) => `<button class="${p.number === n ? "cur" : p.status === "unclear" ? "unclear" : "ghost"}"
     onclick="location.hash='${go(p.number)}'">${p.number}</button>`).join("")}</div>`;
  let x0 = null;
  const pane = app.querySelector(".reader");
  pane.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
  pane.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 80) { const t = n + (dx < 0 ? 1 : -1); if (t >= 1 && t <= total) location.hash = go(t); }
  }, { passive: true });
  window.scrollTo(0, 0);
  const w = document.getElementById("words");
  if (w && book.lang === "en") w.addEventListener("click", (e) => {
    if (e.target.tagName !== "SPAN") return;
    const u = new SpeechSynthesisUtterance(e.target.textContent.replace(/[^\w'-]/g, ""));
    u.lang = "en-US"; speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
  const au = document.getElementById("au");
  if (au && page.timings) {
    let cur = -1;
    au.addEventListener("timeupdate", () => {
      const t = au.currentTime;
      const idx = page.timings.findIndex((x) => t >= x.start && t < x.end);
      if (idx === cur) return;
      w.querySelector(".now")?.classList.remove("now");
      if (idx >= 0) w.querySelector(`[data-i="${idx}"]`)?.classList.add("now");
      cur = idx;
    });
    au.addEventListener("ended", () => w.querySelector(".now")?.classList.remove("now"));
  }
  document.getElementById("save")?.addEventListener("click", async () => {
    try {
      await api(`/books/${key}/pages/${n}/text`, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: document.getElementById("t").value }) });
      reader(key, n);
    } catch (err) { document.getElementById("s").textContent = err.message; }
  });
}

addEventListener("hashchange", route);
route();
