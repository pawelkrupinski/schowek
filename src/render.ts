import type { LiveItem } from "./store";

/** Escape a value for safe interpolation into HTML text or a double-quoted
 *  attribute. Item names come from uploaded filenames and snippets from the
 *  clipboard — both are user-controlled, so everything dynamic goes through
 *  this. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The live-item list, rendered both into the initial page and by the `/items`
 * long-poll endpoint so every open page stays in sync after a drop. One source
 * of markup for both. Text items show only a Kopiuj button — the snippet rides
 * on `data-text` and is never displayed; files carry a download link.
 */
export function renderItems(items: LiveItem[]): string {
  if (items.length === 0) {
    return `<p class="empty">Nic tu jeszcze nie ma — wrzuć pierwszy plik albo tekst.</p>`;
  }
  const lis = items
    .map((it) =>
      it.text !== undefined
        ? `<li class="item">
            <div class="row">
              <span class="name">Tekst</span>
              <span class="cd" data-left="${it.secondsRemaining}">${it.secondsRemaining} s</span>
              <button type="button" class="copy" data-text="${esc(it.text)}">📋 Kopiuj</button>
            </div>
          </li>`
        : `<li class="item">
            <div class="row">
              <span class="name">${esc(it.name)}</span>
              <span class="cd" data-left="${it.secondsRemaining}">${it.secondsRemaining} s</span>
              <a class="dl" href="/file/${esc(it.token)}">⬇ Pobierz</a>
            </div>
          </li>`,
    )
    .join("\n");
  return `<ul class="items">\n${lis}\n</ul>`;
}

/** The full page. `error` shows a banner; `version` seeds the long-poll. */
export function renderPage(items: LiveItem[], error: string | null, version: number): string {
  const errorBlock = error ? `<div class="error">${esc(error)}</div>` : "";
  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Schowek</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #1c2230; background: #f4f5f8; padding: 48px 20px 80px;
    }
    main { max-width: 520px; margin: 0 auto; background: #fff; border-radius: 14px;
           padding: 36px 32px; box-shadow: 0 1px 3px rgba(11,15,58,.08); }
    .brand { font-size: 15px; font-weight: 700; color: #0B0F3A; letter-spacing: .2px; }
    h1 { font-size: 24px; font-weight: 700; color: #0B0F3A; margin: 6px 0 4px; }
    .lede { color: #6b7280; font-size: 14px; margin-bottom: 26px; }
    label.drop {
      display: block; border: 2px dashed #c7ccda; border-radius: 12px;
      padding: 22px 18px; text-align: center; cursor: pointer; color: #4b5366;
      background: #fafbfd; transition: border-color .15s, background .15s;
    }
    label.drop:hover { border-color: #c1121f; background: #fff6f6; }
    label.drop input { display: none; }
    .filename { margin-top: 12px; font-size: 14px; color: #0B0F3A; font-weight: 600; min-height: 1.2em; }
    button.primary {
      width: 100%; margin-top: 14px; padding: 13px 18px; border: 0; border-radius: 10px;
      background: #c1121f; color: #fff; font-size: 16px; font-weight: 600; cursor: pointer;
    }
    button.primary:hover { background: #a50f1a; }
    .tabs { display: flex; gap: 6px; margin-bottom: 16px; }
    .tabs button { flex: 1; padding: 9px; border: 1px solid #e7e9f0; background: #fafbfd;
                   border-radius: 9px; font: inherit; font-size: 14px; font-weight: 600;
                   color: #6b7280; cursor: pointer; }
    .tabs button.on { background: #0B0F3A; color: #fff; border-color: #0B0F3A; }
    .pane { display: none; }
    .pane.on { display: block; }
    .error { background: #fff6f6; color: #a50f1a; border: 1px solid #f3c6ca;
             border-radius: 10px; padding: 12px 14px; font-size: 14px; margin-bottom: 18px; }
    h2 { font-size: 15px; font-weight: 600; color: #0B0F3A; margin: 30px 0 12px;
         padding-top: 24px; border-top: 1px solid #e7e9f0; }
    ul.items { list-style: none; }
    li.item { padding: 11px 14px; border: 1px solid #e7e9f0; border-radius: 10px; margin-bottom: 8px; }
    li.item .row { display: flex; align-items: center; gap: 12px; }
    li.item .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis;
                    white-space: nowrap; color: #0B0F3A; font-weight: 600; font-size: 15px; }
    li.item .cd { font-size: 13px; color: #c1121f; font-variant-numeric: tabular-nums; white-space: nowrap; }
    li.item a.dl, li.item button.copy {
      color: #0B0F3A; background: none; border: 0; font: inherit; text-decoration: none;
      font-weight: 600; font-size: 14px; white-space: nowrap; cursor: pointer; padding: 0;
    }
    li.item a.dl:hover, li.item button.copy:hover { text-decoration: underline; }
    li.item.expired { opacity: .45; }
    li.item.expired a.dl, li.item.expired button.copy { pointer-events: none; }
    .empty { color: #9aa1b1; font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <div class="brand">🔒 Schowek</div>
    <h1>Schowek</h1>
    <p class="lede">Wrzuć plik albo tekst — każdy, kto otworzy tę stronę, może go pobrać lub skopiować przez 3 minuty. Trzymane tylko w pamięci serwera, bez zapisu na dysk.</p>

    ${errorBlock}

    <div class="tabs">
      <button type="button" class="on" data-pane="file">Plik</button>
      <button type="button" data-pane="text">Tekst</button>
    </div>

    <form method="POST" action="/upload" enctype="multipart/form-data" class="pane on" data-pane="file">
      <label class="drop">
        <span>Kliknij, aby wybrać plik</span>
        <input type="file" name="file" required onchange="document.getElementById('fn').textContent = (this.files[0] ? this.files[0].name : '')">
        <div class="filename" id="fn"></div>
      </label>
      <button type="submit" class="primary">Wyślij plik</button>
    </form>

    <form method="POST" action="/share" class="pane" data-pane="text" id="textForm">
      <input type="hidden" name="text" id="textInput">
      <button type="button" class="primary" id="shareClipBtn">📋 Wklej i udostępnij</button>
      <p class="empty" id="pasteHint"></p>
    </form>

    <h2>Dostępne</h2>
    <div id="items-region" data-version="${version}">${renderItems(items)}</div>

    <script>
      // ── Tab switch: file vs text ──────────────────────────────────────────
      document.querySelectorAll('.tabs button').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var pane = btn.getAttribute('data-pane');
          document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('on', b === btn); });
          document.querySelectorAll('.pane').forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-pane') === pane); });
        });
      });

      // ── Wklej i udostępnij: read the clipboard and share it in one tap ────
      // No textarea to fill in — the button grabs the clipboard text and posts
      // it straight to /share. Clipboard read is browser-gated; on a denial we
      // just say so (there's nothing to type into by hand).
      var shareBtn = document.getElementById('shareClipBtn');
      if (shareBtn) {
        shareBtn.addEventListener('click', function () {
          var hint = document.getElementById('pasteHint');
          if (!navigator.clipboard || !navigator.clipboard.readText) {
            hint.textContent = 'Przeglądarka nie pozwala odczytać schowka.';
            return;
          }
          navigator.clipboard.readText().then(function (text) {
            if (!text || !text.trim()) { hint.textContent = 'Schowek jest pusty.'; return; }
            document.getElementById('textInput').value = text;
            document.getElementById('textForm').submit();
          }).catch(function () {
            hint.textContent = 'Brak dostępu do schowka — sprawdź uprawnienia.';
          });
        });
      }

      // ── Copy a shared snippet to the clipboard ────────────────────────────
      // The snippet text rides on the button's \`data-text\`; the receiving side
      // shows only the Kopiuj button, never the content itself. Fall back to a
      // throwaway off-screen textarea where the async Clipboard API is absent.
      function copyText(btn) {
        var text = btn.getAttribute('data-text') || '';
        var done = function () { var o = btn.textContent; btn.textContent = '✓ Skopiowano'; setTimeout(function () { btn.textContent = o; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(legacyCopy);
        } else { legacyCopy(); }
        function legacyCopy() {
          var ta = document.createElement('textarea');
          ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (e) {}
          document.body.removeChild(ta); done();
        }
      }

      // ── Live list: bind the per-item controls, re-run after every refresh ─
      var countdownTimers = [];
      function bindItems() {
        countdownTimers.forEach(clearInterval);
        countdownTimers = [];
        document.querySelectorAll('#items-region .copy').forEach(function (btn) {
          btn.addEventListener('click', function () { copyText(btn); });
        });
        document.querySelectorAll('#items-region .cd').forEach(function (el) {
          var left = parseInt(el.getAttribute('data-left'), 10);
          var row = el.closest('.item');
          var t = setInterval(function () {
            left -= 1;
            if (left <= 0) { clearInterval(t); el.textContent = 'wygasł'; row.classList.add('expired'); }
            else { el.textContent = left + ' s'; }
          }, 1000);
          countdownTimers.push(t);
        });
      }
      bindItems();

      // ── Long-poll: the server holds the request until the live set changes
      // (a new drop, or an expiry) or ~30s pass, then returns the freshly
      // rendered list + its version. We swap it in, re-bind, and immediately
      // poll again — so a drop on any device shows up on every open page.
      var region = document.getElementById('items-region');
      var version = region.getAttribute('data-version');
      function poll() {
        fetch('/items?since=' + encodeURIComponent(version), { headers: { 'Accept': 'text/html' } })
          .then(function (r) {
            if (!r.ok) throw new Error('poll status ' + r.status);
            version = r.headers.get('X-Secret-Version') || version;
            return r.text();
          })
          .then(function (html) {
            region.innerHTML = html;
            bindItems();
            poll();
          })
          .catch(function () { setTimeout(poll, 3000); }); // back off on a blip, then resume
      }
      poll();
    </script>
  </main>
</body>
</html>`;
}
