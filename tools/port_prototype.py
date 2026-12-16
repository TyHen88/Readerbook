#!/usr/bin/env python3
"""Generate web/tpl/* and web/engine.mjs from the prototype files.

The prototype markup and inline styles are copied verbatim; only the changes
listed here are applied (real data in place of sample text, a back button,
phone/tablet height, Khmer text-only page, per-page fix boxes).
Run:  python3 tools/port_prototype.py
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROTO, OUT = ROOT / "prototype", ROOT / "web"


def template(name):
    s = (PROTO / name).read_text()
    i = s.index('<template id="tpl">') + len('<template id="tpl">')
    return s[i:s.index("</template>")]


def must(text, old, new, count=None):
    if old not in text:
        raise SystemExit(f"prototype changed, pattern missing: {old[:70]!r}")
    return text.replace(old, new) if count is None else text.replace(old, new, count)


GLASS_BTN = ("min-height: 48px; min-width: 48px; border: 1px solid rgba(255,255,255,0.28); border-radius: 999px; "
             "padding: 0 {pad}px; cursor: pointer; font: 600 15px 'Plus Jakarta Sans', system-ui, sans-serif; "
             "background: rgba(255,255,255,0.14); color: #ffffff; {extra}")


def height(t):
    return t.replace("height: 844px", "height: var(--H)")


# ---------------- main (upload, working, books) ----------------
main = template("Main.html")
main = re.sub(r'<div style="font-size: 12px; padding: 6px 12px; border-radius: 999px;[^"]*">Prototype</div>', "", main)
a, b = main.index('<sc-if value="{{ isRead }}"'), main.index('<nav aria-label="Steps"')
main = main[:a] + main[b:]
main = must(main, "sample-book.pdf · 50 pages", "{{ bookMeta }}")
main = height(main)
(OUT / "tpl" / "main.html").write_text(main)


# ---------------- reader (phone + tablet) ----------------
def reader(name, tablet):
    t = template(name)
    t = height(t)
    if tablet:
        t = must(t, "sample-book · English · {{ readyLabel }}", "{{ bookName }} · {{ langName }} · {{ readyLabel }}")
        books = ('<button type="button" onClick="{{ toBooks }}" style="' +
                 GLASS_BTN.format(pad=16, extra="") + '">‹ Books</button>\n  ')
        t = must(t, '<button type="button" onClick="{{ toggleSyl }}"', books + '<sc-if value="{{ !km }}" hint-placeholder-val="{{ true }}"><button type="button" onClick="{{ toggleSyl }}"', 1)
        t = must(t, "Syllables</button>", "Syllables</button></sc-if>", 1)
    else:
        # back button next to the title; Syllables hidden for Khmer
        books = ('<button type="button" onClick="{{ toBooks }}" style="flex: none; ' +
                 GLASS_BTN.format(pad=14, extra="") + '">‹ Books</button>')
        t = must(t, '{{ readyLabel }}</div></div>', '{{ readyLabel }}</div></div>\n  ' + books, 1)
        t = must(t, '<button type="button" onClick="{{ toggleSyl }}"', '<sc-if value="{{ !km }}" hint-placeholder-val="{{ true }}"><button type="button" onClick="{{ toggleSyl }}"', 1)
        t = must(t, "Syllables</button>", "Syllables</button></sc-if>", 1)
        # the empty slot Syllables used to fill keeps A−/A+ on the right
        t = must(t, '<div style="flex: none; display: flex; justify-content: flex-end; gap: 8px">',
                 '<div style="flex: none; display: flex; justify-content: flex-end; gap: 8px"><span style="margin-right: auto"></span>', 1)
    # one fix box per page (prototype had one shared id / draft)
    cut = t.index('{{ right.words }}') if tablet else len(t)
    left, right = t[:cut], t[cut:]
    for side, part in (("left", left), ("right", right)):
        part = must(part, 'for="fix"', 'for="{{ %s.fixId }}"' % side) if 'for="fix"' in part else part
        part = part.replace('id="fix"', 'id="{{ %s.fixId }}"' % side)
        part = part.replace("{{ draft }}", "{{ %s.draft }}" % side).replace("{{ edit }}", "{{ %s.edit }}" % side)
        part = part.replace("{{ confirm }}", "{{ %s.confirm }}" % side)
        if side == "left":
            left = part
        else:
            right = part
    t = left + right

    # Khmer: text only (paragraph as in the prototype's phone reader), message while a page is not ready
    def km_block(side):
        return (f'<sc-if value="{{{{ {side}.note }}}}" hint-placeholder-val="{{{{ false }}}}"><div role="status" style="margin-bottom: 8px; font: 13px \'Plus Jakarta Sans\', system-ui, sans-serif; color: #4a5275">{{{{ {side}.note }}}}</div></sc-if>'
                f'<sc-if value="{{{{ {side}.kmText }}}}" hint-placeholder-val="{{{{ false }}}}"><p lang="km" style="margin: 0; font: {{{{ kmSize }}}} / 2.1 \'Noto Sans Khmer\', sans-serif">{{{{ {side}.kmText }}}}</p>'
                '<p style="margin: 16px 0 0; font-size: 13px; color: #4a5275">Text only. Khmer has no audio.</p></sc-if>')
    for side in (("left", "right") if tablet else ("left",)):
        marker = f'<sc-for list="{{{{ {side}.words }}}}"'
        t = must(t, marker, km_block(side) + marker, 1)
    # footer player is for English only
    t = must(t, "<footer ", '<sc-if value="{{ !km }}" hint-placeholder-val="{{ true }}"><footer ', 1)
    t = must(t, "</footer>", "</footer></sc-if>", 1)
    return t


(OUT / "tpl" / "reader-phone.html").write_text(reader("PhoneReader.html", False))
(OUT / "tpl" / "reader-tablet.html").write_text(reader("Tablet.html", True))

# ---------------- tablet processing ----------------
pipe = template("Pipeline.html")
pipe = must(pipe, "PageVoice · sample-book.pdf · 50 pages", "PageVoice · {{ bookMeta }}")
pipe = re.sub(r'<div[^>]*>Demo: sample timings, played 6 times faster</div>', "", pipe)
pipe = height(pipe)
open_btn = ('<button type="button" onClick="{{ goCheck }}" disabled="{{ notReady }}" style="margin-top: auto; flex: none; min-height: 48px; border: 0; '
            'border-radius: 999px; font: 600 16px \'Plus Jakarta Sans\', system-ui, sans-serif; cursor: pointer; background: #c4e8ff; '
            'color: #0a1440; opacity: {{ btnOpacity }}">{{ openLabel }}</button>')
k = pipe.rindex("</div></div>")
pipe = pipe[:k] + open_btn + pipe[k:]
(OUT / "tpl" / "pipeline-tablet.html").write_text(pipe)

print("generated:", *sorted(p.name for p in (OUT / "tpl").iterdir()))

# ---------------- stylesheet: the prototype's own CSS (keyframes, sheets, leaf) ----------------
def first_style(name):
    return re.search(r"<style>(.*?)</style>", (PROTO / name).read_text(), re.S).group(1).strip()


css = "/* generated by tools/port_prototype.py from prototype/Main.html and PhoneReader.html */\n"
css += first_style("Main.html") + "\n" + first_style("PhoneReader.html") + "\n"
css += "body{margin:0;background:#05081c;display:flex;justify-content:center;min-height:100vh}\n"
css += "#root{width:390px;flex:none}\n"
(OUT / "style.css").write_text(css)
print("wrote style.css")
