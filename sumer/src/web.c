// What differs in a browser: saves live in IndexedDB, the mouse is captured on a click, and the page's
// address says which server and room to use. Natively these are plain files and no-ops.
#include "game.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>
#endif

// Saves, the language and the last slot sit in /persist in a browser, which is kept in IndexedDB.
const char *DataPath(const char *name)
{
#if defined(__EMSCRIPTEN__)
    static char paths[4][96];
    static int next;
    char *p = paths[next++ & 3];
    snprintf(p, sizeof(paths[0]), "/persist/%s", name);
    return p;
#else
    return name;
#endif
}

void MountStorage(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({
        Module.sumerStorage = 0;
        try { FS.mkdir('/persist'); } catch (e) {}
        FS.mount(IDBFS, {}, '/persist');
        FS.syncfs(true, function (err) { Module.sumerStorage = err ? 2 : 1; });
    });
#endif
}

bool StorageReady(void)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({ return Module.sumerStorage | 0; }) != 0;
#else
    return true;
#endif
}

// Files written in /persist reach IndexedDB only when synced. A sync asked for while one runs
// is done right after it.
void SyncStorage(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({
        if (Module.sumerSyncing) { Module.sumerSyncAgain = 1; return; }
        Module.sumerSyncing = 1;
        var done = function () {
            if (Module.sumerSyncAgain) {
                Module.sumerSyncAgain = 0;
                FS.syncfs(false, done);
            } else {
                Module.sumerSyncing = 0;
            }
        };
        FS.syncfs(false, done);
    });
#endif
}

// A browser grants the mouse only during a click, so the page asks for it on the next one. Never on a phone:
// there a tap would take the pointer, and losing it again would pause the game.
void WantPointer(bool captured)
{
#if defined(__EMSCRIPTEN__)
    if (OnPhone()) captured = false;
    EM_ASM({
        Module.sumerWantLock = $0;
        if (!$0 && document.pointerLockElement) document.exitPointerLock();
    }, captured ? 1 : 0);
#else
    (void)captured;
#endif
}

// Places on the screen (as fractions of it) where a click is for the game's own buttons, not for taking
// the mouse: the page leaves the mouse free for a click there (shell.html). n = 0 clears them.
void NoGrab(const Rectangle *r, int n)
{
#if defined(__EMSCRIPTEN__)
    float w = UiWidth(), h = UiHeight();
    EM_ASM({ Module.sumerNoGrab = []; }, 0);
    for (int i = 0; i < n; i++)
        EM_ASM({ Module.sumerNoGrab.push([$0, $1, $2, $3]); }, r[i].x / w, r[i].y / h, (r[i].x + r[i].width) / w, (r[i].y + r[i].height) / h);
#else
    (void)r;
    (void)n;
#endif
}

bool PointerCaptured(void)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({ return document.pointerLockElement ? 1 : 0; }) != 0;
#else
    return G.cursorLocked;
#endif
}

// A value from the page address (?room=...&name=...), or "" when it has none.
const char *PageParam(const char *key)
{
    static char value[64];
    value[0] = '\0';
#if defined(__EMSCRIPTEN__)
    char *got = (char *)EM_ASM_PTR({
        var v = new URLSearchParams(window.location.search).get(UTF8ToString($0)) || "";
        return stringToNewUTF8(v.substring(0, 60));
    }, key);
    if (got) {
        snprintf(value, sizeof(value), "%s", got);
        free(got);
    }
#else
    (void)key;
#endif
    return value;
}

// The relay's address: the page's own host, over wss when the page came over https.
void ServerAddress(char *buf, int size, const char *query)
{
#if defined(__EMSCRIPTEN__)
    char *got = (char *)EM_ASM_PTR({
        var l = window.location;
        return stringToNewUTF8((l.protocol === 'https:' ? 'wss://' : 'ws://') + l.host + '/ws?' + UTF8ToString($0));
    }, query);
    snprintf(buf, (size_t)size, "%s", got ? got : "");
    if (got) free(got);
#else
    snprintf(buf, (size_t)size, "ws://localhost:8000/ws?%s", query);
#endif
}

static int presses, taps[16], tapCount;
#if defined(__EMSCRIPTEN__)
static Vector2 look, pointer = { -1, -1 };
#endif

// A panel opened over the game keeps the captured mouse: the page stops taking it on a click (a click there
// is for the panel) and the game's own cursor starts in the middle of the screen.
void KeepPointer(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({
        Module.sumerWantLock = 0;
        Module.sumerPointerX = Module.canvas.width / 2;
        Module.sumerPointerY = Module.canvas.height / 2;
    });
    pointer = (Vector2){ (float)GetScreenWidth() / 2, (float)GetScreenHeight() / 2 };
#endif
}

// The page counts every mouse press on the game (for MousePressed) and adds up every movement of
// the captured mouse (for MouseLook). A single movement of hundreds of pixels is a known browser
// glitch when the mouse is captured, and is left out.
void WatchClicks(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({
        Module.sumerPresses = 0;
        Module.sumerLookX = 0;
        Module.sumerLookY = 0;
        Module.sumerPointerX = -1;
        Module.sumerPointerY = -1;
        Module.canvas.addEventListener('mousedown', function (e) {
            Module.sumerPresses |= e.button === 0 ? 1 : e.button === 2 ? 2 : e.button === 1 ? 4 : 0;
        }, true);
        // Where the mouse or a finger last was, in the canvas's pixels. A tap counts as a left click.
        var at = function (e) {
            if (e.pointerType === 'mouse' && document.pointerLockElement === Module.canvas) return;   // the game's cursor
            var r = Module.canvas.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return;
            Module.sumerPointerX = (e.clientX - r.left) * Module.canvas.width / r.width;
            Module.sumerPointerY = (e.clientY - r.top) * Module.canvas.height / r.height;
        };
        Module.canvas.addEventListener('pointermove', at, true);
        Module.canvas.addEventListener('pointerdown', function (e) {
            at(e);
            if (e.pointerType !== 'mouse') Module.sumerPresses |= 1;
        }, true);
        document.addEventListener('mousemove', function (e) {
            var x = e.movementX || 0, y = e.movementY || 0;
            if (document.pointerLockElement !== Module.canvas || Math.abs(x) > 300 || Math.abs(y) > 300) return;
            Module.sumerLookX += x;
            Module.sumerLookY += y;
            // The captured mouse moves the game's own cursor (for a panel open over the game).
            var r = Module.canvas.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return;
            var k = Module.canvas.width / r.width;
            Module.sumerPointerX = Math.max(0, Math.min(Module.canvas.width - 1, Module.sumerPointerX + x * k));
            Module.sumerPointerY = Math.max(0, Math.min(Module.canvas.height - 1, Module.sumerPointerY + y * k));
        }, true);
    });
#endif
}

// Once at the start of every frame. raylib sizes the canvas to the browser window itself, but
// Emscripten's GLFW keeps the size the window was opened with (1280x720) and scales every mouse
// position by the difference, so in any other window the pointer the game sees is not where the
// mouse is. Telling GLFW the real size whenever it changes keeps the two together. The canvas gets
// as many pixels as the screen has under it (three to each CSS pixel on many phones, up to about
// four million in all), so letters and edges come out sharp; the page's style stretches it over the
// window.
static float pixelRatio = 1.0f;

float PixelRatio(void)
{
    return pixelRatio;
}

void PageFrame(void)
{
#if defined(__EMSCRIPTEN__)
    int iw = EM_ASM_INT({ return window.innerWidth | 0; }), ih = EM_ASM_INT({ return window.innerHeight | 0; });
    pixelRatio = (float)EM_ASM_DOUBLE({
        var d = window.devicePixelRatio || 1;
        var cap = Math.sqrt(4.2e6 / Math.max(1, window.innerWidth * window.innerHeight));
        return Math.max(1, Math.min(d, cap));
    });
    static int setW, setH;
    int w = (int)((float)iw * pixelRatio + 0.5f), h = (int)((float)ih * pixelRatio + 0.5f);
    int cw = EM_ASM_INT({ return Module.canvas.width | 0; }), ch = EM_ASM_INT({ return Module.canvas.height | 0; });
    if (w > 0 && h > 0 && (w != setW || h != setH || GetScreenWidth() != w || GetScreenHeight() != h || cw != w || ch != h)) {
        setW = w;
        setH = h;
        // GLFW passes a size on to raylib only when it differs from the last one GLFW saw, and the canvas
        // can change behind its back (full screen, the page resized): a step aside first, so raylib always
        // hears of the size it is to draw at. Otherwise it draws a small picture in a corner of the canvas.
        SetWindowSize(w + 1, h);
        SetWindowSize(w, h);
    }
    // Every key pressed since the last frame, even one already let go again.
    tapCount = 0;
    for (int k; tapCount < (int)(sizeof(taps) / sizeof(taps[0])) && (k = GetKeyPressed()) != 0;) taps[tapCount++] = k;
    presses = EM_ASM_INT({
        var b = Module.sumerPresses | 0;
        Module.sumerPresses = 0;
        return b;
    });
    look.x = (float)EM_ASM_DOUBLE({
        var x = Module.sumerLookX;
        Module.sumerLookX = 0;
        return x;
    });
    look.y = (float)EM_ASM_DOUBLE({
        var y = Module.sumerLookY;
        Module.sumerLookY = 0;
        return y;
    });
    pointer.x = (float)EM_ASM_DOUBLE({ return Module.sumerPointerX; });
    pointer.y = (float)EM_ASM_DOUBLE({ return Module.sumerPointerY; });
#endif
    TouchFrame();
}

void ForgetClick(void)
{
    presses = 0;
}

// Where the pointer is on the screen for menus and buttons. In a browser the page's own record, which
// a finger on a touch screen moves too (raylib follows only the mouse there).
Vector2 PointerPosition(void)
{
#if defined(__EMSCRIPTEN__)
    if (pointer.x >= 0) return pointer;
#endif
    return GetMousePosition();
}

// How far the captured mouse moved since the last frame. In a browser this is every movement the
// page saw (raylib keeps only the last one of each frame, which makes the view slow and jumpy).
Vector2 MouseLook(void)
{
#if defined(__EMSCRIPTEN__)
    return look;
#else
    return GetMouseDelta();
#endif
}

// A click raylib saw, or one the page saw: a quick tap on a touchpad presses and lets go of the
// button between two frames, and raylib alone would miss it.
bool MousePressed(int button)
{
    return IsMouseButtonPressed(button) || ((presses >> button) & 1);
}

// A mouse button held down. raylib counts a finger on a touch screen as the left button; that is not one
// (touch.c reads the fingers).
bool MouseHeld(int button)
{
    return IsMouseButtonDown(button) && GetTouchPointCount() == 0;
}

// The mouse taken by the game or given back; a phone keeps it. In a browser the game never asks for it
// itself: the page takes it on the next click (shell.html, while WantPointer says so). raylib's own request
// goes through whenever the page saw a click or a key in the last few seconds, so a menu closed with Esc
// could take the mouse a moment later, and Firefox spends the next Esc giving it back, which reads as the
// game's own Esc (the menu then opened instead of closed, some presses in a row).
void LockMouse(bool lock)
{
    if (OnWeb() && OnPhone()) return;
    if (!lock) EnableCursor();
    else if (!OnWeb()) DisableCursor();
}

// A line typed into the browser's own box, the way to a phone's keyboard; false if cancelled.
bool AskText(const char *title, const char *now, char *out, int size)
{
#if defined(__EMSCRIPTEN__)
    char *got = (char *)EM_ASM_PTR({
        var v = window.prompt(UTF8ToString($0), UTF8ToString($1));
        return v === null ? 0 : stringToNewUTF8(v.substring(0, 60));
    }, title, now);
    if (!got) return false;
    snprintf(out, (size_t)size, "%s", got);
    free(got);
    return true;
#else
    (void)title;
    (void)now;
    (void)out;
    (void)size;
    return false;
#endif
}

// A key raylib saw go down this frame, or one pressed and let go again since the last frame: on a slow
// page a quick tap can fall between two frames.
bool KeyPressed(int key)
{
    if (IsKeyPressed(key)) return true;
    for (int i = 0; i < tapCount; i++)
        if (taps[i] == key) return true;
    return false;
}

// A phone or tablet: its browser says so, or its pointer is a finger.
bool OnPhone(void)
{
#if defined(__EMSCRIPTEN__)
    static int phone = -1;
    if (phone < 0) phone = EM_ASM_INT({
        var ua = navigator.userAgent || "";
        if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return 1;
        if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 1;
        return window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 1 : 0;
    });
    return phone != 0;
#else
    return false;
#endif
}

bool OnWeb(void)
{
#if defined(__EMSCRIPTEN__)
    return true;
#else
    return false;
#endif
}

// ---- Requests to server.py (/api) and the account fields ----

// A request to server.py; its answer is taken with ApiDone. Its number, or -1 natively.
int ApiStart(const char *method, const char *path, const void *body, int len)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var id = Module.sumerApiNext = (Module.sumerApiNext | 0) + 1;
        Module.sumerApi = Module.sumerApi || {};
        var opts = ({ method: UTF8ToString($0), credentials: 'same-origin', cache: 'no-store' });
        if ($3 > 0) opts.body = HEAPU8.slice($2, $2 + $3);
        fetch(UTF8ToString($1), opts).then(function (r) {
            return r.arrayBuffer().then(function (b) { Module.sumerApi[id] = ({ status: r.status, data: new Uint8Array(b) }); });
        }).catch(function () { Module.sumerApi[id] = ({ status: -1, data: new Uint8Array(0) }); });
        return id;
    }, method, path, body, len);
#else
    (void)method; (void)path; (void)body; (void)len;
    return -1;
#endif
}

// 0 while request 'id' runs; then its status (-1: the server could not be reached), with the answer in buf
// (at most size - 1 bytes, a 0 after them) and its length in *len.
int ApiDone(int id, unsigned char *buf, int size, int *len)
{
    *len = 0;
    if (size > 0) buf[0] = 0;
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var r = Module.sumerApi && Module.sumerApi[$0];
        if (!r) return 0;
        delete Module.sumerApi[$0];
        var n = Math.min(r.data.length, $2 - 1);
        HEAPU8.set(r.data.subarray(0, n), $1);
        HEAPU8[$1 + n] = 0;
        HEAP32[$3 >> 2] = n;
        return r.status || -1;
    }, id, buf, size, len);
#else
    (void)id;
    return -1;
#endif
}

// The account fields (shell.html) laid over the title screen at these places (in the UI's units), or hidden
// (FORM_NONE): the name, the password and (FORM_CREATE) the password again; or (FORM_PASSWORD) the current
// password and the new one twice.
void AccountForm(int form, Rectangle a, Rectangle b, Rectangle c)
{
#if defined(__EMSCRIPTEN__)
    static float last[12];
    float k = UiScale() / PixelRatio();
    float now[12] = { (float)form, k, a.x, a.y, a.width, a.height, b.x, b.y, c.x, c.y, (float)Language(), 0 };
    // What each field is for, shown in it while empty (and over it while typing on a phone: see shell.html).
    bool pw = form == FORM_PASSWORD;
    const char *tips[4] = { L("Account name"), L(pw ? "Current password" : "Password"), L(pw ? "New password" : "Password again"),
                            L("New password again") };
    if (memcmp(now, last, sizeof(now)) == 0) return;
    memcpy(last, now, sizeof(now));
    EM_ASM({
        var form = $0;
        var k = $1;
        var place = function (id, x, y, w, h, on) {
            var e = document.getElementById(id);
            if (!e) return;
            e.style.display = on ? 'block' : 'none';
            e.style.left = (x * k) + 'px';
            e.style.top = (y * k) + 'px';
            e.style.width = (w * k) + 'px';
            e.style.height = (h * k) + 'px';
            e.style.fontSize = Math.max(12, h * k * 0.5) + 'px';
        };
        var pw = form == 3;
        place('acctName', $2, $3, $4, $5, form == 1 || form == 2);
        place('acctPass', pw ? $2 : $6, pw ? $3 : $7, $4, $5, form > 0);
        place('acctPass2', pw ? $6 : $8, pw ? $7 : $9, $4, $5, form >= 2);
        place('acctPass3', $8, $9, $4, $5, pw);
        var p = document.getElementById('acctPass');
        if (p) p.setAttribute('autocomplete', form == 2 ? 'new-password' : 'current-password');
        (['acctName', 'acctPass', 'acctPass2', 'acctPass3']).forEach(function (id, n) {
            var e = document.getElementById(id);
            if (e) e.placeholder = UTF8ToString(HEAP32[($10 >> 2) + n]);
        });
        if (!form && document.activeElement && document.activeElement.classList.contains('acct')) document.activeElement.blur();
    }, form, k, a.x, a.y, a.width, a.height, b.x, b.y, c.x, c.y, tips);
#else
    (void)form; (void)a; (void)b; (void)c;
#endif
}

// Enter was pressed in one of the account fields since the last time this asked.
bool AccountEnter(void)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var e = Module.sumerAcctEnter | 0;
        Module.sumerAcctEnter = 0;
        return e;
    }) != 0;
#else
    return false;
#endif
}

// The account name typed (not secret, unlike the password, which stays in the page).
void AccountFieldName(char *out, int size)
{
    out[0] = '\0';
#if defined(__EMSCRIPTEN__)
    char *got = (char *)EM_ASM_PTR({
        var e = document.getElementById('acctName');
        return stringToNewUTF8(e ? e.value.trim().substring(0, 40) : "");
    });
    if (got) {
        snprintf(out, (size_t)size, "%s", got);
        free(got);
    }
#else
    (void)size;
#endif
}

// 0 when the password will do; 1 when it is too short; 2 when a new account's two passwords differ.
int AccountFieldCheck(bool create)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var p = document.getElementById('acctPass');
        var q = document.getElementById('acctPass2');
        if (!p || p.value.length < 6) return 1;
        return $0 && (!q || q.value !== p.value) ? 2 : 0;
    }, create);
#else
    (void)create;
    return 1;
#endif
}

// The password page: 0 when it will do; 1 when the current password is too short to be it, 3 when the new
// one is too short, 2 when the two new ones differ. 'change' false: only the current one counts.
int AccountPasswordCheck(bool change)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var get = function (n) { var e = document.getElementById(n); return e ? e.value : ""; };
        if (get('acctPass').length < 6) return 1;
        if (!$0) return 0;
        if (get('acctPass2').length < 6) return 3;
        return get('acctPass2') !== get('acctPass3') ? 2 : 0;
    }, change);
#else
    (void)change;
    return 1;
#endif
}

// The current password (and the new one) to server.py: path is /api/password or /api/delete. The request's
// number, for ApiDone.
int AccountSendPassword(const char *path)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var id = Module.sumerApiNext = (Module.sumerApiNext | 0) + 1;
        Module.sumerApi = Module.sumerApi || {};
        var get = function (n) { var e = document.getElementById(n); return e ? e.value : ""; };
        var body = ({ password: get('acctPass'), newPassword: get('acctPass2') });
        fetch(UTF8ToString($0), { method: 'POST', credentials: 'same-origin', cache: 'no-store',
                                  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
            return r.arrayBuffer().then(function (b) { Module.sumerApi[id] = ({ status: r.status, data: new Uint8Array(b) }); });
        }).catch(function () { Module.sumerApi[id] = ({ status: -1, data: new Uint8Array(0) }); });
        return id;
    }, path);
#else
    (void)path;
    return -1;
#endif
}

// March of Ages (served at /march-of-ages/ by server.py), in place of the game; its menu leads back.
void OpenMarchOfAges(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({ window.location.href = 'march-of-ages/'; });
#endif
}

// The privacy page (web/privacy.html), in place of the game; its link leads back.
void OpenPrivacy(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({ window.location.href = 'privacy.html'; });
#endif
}

// The page sends the name and password typed (and for a new account, the work done for it) to server.py.
// The request's number, for ApiDone.
int AccountSend(bool create, const char *challengeHex, unsigned nonce)
{
#if defined(__EMSCRIPTEN__)
    return EM_ASM_INT({
        var id = Module.sumerApiNext = (Module.sumerApiNext | 0) + 1;
        Module.sumerApi = Module.sumerApi || {};
        var get = function (n) { var e = document.getElementById(n); return e ? e.value : ""; };
        var body = ({ name: get('acctName').trim(), password: get('acctPass') });
        if ($0) { body.challenge = UTF8ToString($1); body.nonce = $2 >>> 0; }
        fetch($0 ? '/api/create' : '/api/login', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
                                                   headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
            return r.arrayBuffer().then(function (b) { Module.sumerApi[id] = ({ status: r.status, data: new Uint8Array(b) }); });
        }).catch(function () { Module.sumerApi[id] = ({ status: -1, data: new Uint8Array(0) }); });
        return id;
    }, create, challengeHex, nonce);
#else
    (void)create; (void)challengeHex; (void)nonce;
    return -1;
#endif
}

// Logged in: the passwords typed are wiped from the page.
void AccountFieldsClear(void)
{
#if defined(__EMSCRIPTEN__)
    EM_ASM({
        (['acctPass', 'acctPass2', 'acctPass3']).forEach(function (n) { var e = document.getElementById(n); if (e) e.value = ""; });
    });
#endif
}
