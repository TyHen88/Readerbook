// Template engine copied from the prototype (prototype/PhoneReader.html), with two
// fixes for real forms: a textarea shows its value, and typing is never overwritten.
const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g, ONE = /^\{\{\s*([^}]+?)\s*\}\}$/;
function val(expr, sc) { let not = false; if (expr[0] === "!") { not = true; expr = expr.slice(1); } let v = sc; for (const k of expr.split(".")) v = v == null ? undefined : v[k]; return not ? !v : v; }
const fill = (s, sc) => s.replace(HOLE, (_, e) => { const v = val(e, sc); return v == null || v === false ? "" : v; });
function build(node, sc, out) {
  if (node.nodeType === 3) { out.push({ text: fill(node.nodeValue, sc) }); return; }
  if (node.nodeType !== 1) return;
  const tag = node.localName;
  if (tag === "sc-if") { if (val(node.getAttribute("value").match(ONE)[1], sc)) node.childNodes.forEach((c) => build(c, sc, out)); return; }
  if (tag === "sc-for") { (val(node.getAttribute("list").match(ONE)[1], sc) || []).forEach((item) => { const s = Object.create(sc); s[node.getAttribute("as")] = item; node.childNodes.forEach((c) => build(c, s, out)); }); return; }
  const v = { tag, ns: node.namespaceURI, attrs: {}, on: {}, kids: [] };
  for (const a of node.attributes) {
    if (a.name.startsWith("hint-")) continue;
    const m = a.value.match(ONE);
    if (a.name.startsWith("on")) { if (m) v.on[a.name] = val(m[1], sc); continue; }
    if (m) { const x = val(m[1], sc); if (["disabled", "checked"].includes(a.name)) { if (x) v.attrs[a.name] = ""; } else if (x != null) v.attrs[a.name] = String(x); }
    else v.attrs[a.name] = fill(a.value, sc);
  }
  node.childNodes.forEach((c) => build(c, sc, v.kids));
  out.push(v);
}
function patch(parent, list) {
  list.forEach((v, i) => {
    let el = parent.childNodes[i];
    const same = el && (v.text !== undefined ? el.nodeType === 3 : el.nodeType === 1 && el.localName === v.tag);
    if (!same) { const n = v.text !== undefined ? document.createTextNode("") : document.createElementNS(v.ns, v.tag); el ? parent.replaceChild(n, el) : parent.appendChild(n); el = n; }
    if (v.text !== undefined) { if (el.nodeValue !== v.text) el.nodeValue = v.text; return; }
    for (const a of [...el.attributes]) if (!(a.name in v.attrs)) el.removeAttribute(a.name);
    for (const [k, x] of Object.entries(v.attrs)) if (el.getAttribute(k) !== x) el.setAttribute(k, x);
    if (v.tag === "input") el.checked = "checked" in v.attrs;
    el.onclick = v.on.onclick || null; el.onchange = v.on.onchange || null; el.oninput = v.on.oninput || null;
    if (v.tag === "textarea") {
      const want = v.attrs.value ?? "";
      if (document.activeElement !== el && el.value !== want && el.dataset.src !== want) { el.value = want; }
      el.dataset.src = want;
    } else patch(el, v.kids);
  });
  while (parent.childNodes.length > list.length) parent.lastChild.remove();
}
export function render(root, tpl, vals) {
  const out = [];
  tpl.content.childNodes.forEach((c) => build(c, vals, out));
  patch(root, out);
}
export function makeTemplate(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t;
}
