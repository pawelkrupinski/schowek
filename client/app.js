// Schowek client script. This is the SOURCE — readable and maintained here.
// The build step (`npm run obfuscate`) runs it through javascript-obfuscator
// into dist/client/app.js, which render.ts inlines into the page. The
// obfuscation is cosmetic only: it deters casual "view source" reading and is
// NOT a security boundary — anyone can beautify it or read the live values in
// DevTools, and an active MITM can replace it wholesale. The real protection
// is a strong shared key (and, for a stronger threat model, not trusting the
// server with the code path at all).

// ── Shared key (end-to-end encryption) ────────────────────────────────
// A human-typeable passphrase the two sides set up independently. It is
// kept only in this browser's localStorage and never sent anywhere — the
// encrypt/decrypt below all run here, so the server only ever holds the
// ciphertext. With a key set, every file/text you send is sealed with it;
// clear it (or leave it blank) to fall back to plain, server-readable drops.
var PASS_KEY = 'schowek-key';
function getPass() { try { return localStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
function setPass(v) { try { if (v) localStorage.setItem(PASS_KEY, v); else localStorage.removeItem(PASS_KEY); } catch (e) {} }
var cryptoOk = !!(window.crypto && window.crypto.subtle);

var passInput = document.getElementById('passInput');
var passStatus = document.getElementById('passStatus');
function refreshPassStatus() {
  if (!cryptoOk) {
    passStatus.textContent = 'Przeglądarka nie wspiera szyfrowania tutaj.';
    passStatus.classList.remove('on');
    return;
  }
  var on = !!getPass();
  passStatus.textContent = on ? '🔒 Szyfrowanie włączone' : 'Bez szyfrowania (jawnie)';
  passStatus.classList.toggle('on', on);
}
passInput.value = getPass();
refreshPassStatus();
document.getElementById('passSave').addEventListener('click', function () { setPass(passInput.value.trim()); refreshPassStatus(); });
document.getElementById('passClear').addEventListener('click', function () { setPass(''); passInput.value = ''; refreshPassStatus(); });

// ── Crypto: AES-256-GCM with a PBKDF2-derived key ─────────────────────
// Container layout (bytes): 'SCHW' magic (4) + version 1 (1) + random
// salt (16) + random IV (12) + AES-GCM ciphertext. Salt+IV ride along so
// the other side can re-derive the same key from the shared passphrase.
var MAGIC = [0x53, 0x43, 0x48, 0x57]; // "SCHW"
function b64encode(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
function b64decode(str) { var s = atob(str), b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
function deriveKey(pass, salt) {
  var enc = new TextEncoder();
  return crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']).then(function (base) {
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: 200000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  });
}
function encryptToContainer(pass, plain) {
  var salt = crypto.getRandomValues(new Uint8Array(16));
  var iv = crypto.getRandomValues(new Uint8Array(12));
  return deriveKey(pass, salt).then(function (key) {
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plain);
  }).then(function (ctBuf) {
    var ct = new Uint8Array(ctBuf);
    var out = new Uint8Array(33 + ct.length);
    out.set(MAGIC, 0); out[4] = 1; out.set(salt, 5); out.set(iv, 21); out.set(ct, 33);
    return out;
  });
}
function decryptContainer(pass, c) {
  if (c.length < 33 || c[0] !== MAGIC[0] || c[1] !== MAGIC[1] || c[2] !== MAGIC[2] || c[3] !== MAGIC[3]) {
    return Promise.reject(new Error('not a Schowek container'));
  }
  var salt = c.slice(5, 21), iv = c.slice(21, 33), ct = c.slice(33);
  return deriveKey(pass, salt).then(function (key) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
  }).then(function (buf) { return new Uint8Array(buf); });
}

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
      var pass = getPass();
      if (pass && cryptoOk) {
        // Seal the snippet here and post only the ciphertext (base64).
        hint.textContent = 'Szyfrowanie…';
        encryptToContainer(pass, new TextEncoder().encode(text)).then(function (container) {
          return fetch('/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'text=' + encodeURIComponent(b64encode(container)) + '&encrypted=1',
          });
        }).then(function (r) {
          if (!r.ok) throw new Error('share ' + r.status);
          hint.textContent = '🔒 Wysłano zaszyfrowane.';
        }).catch(function () { hint.textContent = 'Nie udało się zaszyfrować.'; });
        return;
      }
      // No key: keep the original plaintext path (server-readable drop).
      document.getElementById('textInput').value = text;
      document.getElementById('textForm').submit();
    }).catch(function () {
      hint.textContent = 'Brak dostępu do schowka — sprawdź uprawnienia.';
    });
  });
}

// ── Encrypt-then-upload a file when a key is set ──────────────────────
// Without a key the form submits natively (plain multipart, as before).
// With one, we read the file here, prepend its name, seal the whole thing
// and upload the opaque container — the filename never leaves in clear.
var fileForm = document.querySelector('form[data-pane="file"]');
var fileInput = fileForm ? fileForm.querySelector('input[type=file]') : null;
if (fileForm && fileInput) {
  fileForm.addEventListener('submit', function (e) {
    var pass = getPass();
    if (!pass || !cryptoOk) return; // native plaintext submit
    var f = fileInput.files[0];
    if (!f) return;
    e.preventDefault();
    var fn = document.getElementById('fn');
    fn.textContent = 'Szyfrowanie…';
    f.arrayBuffer().then(function (ab) {
      var bytes = new Uint8Array(ab);
      var nameBytes = new TextEncoder().encode(f.name);
      var plain = new Uint8Array(2 + nameBytes.length + bytes.length);
      plain[0] = (nameBytes.length >> 8) & 0xff; plain[1] = nameBytes.length & 0xff;
      plain.set(nameBytes, 2); plain.set(bytes, 2 + nameBytes.length);
      return encryptToContainer(pass, plain);
    }).then(function (container) {
      var fd = new FormData();
      fd.append('file', new Blob([container], { type: 'application/octet-stream' }), 'encrypted.bin');
      fd.append('encrypted', '1');
      return fetch('/upload', { method: 'POST', body: fd });
    }).then(function (r) {
      if (!r.ok) throw new Error('upload ' + r.status);
      fileInput.value = ''; fn.textContent = '🔒 Wysłano zaszyfrowane.';
    }).catch(function () { fn.textContent = 'Nie udało się zaszyfrować pliku.'; });
  });
}

// ── Copy a shared snippet to the clipboard ────────────────────────────
// The snippet text rides on the button's `data-text`; the receiving side
// shows only the Kopiuj button, never the content itself. Encrypted
// snippets are decrypted here first. Fall back to a throwaway off-screen
// textarea where the async Clipboard API is absent.
function copyText(btn) {
  var raw = btn.getAttribute('data-text') || '';
  if (btn.getAttribute('data-enc') === '1') {
    var pass = getPass();
    if (!pass || !cryptoOk) { flash(btn, '🔒 Ustaw klucz'); return; }
    decryptContainer(pass, b64decode(raw))
      .then(function (plain) { writeClip(new TextDecoder().decode(plain), btn); })
      .catch(function () { flash(btn, '✗ Zły klucz'); });
  } else {
    writeClip(raw, btn);
  }
}
function flash(btn, msg) { var o = btn.textContent; btn.textContent = msg; setTimeout(function () { btn.textContent = o; }, 1500); }
function writeClip(text, btn) {
  var done = function () { flash(btn, '✓ Skopiowano'); };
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

// ── Fetch, decrypt, and save an encrypted file ────────────────────────
// The download link is replaced by this for encrypted items: the bytes on
// the wire are the opaque container; we unseal them here and recover the
// original filename that was hidden inside.
function downloadEncrypted(btn) {
  var token = btn.getAttribute('data-token');
  var pass = getPass();
  if (!pass || !cryptoOk) { flash(btn, '🔒 Ustaw klucz'); return; }
  flash(btn, 'Odszyfrowuję…');
  fetch('/file/' + token).then(function (r) {
    if (!r.ok) throw new Error('dl ' + r.status);
    return r.arrayBuffer();
  }).then(function (ab) {
    return decryptContainer(pass, new Uint8Array(ab));
  }).then(function (plain) {
    var nameLen = (plain[0] << 8) | plain[1];
    var name = new TextDecoder().decode(plain.slice(2, 2 + nameLen)) || 'plik';
    var bytes = plain.slice(2 + nameLen);
    var url = URL.createObjectURL(new Blob([bytes]));
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }).catch(function () { flash(btn, '✗ Zły klucz'); });
}

// ── Live list: bind the per-item controls, re-run after every refresh ─
var countdownTimers = [];
function bindItems() {
  countdownTimers.forEach(clearInterval);
  countdownTimers = [];
  document.querySelectorAll('#items-region .copy').forEach(function (btn) {
    btn.addEventListener('click', function () { copyText(btn); });
  });
  document.querySelectorAll('#items-region .dl.enc').forEach(function (btn) {
    btn.addEventListener('click', function () { downloadEncrypted(btn); });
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
//
// Because the server holds each request open, an open page keeps one
// request in flight at all times, which keeps the (single, scale-to-zero)
// machine awake. So we run the loop only while the page is actually in
// use — visible AND focused — and drop it otherwise: aborting the
// in-flight fetch frees the request the server was holding, letting it go
// idle. Returning to the page resumes the loop with an immediate catch-up
// fetch, so a hidden/blurred tab is never more than one poll out of date.
var region = document.getElementById('items-region');
var version = region.getAttribute('data-version');
var inFlight = null; // AbortController for the current long-poll, if any
var retry = null;    // pending back-off reconnect, if any
var running = false; // is the loop currently meant to be active?
function poll() {
  if (!running) return;
  var ac = new AbortController();
  inFlight = ac;
  fetch('/items?since=' + encodeURIComponent(version), { headers: { 'Accept': 'text/html' }, signal: ac.signal })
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
    .catch(function () {
      if (ac.signal.aborted) return; // we paused this one; a fresh loop (if any) owns reconnection
      if (!running) return;
      retry = setTimeout(poll, 3000); // back off on a blip, then resume
    });
}
function startPolling() {
  if (running) return; // already looping
  running = true;
  poll(); // immediate catch-up on (re)entry
}
function stopPolling() {
  running = false;
  if (retry) { clearTimeout(retry); retry = null; }
  if (inFlight) { inFlight.abort(); inFlight = null; } // frees the request the server is holding
}
// "In use" = the tab is visible AND the window has focus. A backgrounded
// tab or a blurred window is treated as idle so it stops holding the
// machine awake; tapping back in resumes live updates at once.
function syncPolling() {
  if (document.visibilityState === 'visible' && document.hasFocus()) startPolling();
  else stopPolling();
}
document.addEventListener('visibilitychange', syncPolling);
window.addEventListener('focus', syncPolling);
window.addEventListener('blur', syncPolling);
syncPolling();
