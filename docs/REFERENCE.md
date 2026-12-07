# ChessVision

A Firefox extension that plays chess for you against the computer bots on chess.com, using an engine that runs locally in the browser: **AggroChess** (Tal-style, WebAssembly) or **Stockfish** (WebAssembly). Nothing is sent to a server; the engines run inside the extension.

It adds a small control panel to the page where you change the engine, depth and delays, switch human-like behaviour on and off, and tune a watchdog that keeps the add-on from getting stuck. You do not need the Firefox extension menu for any of it.

> **Scope.** ChessVision only acts on pages listed in [`allowed-pages.txt`](#allowed-pages). The shipped list contains chess.com's computer-bot pages (`chess.com/play/computer`, `chess.com/game/computer`); everywhere else it stays paused. Please keep it to bot games: do not use it in games against other people, in rated play, or anywhere engine assistance is not allowed.

- Version: 2.0.10
- Platform: Firefox, Manifest V2
- Site: the extension loads on `*://*.chess.com/*` and acts only on the pages in `allowed-pages.txt`
- Permissions: `storage`, `clipboardWrite` (for the Export and Copy debug info buttons), and access to chess.com. No data collection.

---

## Install

### Temporary (development)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and select `manifest.json` from this folder.
3. Open a bot game at `https://www.chess.com/play/computer`.

Temporary add-ons are removed when Firefox restarts. A permanent install of an unsigned build only works in Firefox Developer Edition or Nightly with `xpinstall.signatures.required` set to `false`; release Firefox needs a signed add-on.

---

## Using it

1. Start a game against a bot on chess.com.
2. The **ChessVision** panel appears in the bottom-right corner of the page.
3. Switch **Auto-play** on. The extension reads the board, asks the engine for a move when it is your turn, and plays it.

### The panel

| Action | How |
| --- | --- |
| Collapse / expand | Tap the header, or the arrow on the right. |
| Move it | Drag the header. The position is remembered. |
| Open a section | Tap **Human-like play**, **Quick replies** or **Watchdog**. |
| Turn a whole section off | Use the switch on the section's header. Its controls grey out. |
| AggroChess options | Visible only when the engine is AggroChess (see [AggroChess options](#aggrochess-options-aggro)). |
| Game saving | Open **Game saving** (see [Game recording and saving](#game-recording-and-saving)). |
| Backup, debug, reset | Open **Tools & backup**: Export / Import settings, Copy debug info, Clear engine memory, Reset settings (see [Tools & backup](#tools--backup)). |

The status line in the header shows what it is doing (`WFO` = waiting for opponent, with ` · pondering…` added while it ponders, `thinking (Stockfish)...`, `playing e2e4 · quick recapture`, `paused - this page is not in allowed-pages.txt`, and so on). The dot is grey when off, teal when active, amber for a warning, red for an error.

All settings are saved in `storage.local` and apply immediately, including to other open chess.com tabs. The toolbar popup now only has the Auto-play switch.

---

## Settings reference

Every control in the panel is listed here with its storage key, range and default.

### Core

| Control | Key | Range | Default | What it does |
| --- | --- | --- | --- | --- |
| Auto-play | `enabled` | on/off | off | Master switch. |
| Engine | `engine` | `aggro`, `stockfish` | `aggro` | AggroChess plays aggressive, sacrificial chess. Stockfish plays the strongest move it finds. |
| Think time | `thinkMs` | 200-5000 ms | 1000 | AggroChess search time per move. Shown for AggroChess only. |
| Search depth | `depth` | 1-20 | 10 | Stockfish search depth. Shown for Stockfish only. The WebAssembly engine makes depths above 14 practical; the asm.js fallback is much slower. |
| Stockfish max think time | `sfMaxMs` | 0-10000 ms, step 100 | 0 (off) | Optional time cap for Stockfish. When above 0 the search is started as `go depth N movetime M` and stops at whichever limit is reached first, so it can return before the depth is reached. 0 = depth only. Shown for Stockfish only. Applies to the full search, not to quick looks (those stay at depth 8 or less). |
| Min delay | `minDelay` | 0-3000 ms (100-3000 before 2.0.5) | 300 | Lower bound of the pause before a normal move. |
| Max delay | `maxDelay` | 0-3000 ms (100-3000 before 2.0.5) | 800 | Upper bound of that pause. Kept >= min delay automatically. |

The engine searches **while** the delay runs, so the real wait before a move is whichever is longer: the delay or the engine's time. Since 2.0.0 the delay of a normal move is drawn **before** the full search and the engine is told how much of it is left (`softMs` = delay - 40 ms - time already spent on this move), so it can search through the pause instead of idling (see `sfSearchMode` below; AggroChess thinks for `max(Think time, softMs)`, never above the clock's hard limit; the constant `CV.AGGRO_DELAY_MATCH = false` in `settings.js` restores the 1.8.0 AggroChess budget).

### AggroChess options (`aggro`)

Shown in the panel only when the engine is AggroChess. The clock and (since 2.0.2) pondering are on by default, the rest is off.

**Pondering costs CPU and battery** (since 2.0.2 it is on by default): while the opponent thinks, each ponder worker keeps a CPU core busy, for the opponent's whole think with **Keep pondering until the opponent moves** (at most **Ponder at most**, 8 s), and holds about 50 MiB (AggroChess) or 58 MiB (Stockfish, 16 MB hash) while pondering is on. It stops when the tab is hidden. Switch it off with **Ponder on opponent's time** in the AggroChess and Stockfish options (`aggroPonder`, `sfPonder` off = 2.0.0), or keep it and switch **Keep pondering until the opponent moves** off to bound each job to **Ponder time**.

| Control | Key | Range | Default | What it does |
| --- | --- | --- | --- | --- |
| Use the game clock | `aggroUseClock` | on/off | on | Reads **your** clock from the page and sizes the full search with AggroChess's `think_clock(soft, hard)` (milliseconds). `soft = min(Think time, remaining/40 + 0.8 x increment)`, `hard = min(remaining/8, 3 x Think time)`, floors of 100 ms; under 10 s left a much shorter budget is used (`soft = remaining/60`, `hard = remaining/15`, never above remaining/4) and the hand moves faster. The human-like pause is capped at 8% of the remaining time. If no clock can be read (or the option is off) the fixed Think time is used. Quick replies keep their small budget. The constants are named at the top of `clock.js`. |
| Ponder on opponent's time | `aggroPonder` | on/off | on (2.0.2; off before) | While the opponent thinks, one to three extra AggroChess workers (**Ponder workers**, never the main one) share one queue of opponent moves and prepare replies for **many** possible opponent moves, not just one. First a very short search after every legal opponent move ranks them by how good they are for the opponent; then the most likely ones get a reply search each (120-600 ms), best first. Every reply found is kept. When the opponent moves, the reply found for exactly that move is played at once (usual human delay applies; status shows `ponder hit`), even if pondering is not finished. If that move's reply was not finished (or the move was not prepared) the ponder worker is terminated and a normal search runs; a real search never waits for it. The ponder time is a **ceiling**: the whole job (including the evaluation line) stops by then. Ponder workers are killed all at once when the opponent has moved and no prepared reply is used (a real search never waits for them), and warmed-up replacements are made while the main worker is idle, so the next job starts at once (only while pondering or the evaluation line is on). Entries are dropped on a new game, takeback, switching pondering off, switching engine and when the tab is hidden. Debug info counts attempts, hits, misses (move not prepared or other position), late (move planned, reply not finished yet) and skipped. The status shows `WFO · pondering N` / `WFO · pondered N` (N = replies found). |
| Ponder time | `aggroPonderMs` | 200-5000 ms, step 100 | 1500 | Time budget of the pondering job: the ranking share and the reply slices (`budget / 6`, 120-600 ms) are sized from it. With **Keep pondering until the opponent moves** off, the job never runs past it (1.8.0). |
| Ponder as soon as the move is chosen | `earlyPonder` | on/off | on | **2.0.0, shared by both engines.** The ponder job for the position after your move starts the moment the move is decided, before the human-like pause, the cursor and chess.com's animation, instead of when the board shows it (about 1-2 s more pondering per move). If the move is then dropped or does not register, the job is simply replaced. Off = 1.8.0. |
| Keep pondering until the opponent moves | `ponderUntilMove` | on/off | on | **2.0.0, shared by both engines.** After the first pass over the likely opponent moves, the job keeps going: the top `max(2, 2 x workers)` moves are searched again with doubling slices (up to 4 s each), on the worker that searched them before (its hash still holds the tree), until the opponent moves or **Ponder at most**. Off = the **Ponder time** budget only (1.8.0). |
| Ponder at most | `ponderMaxMs` | 1-30 s, step 0.5 s | 8 s | **2.0.0, shared.** Ceiling of a ponder job with **Keep pondering until the opponent moves**. |
| Deepen a ponder hit during the pause | `ponderHitTopUp` | on/off | on | **2.0.2, shared by both engines.** A ponder hit is played after a pause (the quick one with **Fast reply on ponder hit**) that the page now draws before asking the engine. When the main worker can get deeper than the prepared reply within that pause (Stockfish: the depth recent main searches reached in that time is above the reply's depth; AggroChess: the pause is at least the time the reply was searched with), it searches the position meanwhile and the deeper result is played. The cursor starts towards the prepared move and turns to the final one if it changed (`background.ponder.hitTopUp.changed`). Measured with Stockfish (Node, `node tests/bench-delay-mode.js --only hit`): a prepared pass-1 reply has depth 10.0, the top-up reaches 15.6 / 15.5 / 16.9 in 60 / 150 / 260 ms. No time is added: the search ends 40 ms before the pause does. The next ponder job starts once the move is final. Off = 2.0.0 (the prepared reply as it is). |
| Ponder workers | `aggroPonderWorkers` | 1-7 (1-3 before 2.0.5) | 1 | How many ponder workers share the work. They pull opponent moves from one shared queue (a dynamic queue, not a fixed split), for the ranking pass and for the reply searches, so more of the opponent's moves get a reply inside the same ponder time. **Each worker costs about 50 MiB of memory** (about 28 MiB with an 8 MB hash, see below) and a CPU core while it works. The number actually used is capped at `max(1, navigator.hardwareConcurrency - 1)`, so the main worker and the page keep a core; if the browser does not report a CPU count, 1 is used. 1 behaves like 1.7.8. |
| Ponder hash | `aggroPonderHashMb` | 4-64 MB, step 4 | 32 | Hash table of each **ponder** worker (the main worker keeps the engine's own 32 MB). 32 = unchanged. A smaller table lowers the memory per worker (a worker's memory is about 18 MiB plus the hash) so more workers fit on a phone; shallower replies are possible with a small table. Needs the engine build shipped in 1.7.9 (older builds ignore it). |
| Search threads | `aggroThreads` | 1-7 | 1 (= 2.0.6) | **2.0.7.** Lazy SMP threads of the **main** AggroChess search (AggroChess's own helper loop: start depth `1 + t % 2`, its own iterative deepening, one shared table). Above 1 only with the threaded engine `engine/aggrochess-mt-simd.wasm`, which needs `SharedArrayBuffer` and shared `WebAssembly.Memory` in the background page (the runtime test `CV.sabSupport`) and WebAssembly SIMD; capped at `max(1, cores - 1)` like `sfThreads`. Release Firefox has none of it in extension pages: there it stays 1 and 2.0.6 runs. **Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled = true`: unverified** (measured in Node and headless Chromium, see the 2.0.7 changelog). The helpers start only after AggroChess's own forcing-line phase of a long think (4 s or more), so the gain starts with searches of about a second. The threads search on our turn, when the ponder workers are idle. Any failure of the threaded engine shuts it down as a whole and falls back to 2.0.6 for the session (Copy debug info, `aggro.mt.failed`). |
| Search hash | `aggroHashMb` | 16-256 MB, step 16 | 32 (= 2.0.6) | **2.0.7.** The main AggroChess hash table; with shared-hash pondering (`CV.AGGRO_SHARED_PONDER`, threaded engine only) the **one** table of the main search and every ponder instance (**Ponder hash** is then not used). Applied while no search runs; a change clears the table. The threaded engine's memory never shrinks, so the value is capped to what fits the shared memory's maximum (`CV.aggroHashCap`). On the 2.0.6 worker a change restarts the idle main worker with that size. |
| Recommended for this device (button, under Search hash) | - | - | - | **2.0.9.** Sets **Search threads** to `CV.recommendedThreads` (cores - 1, at most 4 on Android and 7 elsewhere) and **Search hash** to `CV.recommendedHashMb` (64 MB on Android, 128 MB elsewhere, a valid multiple of 16), and says what it set. Nothing else changes and the defaults stay 1 / 32 MB: threads above 1 still need the threaded engine (SharedArrayBuffer), see Search threads. Android is told by the user agent; `navigator.hardwareConcurrency` gives the cores. |
| Preset: **Bullet Tal** / **Classic (4 s)** (buttons, top of the section) | - | - | - (label: Custom) | **2.0.8.** One click sets these keys and nothing else (humanize, delays, pondering, the engine choice and Stockfish stay as you set them): **Bullet Tal** = Use the game clock on, Think time 1000 ms, Deep mode from 1.3 s, Tal's look from 1.3 s, Sacrifice pressure from move 10, Bonus after a sacrifice 120, Rescue look hash 16 MB. **Classic (4 s)** = clock on, Think time 4000 ms, and AggroChess's own values (4 s, 4 s, 20, 60, 64 MB). The label (`Preset: Bullet Tal / Classic (4 s) / Custom`, `CV.aggroPresetOf`) is derived from the values, never stored: moving any of these sliders shows Custom; the defaults (= 2.0.7) show `Custom (engine defaults)`. With the clock, hard = min(remaining / 8, 3 x Think time): Bullet runs deep mode until about 10.4 s are left (under 10 s the low-time rule, remaining / 15, switches it off by itself); Classic while at least 32 s are left, and without a readable clock (untimed bot games) `think(4000)` is a 4-second deep think. The clock rules themselves (`clock.js`) are unchanged. |
| Deep mode from | `aggroDeepMinMs` | 500-10000 ms, step 100 | 4000 | **2.0.8, Engine tuning.** AggroChess's deep mode (forcing-line priming, the mate prover, the rescue look, the fortress / endgame knowledge; upstream "long-think features") runs when the search's **hard** limit is at least this. ChessVision sends no "asked" time, so the hard limit alone decides. Before 2.0.8 it never ran with the default settings: the clock's hard limit is at most 3 x Think time (3 s at 1000 ms) and pondering slices are 120-600 ms. Set in every AggroChess worker at run time (engine `set_option`, `deep_min_ms`); the engine's compiled-in value stays 4000. |
| Tal's look from | `aggroLookMinMs` | 500-10000 ms, step 100 | 4000 | **2.0.8.** Tal's look (a separate search of the most promising sacrifices) runs when the hard limit is at least this (and the usual conditions hold: sacrifice bonus > 0, full strength, no node / depth limit). Engine `tal_look_min_ms`. |
| Sacrifice pressure from move | `aggroPressureStart` | 1-60 | 20 | **2.0.8.** Until AggroChess has sacrificed in the game, its appetite for a sacrifice grows from this full move on. Engine `pressure_start`. |
| Bonus after a sacrifice | `aggroAfterSacBonus` | 0-300, step 10 | 60 | **2.0.8.** The sacrifice bonus once AggroChess has already sacrificed in this game (upstream measured +56 Elo for 60 at long time controls; more = more sacrifices per game, less strength). Engine `after_sac_bonus`. |
| Rescue look hash | `aggroRescueTtMb` | 4-64 MB, step 4 | 64 | **2.0.8.** The hash table the rescue look builds for **each** move it checks (up to 6 per move, one at a time). Smaller fits a phone. Engine `rescue_tt_mb`. |
| Developer knobs (experimental) | `aggroDevOptions` | text, at most 40 entries | empty (off) | **2.0.8.** AggroChess's hidden test settings, which upstream answers only with the environment variable `AGGRO_DEV` (the web build has no environment, so the engine's `aggro_dev` switch takes its place): one `name value` per line (`x_sacbonus 400`, `x_contempt 80`, `x_tallook 0`, `swindle off`, ...; all 71 `x_*` names of AggroChess 4.6.1, with upstream's meanings and clamps; `x_looktt` capped at 64 MB). **Apply knobs** keeps the well-formed lines (`CV.parseAggroDevOptions`) and stores them; **Clear** turns them off. Applied after the five values above, in every worker; Copy debug info shows what the engine accepted and rejected (`options.dev`, `options.rejected`). Untested combinations can weaken the engine. Part of export / import. |
| Sound Tal: Check each move with Stockfish | `aggroHybridCheck` | on / off | off | **2.0.9, AggroChess options, "Sound Tal (Stockfish check)".** After AggroChess has chosen its move on a full search (never on a quick look), Stockfish searches the position (55% of **Check time**) and, when its move differs, the position after AggroChess's move (45%). When Stockfish's move is better for us by more than **Allowed loss**, Stockfish's move is played instead: the answer carries `hybridOverride`, `talUci` / `talSan` (AggroChess's move) and the SAN of the move played; sacrifice and swindle flags are cleared and a hit top-up is dropped (it would replace the move again). Skipped, the move standing: book moves and mates; Stockfish not started yet (it is started then, for the next move: its memory and its start-up are not taken from a move's time); Stockfish busy; the clock's hard limit leaves less than Check time + 60 ms. A ponder hit's top-up move (the deeper move that replaces a provisional hit before the click) is **not** checked again. Copy debug info: `hybrid` (checks, overrides, skips by reason, the last check). Fewer sacrifices survive it, which is its point. |
| Sound Tal: Allowed loss | `aggroHybridToleranceCp` | 50-500 cp, step 10 | 180 | **2.0.9.** The most Stockfish's move may be better than AggroChess's (centipawns, Stockfish's scores of the two short searches) before Stockfish's move is played. |
| Sound Tal: Check time | `aggroHybridMs` | 30-300 ms, step 10 | 100 | **2.0.9.** Stockfish's time for both short searches together, added to the move's time. |
| Show evaluation | `aggroShowEval` | on/off | off | One line while the opponent thinks, e.g. `Eval +0.42 (you) d11 · opp best Nf3 (book)`. AggroChess reports White's point of view; it is converted so **+ is good for you**. `(book)` means the predicted opponent move is in AggroChess's opening book (shown only when a prediction exists). Display only; dropped if the opponent moves first. Runs on the ponder worker (300 ms) before the ponder search. |
| Verify position with engine | `aggroVerify` | on/off | off | Before each AggroChess search the position is sent to the engine without searching; the panel and debug info warn if the engine rejects it, the side to move differs or its legal moves differ from the page's. Warns only, never blocks play. |

### Stockfish options (`stockfish`)

Shown in the panel only when the engine is Stockfish. Pondering is on by default since 2.0.2 (its cost: see AggroChess options); the clock is off and threads are 1; since 2.0.0 the search mode is **Delay** (set **Search** to **Depth** for the 1.8.0 search). The shared ponder settings `earlyPonder`, `ponderUntilMove` and `ponderMaxMs` are described under AggroChess options and appear in both sections.

| Control | Key | Range | Default | What it does |
| --- | --- | --- | --- | --- |
| Search | `sfSearchMode` | `depth`, `delay`, `clock` | `delay` | **2.0.0.** How the full search ends. **Depth** = `go depth N` (1.8.0). **Delay** = the search runs through the human-like pause: `go depth 64`, stopped from JavaScript once the pause budget (`softMs`) is used **and** Search depth is complete, or at a hard cap (**Stockfish max think time** if set, else `max(3 s, 3 x softMs)`, and the clock cap with **Use the game clock**). Search depth becomes a minimum; the move comes no later than before, but deeper (benchmark below). A soft budget of 0 searches like Depth. **Clock** = Stockfish's own time manager gets both chess.com clocks (`go wtime W btime B winc I binc I`); a timer stops it at the `clock.js` hard limit (never more than a quarter of what is left, and at most Stockfish max think time); if it answers before the pause is used, it keeps searching as in Delay. Your clock unreadable = Delay for that move; the opponent's clock unreadable = yours for both. **The clock selectors are unverified on the real site.** Quick looks always stay at depth 8 or less. |
| Use the game clock | `sfUseClock` | on/off | off | Reads **your** clock from the page and caps the full search with a time budget (`soft`, the same rule as for AggroChess in `clock.js`: never more than a quarter of the remaining time, a short budget under 10 s). With **Stockfish max think time** also set, the smaller of the two is used. Depth still applies: the search ends at the depth or at the cap, whichever comes first. No clock readable = unchanged. Quick looks are not capped. |
| Ponder on opponent's time | `sfPonder` | on/off | on (2.0.2; off before) | While the opponent thinks, 1-7 extra Stockfish workers (**never the main one**) rank the opponent's moves and prepare replies, see *Stockfish pondering* below. Off while **Imperfection** is above 0 (a prepared reply is always the best line). |
| Ponder time | `sfPonderMs` | 200-5000 ms, step 100 | 1500 | Budget of the pondering job: ranking and first-pass slices are sized from it; it is the ceiling of the whole job when **Keep pondering until the opponent moves** is off. |
| Ponder as soon as the move is chosen / Keep pondering until the opponent moves / Ponder at most / Deepen a ponder hit during the pause | `earlyPonder`, `ponderUntilMove`, `ponderMaxMs`, `ponderHitTopUp` | see AggroChess options | on / on / 8 s / on | Shared with AggroChess. In Delay / Clock mode the deepening passes have no depth cap (`go movetime`); in Depth mode they keep `go depth N` and stop once every top reply has depth N. |
| Ponder workers | `sfPonderWorkers` | 1-7 (1-3 before 2.0.5) | 1 | Workers sharing the job; capped at `max(1, navigator.hardwareConcurrency - 1)` (unknown CPU count = 1). Measured in Node: **about 58 MiB per worker with a 16 MB hash** (42 MiB + the hash table; 74 MiB at 32 MB). |
| Ponder hash | `sfPonderHashMb` | 4-64 MB, step 4 | 16 | Hash table of each ponder worker (the main worker has **Search hash**). |
| Search threads | `sfThreads` | 1-7 (1-4 before 2.0.6) | 1 | Threads of the **main** worker. Above 1 only if a threaded build can run: a runtime test (`SharedArrayBuffer`, `Atomics`, shared `WebAssembly.Memory`) must pass, and the number is capped at `max(1, cores - 1)` (a 4-core device: 3; an 8-core phone: 7). 2.0.6: tried in this order, each failure falling back one step and remembered: `engine/stockfish-19-lite-rsimd.js` (relaxed SIMD, where the relaxed probe validates; `CV.SF_THREADED_RSIMD`), `engine/stockfish-19-lite.js` (npm), the single-thread engine. Release Firefox has no SharedArrayBuffer in extension pages; **Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled = true` runs it** (owner-verified on Android with 2.0.5, 4 threads; above 4 threads and the relaxed threaded build are **unverified** there). The main search runs on our turn, when the ponder workers are idle (a ponder job starts once our move is decided). |
| Search hash | `sfHashMb` | 16-256 MB, step 16 | 32 (= 2.0.5) | **2.0.6.** Hash table of the **main** worker (single-thread and threaded builds; the ponder workers keep **Ponder hash**). Used when the engine starts; a change is sent as `setoption name Hash` right before the next search (never during one) and clears the table. Both wasm builds can grow their memory to 2 GB, so 256 MB fits (measured in Chromium: 512 MB still worked). Memory: about the hash size on top of the engine (Chromium, Threads 4: 588 / 629 / 696 / 827 MB browser RSS at 32 / 64 / 128 / 256 MB). No depth gain was measured for 128 over 32 MB in single searches (changelog 2.0.6). |

**2.0.0 additions to Stockfish pondering.** The main search's principal variation seeds the table: if you played its first move, its second move (the expected opponent reply) gets its third move as a ready reply at depth - 2 (only from depth 10 up), at zero cost, and is searched first. A reply is never replaced by a shallower one. On a hit, if a deepening pass is searching that very move and is already deeper than the stored reply, it is stopped and its answer used (at most 150 ms wait). AggroChess: the first ready worker searches the reply to AggroChess's own predicted move before ranking; and when the opponent plays a move whose reply search is almost done (it ends within `min(400 ms, half the think budget)`), that search is awaited instead of thinking from scratch (`late` wait, the only case where a real search waits for pondering).

**Stockfish pondering.** After your move the background page starts a job on a pool of 1-7 extra Stockfish workers. First **one MultiPV search** (8 lines, 120 ms; since 2.0.5 `2 × workers` lines with more than 4 workers, at most 14) of the position the opponent faces ranks their moves by how good they are for the opponent; then the most likely moves each get a reply search (`go depth <your depth> movetime <slice>`, slice 120-600 ms), best first, every worker pulling the next move from one shared queue. Every finished reply is kept; when the opponent plays a prepared move the reply is used at once (`ponder hit`). Differences from AggroChess pondering, all because Stockfish can be stopped and keeps its hash: a worker is cancelled with `stop` + `isready` (about 20 ms) and goes back to the warm spares; it is only terminated if it does not answer within 1.5 s; a reply search that is still running when the opponent plays exactly that move is stopped and used if it already reached depth 8 (`partial`); with exactly one legal opponent move there is no ranking and that move gets the whole ponder time. Workers are started through `engine/sf-worker.js` with one shared compiled `.wasm`, warmed up (`ucinewgame`, `isready`, `go movetime 10` on a non-book position, `ucinewgame`) and kept as spares only while pondering is on and no real search is running. A new game sends `ucinewgame` to them. Entries are dropped on a new game, takeback, pondering off, engine switch and when the tab is hidden. Hit / miss / late counts are in Copy debug info (`background.ponder`, `background.stockfish`). The ranking method is the constant `SF_RANK_MODE` (`'multipv'` or `'scan'`, a short search after every legal move as for AggroChess) at the top of the Stockfish ponder section of `background.js`; the benchmark below is why it is `'multipv'`. True UCI pondering (`go ponder` / `ponderhit`) was measured and **not** used (below).

### Game recording and saving

ChessVision records **every move that lands on the board**: the bot's, the opponent's, and your own moves (also while Auto-play is paused, because the board is still read on allowed pages). The recorder does not trust a live move-by-move guess. It keeps the list of distinct board positions that were seen and builds the move list from them when the game is saved (at its end, or with **Save current game now**).

- **Missed moves are reconstructed at the end.** If two consecutive positions differ by more than one move (the board was not read in between), the recorder searches the legal move sequences (up to 6 plies) that lead from the earlier position to the later one. It uses what it knows about both positions: which side was to move (the number of plies must fit), the square of the last move, the moves the bot announced, and the real castling / en passant rules from the start of the game. With several explanations it prefers the one that ends on the highlighted square and contains the bot's own moves; when the board alone cannot tell (two move orders reach the same position) the order may differ from what was played, but the positions never do.
- **A position that cannot be explained** (a read in the middle of an animation, for example) is skipped if one of the next two positions can be explained from the last certain one. If nothing works, the PGN stops at the last certain move and says so in the `ChessVisionIncomplete` header.
- **A takeback** (the board returns to an earlier position) removes the positions after it and their sacrifice marks.
- **The PGN is plain:** the seven standard tags in order, move numbers, SAN and the result, wrapped at 80 columns, with no comments. SAN has the check `+` and mate `#` markers, promotions (`e8=Q+`, `exd8=N`), castling `O-O` / `O-O-O` (with `+` / `#` when they give check), en passant as a normal pawn capture, and the shortest correct disambiguation (`Nbd2`, `R1a3`, `Qh4e1`). Reconstructed moves are counted in the `ChessVisionReconstructedPlies` header, not marked in the move text.

| Control | Key | Range | Default | What it does |
| --- | --- | --- | --- | --- |
| Save games with sacrifices | `saveWithSacrifices` | on/off | off | Master switch of the threshold rule. |
| Save game when sacrifices reach | `saveSacrificeThreshold` | 1-20 | 3 | A finished game is stored when its counted sacrifices are at least this. |
| Save every game | `saveEveryGame` | on/off | off | Store every finished game. |
| Pawn / Knight / Bishop / Rook / Queen | `sacrificeTypePawn` ... `sacrificeTypeQueen` | on/off | all on | Which sacrificed piece types are counted. A disabled type is not counted and not in the saved total; its move stays in the PGN. |
| Keep at most | `maxSavedGames` | 5-200 | 50 | Oldest games are dropped first (also when the stored list exceeds about 4 MB). |
| Count chess.com brilliant moves | `countBrilliants` | on/off | off | Best effort, see below. |
| Brilliant check wait | `brilliantWaitSec` | 1-15 s | 4 | Wait after the game ends before looking for the popup. |

- **Sacrifices** come from AggroChess's own flag (the `sacrifice` field it returns with each move). A flagged move is counted only when the board confirms it as the bot's ply: when the extension executes a move it remembers (position, move, flag); when the finished move list contains that exact move from that exact position by your colour, the flag is attached (also when the move was part of a reconstructed gap). A move that never landed, a manual move and the opponent's moves are never counted. The flag carries no piece type, so the **sacrificed piece type is the type of the piece that moved** (a king move has no toggle and is not counted).
- **Only AggroChess has the flag.** A game with no AggroChess ply has sacrifice count **unknown**: stored as `null` and shown `n/a`, never 0. The threshold rule cannot trigger on it; only **Save every game** or **Save current game now** saves such a game. A move played because it was the only legal move does not count as an AggroChess ply.
- **When a game is saved:** once, when the game ends (checkmate or stalemate from the position, or chess.com's result dialog), if the rules above say so. A new game that starts without the old one having been seen to end saves the old one with result `*` if the rules say so. **A game still in progress when the tab is closed or reloaded is not saved** (no recovery).
- **Stored** in `storage.local`, since 2.0.4 one key per game (`game:<id>`) plus the index `savedGameIds` (ids, newest first), written by the background page one save at a time for all tabs (2.0.3: the whole list under `savedGames`, rewritten by the tab on every save). The 2.0.3 list is moved over once, at the first start of 2.0.4: every game is written under its key, the copy is read back, and only then is `savedGames` removed (a migration that is interrupted is done again at the next start; nothing is lost or duplicated). The panel re-reads the list only while **Game saving** is open. Each record: id, date, result, sacrifice count (or null), brilliant counts (mine / opponent, or null), opponent name, engine, PGN. A game is saved at most once (stable id; "Save current game now" followed by the automatic save replaces the entry). **Reset settings does not delete saved games, and saved games are not part of the settings export.**
- **PGN headers:** Event `chess.com computer game`, Site `chess.com`, Date, Round (`-`), White, Black (names read from the page if possible, otherwise `You` / `Bot`), Result (checkmate `1-0`/`0-1`, stalemate `1/2-1/2`, anything else `*` because the result dialog is not read), `ChessVisionSacrifices`, `ChessVisionBrilliants` (each omitted when unknown), `Engine` (engine of the most recent bot ply), `ChessVisionReconstructedPlies` (only when moves were reconstructed), `ChessVisionIncomplete` (only when the PGN had to stop early), and `SetUp`/`FEN` when the recording did not start from the standard position (including recording that began mid-game).
- **Panel (Game saving):** saved games list (date, result, sacrifices, brilliants; opponent brilliants as tooltip) with **Download .pgn** and **Copy PGN** per game, **Download all as one .pgn**, **Clear saved games** (asks to click again), **Save current game now**. Downloads use a Blob and a download link created in the page, so no permission is needed; if the browser does not start the download, use **Copy PGN**.
- **Brilliant moves (best effort, untested on the real site):** after the game ends and the wait, the page is searched for chess.com's post-game popup. Layer a reads text / alt / title / aria-label containing "Brilliant" with an adjacent number per side; layer b counts classification icons whose URL, file name or class contains "brilliant" per side. Every selector, word and hint is a *candidate* in one block at the top of `brilliant.js`; what each layer found is written to the debug log (console). If the popup is not found or nothing can be read the value is `null` / `n/a`, never 0. The lookup runs in the background of the normal flow and the game is saved when it finishes. Layer c: icons that layers a/b cannot name by file or class are downloaded by the background page, drawn on a canvas, and their dominant colour is compared with brilliant teal (about `#1baca6`, tolerance 70; a candidate, edit it in `brilliant.js`). It runs only for a side still unknown after a and b, with at most 30 images. This needs a **new host permission**, `*://*.chesscomfiles.com/*`, because chess.com's icons are normally served from that image domain (my assumption, not verified); the background only downloads https images from `chess.com` / `chesscomfiles.com`, up to 300 KB, without cookies. If the icons live on another domain, change the permission in `manifest.json` and the host check in `fetchImage` in `background.js`.

### Human-like play (`humanize`, default on)

The section switch turns the whole block on or off. With it off, delays are uniform between min and max, clicks land on the exact centre of the squares, the cursor does not move, and moves are made with two clicks (the behaviour of version 1.2.0).

| Control | Key | Default | What it does |
| --- | --- | --- | --- |
| Delay: Natural / Uniform | `delayStyle` | `natural` | **Uniform** picks evenly between min and max. **Natural** uses a right-skewed distribution: most moves take a typical time, some take longer, and positions with more legal moves take longer on average. It stays inside min-max, except for pauses (below). |
| Rare long pauses | `hesitation` | on | In Natural mode, about 4% of moves wait 1.4-2.2x the max delay, as if the player stopped to think. These can exceed Max delay by design. |
| Curved cursor path | `mouseMove` | on | Sends `pointermove`/`mousemove` events along a curved, eased path with small jitter, and occasionally a small overshoot. Total travel time is about 160-520 ms depending on distance. |
| Off-centre clicks | `clickOffset` | on | Clicks a random point inside the square (centre-weighted, up to about +/-32% of the square) instead of its exact centre. |
| Input: Click / Drag / Mixed | `inputMode` | `click` | **Click** selects the piece, then the target square. **Drag** presses on the piece, moves, and releases on the target. **Mixed** drags about 35% of the time. If a drag does not register, ChessVision switches to clicks automatically (see [Input fallback](#input-fallback)). |
| Imperfection | `imperfection` | 0% | Per move, the chance of playing a near-best alternative instead of the best move. **Stockfish only.** See below. |

**Imperfection.** When above 0, Stockfish searches 3 lines (MultiPV 3). With the given probability it picks one of the other lines whose evaluation is within 60 centipawns of the best. It never deviates when the best line is a forced mate, and never replaces a best move that qualifies as a quick reply. It is not applied to quick looks. Because it searches three lines, it is a little slower. AggroChess does not support it.

### Quick replies (`quickReplies`, default on)

People play obvious moves fast. When the position makes a move obvious, ChessVision answers quickly instead of waiting out the normal delay.

| Control | Key | Default | A move qualifies when... |
| --- | --- | --- | --- |
| Only legal move | `quickOnlyMove` | on | You have exactly one legal move. The engine is skipped entirely. |
| Recapture | `quickRecapture` | on | The opponent's last move was a capture, and the chosen move captures on the square they captured on. |
| Promotion and pawn runs | `quickPromotion` | on | The move is a promotion (including capture-promotions), **or** it pushes a passed pawn to within two squares of promotion in an endgame with a clear road ahead. |
| Mate in one | `quickMate` | on | The chosen move checkmates. |
| Quick min / max delay | `quickMinDelay`, `quickMaxDelay` | 80 / 300 ms | Pause before a quick reply (range 0-1000 / 0-1500 ms; 40 was the floor before 2.0.5). |
| Quick think time | `quickThinkMs` | 300 ms | AggroChess budget for a move that looks obvious (100-2000 ms). Stockfish uses depth 8 or the configured depth, whichever is lower. Since 2.0.0, when the quick look was not obvious, its time is taken off the full AggroChess think (floor 100 ms). |
| Fast reply on ponder hit | `ponderHitFast` | on | **2.0.0.** A reply prepared while the opponent thought (`ponder hit`) is played with the quick delay and the faster hand. It is not a quick category (the status keeps `· ponder hit`, the recorder is unaffected). Off = the normal delay (1.8.0). |

Definitions used above:

- **Endgame:** at most 6 pieces on the board in total that are neither pawns nor kings (both sides together). Set by `ENDGAME_MAX_PIECES` in `humanize.js`.
- **Passed pawn run:** a pawn with no enemy pawn ahead of it on its own file or the two neighbouring files, moving to the 6th or 7th rank (White) or 3rd or 2nd rank (Black), with every square in front of it empty.

How it works:

1. A built-in rules engine (`chessmini.js`) lists your legal moves. If one is forced, it is played at once.
2. If any legal move *could* qualify, the engine is asked with the reduced quick budget.
3. If its move qualifies, ChessVision waits only the quick delay and uses a faster hand (cursor about 2.2x faster, shorter pauses).
4. If it does not qualify, the reduced-budget answer is thrown away, the engine is asked again with the full budget, and the normal delay applies. Only moves that pass the check are ever played on the reduced budget.


### Watchdog (`watchdogMs`, default 1000 ms, range 200-5000)

Every `watchdogMs` milliseconds the extension re-reads the board and decides whether it is your turn, regardless of whether chess.com's page told it anything changed. This fixes the case where the panel sat on *WFO* (waiting for opponent) after the opponent had already moved and only woke up when you touched a piece.

- Lower values recover faster and use a little more CPU. Higher values are lighter but can leave you waiting up to that long after a missed update.
- The check is idempotent: when nothing changed it does nothing.
- The 1-second board re-attach timer (it follows chess.com replacing the board element) is separate and fixed. Since 2.0.4 it searches the document only every 5th second while the board it found is still in the page (`CV.ATTACH_LAZY`).
- **2.0.4: a quiet tick costs one board read.** Each tick reads the board once and compares it with the board the last check used; when nothing changed and nothing is pending (no move in progress, no re-check, no move-confirmation timer) the tick ends there. A changed board gets the stable read as before. Every 5 s (`CV.WATCHDOG_FORCE_MS`) a full check runs anyway, because a resignation or a timeout shows a result dialog without changing the board; only that check also searches the page for the dialog with the slower `[class*="game-over-modal"]` selector (the plain `.game-over-modal-container` is checked every time). So the result of a game that ends without a board change is seen within about 5 s. `CV.WATCHDOG_SKIP_UNCHANGED = false` restores 2.0.3 (every tick a stable read, a check and the dialog query).
- **2.0.4: board changes are filtered.** Only a change that can alter a board read schedules the stable read: a piece or a highlight changed, added or removed (also one that just lost its `piece` / `highlight` class), or the board's own class (flipped). Hover squares, arrows, coordinates, drag ghosts and the board's reaction to our own cursor glide no longer cost a double read. chess.com's real markup is unverified; the watchdog catches anything the filter misses within a tick. `CV.MUTATION_FILTER = false` restores 2.0.3.
- **Read board after a change** (`boardDebounceMs`, 0-300 ms, step 10, default 40 since 2.0.2, 80 in 2.0.0). A change on the board is not read at once: after this pause the board is read **twice**, one animation frame + 20 ms apart, and the move is processed only when both reads agree (otherwise it tries again, at most 10 times in a row, then goes on anyway). This matters because the tracker treats "more pieces than before" as a new game: a read taken while chess.com is half-way through an update followed by a full one could clear the engine hash and restart the recording. 250 = the 1.8.0 timing (the double read stays). Copy debug info counts `state.unstableReads`. Since 2.0.2 the watchdog's read is a stable read too (constant `CV.WATCHDOG_STABLE_READ`, false = the 2.0.0 direct read). Measured in the jsdom harness (`tests/smoke-board.js`, 4 games x 8 moves per row): no history gap and no ponder miss at 80, 40 or 20 ms with one- and two-step board updates (15 and 30 ms apart); the median time from the bot's update to our first click (pause included) 375 / 296 / 316 ms (one step) and 405 / 355 / 325 ms (two steps). With the watchdog every 200 ms and two-step updates, the direct watchdog read gave 3 gaps and 3 ponder misses in 32 moves, the stable read none.

Other recovery measures in the same area:

- A change that arrives while a move is being made is remembered and re-checked as soon as the move finishes (it used to be dropped).
- A move attempt stuck for more than 45 s (for example a hung engine) is abandoned, and a late answer from it is ignored.
- If a move does not register, it is retried up to 3 times, then the panel says `move not registering`.
- If the engine returns nothing, it retries up to 3 times.

### Input fallback

Drag moves are sent as synthetic mouse events and a site may ignore them. When a drag move is still not on the board after about 1.8 s, ChessVision retries that move with two clicks and keeps using clicks until you change **Input** or **Human-like play** (or reload the tab). The status line then ends with `click fallback`. Retries stay limited to 3 attempts per position.

### Game over and new games

- **Checkmate and stalemate** are detected from the position itself, on either side. The status shows `game over: checkmate - you won` / `- you lost` or `game over: stalemate`, and nothing is played.
- **Other endings** (resignation, time, agreed draw) cannot be seen from the board. ChessVision also looks for chess.com's result dialog (`.game-over-modal-container` or any class containing `game-over-modal`) and stops while it is visible. This selector is a best guess and has not been checked on the live site.
- **New game:** when the untouched start position appears (no last-move highlight; this also covers the position returning to the start), or the piece count rises and no earlier position of the game matches, per-game memory (castling rights, history, retry counters, recapture tracking) is cleared and AggroChess's hash is cleared.
- **Takeback / undo:** if the board returns to an earlier position of the game, the history and the recording are cut back to it. This is not a new game and does not clear AggroChess's hash.
- ChessVision never starts, accepts or rematches a game for you.

### Constants (`settings.js`)

Behaviour that has no panel setting is switched by constants at the top level of `settings.js` (`CV.*`). Since 2.0.4 every speed / efficiency change has one; `false` restores 2.0.3. (Older ones: `CV.AGGRO_DELAY_MATCH`, `CV.WATCHDOG_STABLE_READ`, `CV.AGGRO_PONDER_RECYCLE`, `CV.AGGRO_INTERRUPT`, `CV.PONDER_SETTLE`, `CV.SF_CLAIM_STOPPING`, see the changelog.)

| Constant | Default | What it does (2.0.4) |
| --- | --- | --- |
| `WATCHDOG_SKIP_UNCHANGED` | true | A watchdog tick with an unchanged board ends after one read (A1). |
| `WATCHDOG_FORCE_MS` | 5000 | A full check at least this often, also when nothing changed (A1). |
| `ATTACH_LAZY`, `ATTACH_FULL_EVERY` | true, 5 | The re-attach timer searches the document every 5th second while its board is in the page (A1). |
| `STABLE_READ_REUSE` | true | `check()` uses the stable read's second read (A2). |
| `LAZY_ENGINES` | true | Engines start on first use and stop when idle (B1). |
| `ENGINE_IDLE_MS` | 600000 | Idle time (no request, no chess.com tab connected) after which the engines are shut down (B1). |
| `SETTINGS_FEWER_WRITES` | true | Sliders store on release; the storage echo of a tab's own write is ignored; the panel is re-placed only when its position changed (C1). |
| `MUTATION_FILTER` | true | Only board mutations that can change a read schedule one (A3). |
| `IDLE_STATUS_PUSH` | true | The ponder status is pushed on the tab's port instead of polled (A4). |
| `PONDER_RELEASE_ON_DISCONNECT` | true | The last tab gone: the ponder job and spares are released (B2). |
| `HIDDEN_NO_STEP_WAIT` | true | No per-step cursor waits while the tab is hidden (D1). |
| `CHEAP_HIT_TEST` | true | `elementFromPoint` first; the board's rect once per move (D2). |
| `DOM_CACHE`, `DOM_CACHE_RESCAN_MS` | true, 30000 | Clock / increment / name elements cached while valid; both clocks in one scan (D3). |
| `TRACKER_FAST_MATCH` | true | The tracker tries only moves from changed squares (E1). |
| `CHESS_EARLY_EXIT` | true | `gameState` / `isMate` stop at the first legal move (E2). |
| `REPLAY_CACHE` | true | Ponder jobs replay only the plies since the last job (E2). |
| `TRACKER_COUNTERS` | true | Checks read the tracker's counters / history without `info()` (E3). |

The one-way move of the saved games to one key per game (C2) has no constant.

2.0.6 constants (`false` / `0` restores 2.0.5):

| Constant | Default | What it does (2.0.6) |
| --- | --- | --- |
| `SF_THREADED_RSIMD` | true | The relaxed-SIMD threaded build is tried before the npm threaded build (C). |
| `SF_MAIN_WAIT_STOP_MS` | 0 | On a `late` / `miss` the main `go` waits up to this long for the stopped ponder workers' `readyok` (A3). Measured: no gain, so 0 = 2.0.5. |
| `PONDER_STATS` | true | **Temporary** ponder-stats recorder (D), see *Temporary: ponder stats*. |

2.0.7 constants (`CV.AGGRO_MT = false` restores 2.0.6 exactly):

| Constant | Default | What it does (2.0.7) |
| --- | --- | --- |
| `AGGRO_MT` | true | The threaded AggroChess engine may be used (needs SharedArrayBuffer and SIMD, and `aggroThreads` > 1 or shared-hash pondering). `false` = 2.0.6: it is never loaded, separate ponder workers (tested in `background-sim`: the same moves, timings and worker commands as the 2.0.6 background page). |
| `AGGRO_SHARED_PONDER` | true | With the threaded engine running, the AggroChess ponder workers are instances on its memory and table (Part 2). Chosen from `tests/bench-aggro-shared.js` (changelog). |
| `AGGRO_MT_HARVEST` | true | `late` with shared pondering: the stopped ponder search on exactly the move played is used when it reached `AGGRO_PARTIAL_MIN_DEPTH` (as with JSPI since 2.0.2); `false` = the main search always starts (on the table the ponder search filled). |
| `AGGRO_MT_SCAN_PRIVATE_MB` | 0 | Ranking scans of shared-hash pondering on a private table of this many MB per instance (0 = the shared table). |
| `AGGRO_SLOT_STACK_MB` | 2 | Stack of every slot but the main one (the main one has the linker's stack: 2 MiB in the threaded build since 2.0.9, 16 MiB in the others). Measured high-water mark: 217 KB of 2 MiB (2.0.9 changelog, H). 2.0.7-2.0.8: 16. |
| `AGGRO_MT_SLOT0_PONDER` | true | **2.0.9.** With the Layout v2 threaded engine and shared-hash pondering, slot 0 (the main search with all its Lazy SMP helpers) ponders the predicted reply; the separate ponder slots rank and search the other replies, at most `CV.aggroBackupPonderCap` of them (2 on up to 4 cores, else 3). `false` = 2.0.8's pondering. |
| `AGGRO_MT_MAX_MEMORY_MB` | [2048, 1024, 512] | Shared-memory maxima to try, largest first; the largest that fits the configuration (`CV.aggroMtMemoryPlan`) and that the browser grants is used. |
| `AGGRO_MT_HELPER_PARK_MS`, `AGGRO_MT_RETIRE_MS` | 5000, 2000 | A helper that has not parked, or a stopped instance that has not answered, within this long shuts the whole engine down (fallback to 2.0.6). |

### Tools & backup

The **Tools & backup** section of the panel has five buttons:

| Button | What it does |
| --- | --- |
| Export settings | Copies your settings to the clipboard as JSON (`{"type": "chessvision-settings", "version": 1, "settings": {...}}`). If the browser blocks the clipboard, the text is shown in the box below the buttons so you can copy it by hand. |
| Import settings | Opens a box; paste an export and press **Apply**. Unknown keys are ignored and numbers are clamped to their valid range. |
| Clear engine memory | Clears AggroChess's hash and sends `ucinewgame` to Stockfish. |
| Copy debug info | Copies a JSON report: version, browser, page path, whether the page is allowed, all settings, internal state (busy, attempts, input fallback), history (length, halfmove clock, repetition count, history resets), the last clock reading, AggroChess ponder / verify counters and board state (size, flipped, piece and highlight counts, FEN, side to move, game state). It contains no page text, cookies or account data. Paste it into an issue when something misbehaves. |
| Reset settings | Restores every setting to its default, including turning Auto-play off. The panel's position and open/closed state are kept. |

Export and import skip **Auto-play** (so importing can never start play) and the panel position and open/closed state, which are per device. Saved games are not part of the export.

### Temporary: ponder stats

**2.0.6, temporary** (`CV.PONDER_STATS`, default on in 2.0.6). A recorder that collects the ponder results per ponder-worker count over many games, so the owner can pick the worker count from data. It never changes what the engines search or play (`tests/background-sim.test.js` plays the same simulated game with it on and off: same moves, same speed, the same commands to the main worker; only the storage writes differ).

**What is recorded.** One record per ponder decision of our turn (only while pondering is on): `hit`, `late`, `miss`, `none` (no ponder job for this position, e.g. the first move) and `skipped` (the only legal move, played without asking the engine). Each record has:
- the **run**: engine, effective ponder workers, the worker setting, effective main threads, `*PonderMs`, `ponderMaxMs` (0 = Keep pondering off), ponder hash, main hash, search mode, the engine build in use (file name); records with any difference in these are separate rows;
- the **game** number (counted by the recorder, +1 at every new game) and the game's clock in seconds (the first one readable, `-` when no clock was read);
- the **decision**, whether a `late` reply was harvested (played) and its depth, the reply depth on a hit, the main-search depth on a `late` / `miss` / `none`;
- **oppThinkMs**: our move seen on the board -> the opponent's move seen (what `late` depends on); **leadMs**: the ponder job's start -> the opponent's move; **rank** of the opponent's move in the job's ranked list (0 = first; empty when there was no list; Stockfish ranks 8-14 MultiPV lines, the moves after them are in legal-move order); **latencyMs**: the opponent's move seen -> our move seen on the board (what a faster setting should improve);
- **kills**: ponder workers terminated since the previous record, by reason (`background.stockfish.kills`; `aggro killed` = busy AggroChess workers terminated).

**Storage.** `storage.local`, an index under `ponderStats` and one key per game (`ponderStats:g<n>`), format 1. Written at a game end and at most every 10 s, never per move; a write carries the index and the games that changed only (one key for everything would rewrite up to 5 MB, and send it to every chess.com tab in `storage.onChanged`, every 10 s). Finished games leave the background's memory once written. At most 60 000 records or 5 MB: the oldest whole games are dropped first and counted in the file's header. The data survives an extension reload and a browser restart until **Reset stats**; the page's settings listener ignores these keys.

**The panel.** *Tools & backup › Ponder stats (temporary)*: **Download stats** (one file, `chessvision-ponder-stats-<date>.txt`, `text/plain`; if the download fails it is copied instead), **Copy summary** (the summary table only), **Reset stats** (click twice to confirm). The line under the buttons shows records, games and the worker count in effect now.

**The file** (one text file, every run): a header (version, export time, user agent, `hardwareConcurrency`, records, games, dropped); the **summary** table, one row per run sorted by engine then workers, first column the worker count (games, attempts = hit + late + miss, hits, late, misses, none, skipped, hit / late / miss % of attempts, late harvested, median and p90 of the opponent's think time and of our latency, median hit depth, kills); **hit rate by opponent think time** per run, in buckets `<0.5 s`, `0.5-1 s`, `1-2 s`, `2-4 s`, `>4 s` (the fair comparison between worker counts: a faster opponent leaves less time); then one section per run, `=== workers: N (run R, engine ..., setting ..., threads ..., ponderMs ..., ponderMaxMs ..., ponderHash ..., mainHash ..., mode ..., build ...) ===`, with a CSV block: `game,clockSec,ply,decision,lateHarvested,harvestDepth,hitDepth,mainDepth,oppThinkMs,leadMs,rank,latencyMs,kills,at` (kills as `reason=n;reason=n`, `at` in ISO time). `CV.ponderStatsParse` (`ponderstats.js`) reads the sections back (tested as a round trip).

**Removing it.** Delete `ponderstats.js` and `tests/ponder-stats.test.js`, remove `ponderstats.js` from `background.scripts` in `manifest.json`, and in every `.js` file delete each block from a line containing `PONDER_STATS (temporary) begin` to the line containing `PONDER_STATS (temporary) end`, and every other line containing `PONDER_STATS (temporary)` (`background.js`, `content.js`, `overlay.js`, `settings.js`, `tests/background-sim.test.js`, `tests/settings.test.js`, `tests/smoke-board.js`). Checked in 2.0.6: a copy of the tree stripped exactly this way passes `node --check` and every test. Then delete the stored keys once (Reset stats before the update, or `browser.storage.local.remove` of `ponderStats` and `ponderStats:g*` from the background console).

---

## How it works

```
chess.com page                         extension
-------------------------------        -------------------------------------
wc-chess-board DOM  --read-->  content.js  --sendMessage-->  background.js
 (.piece, .highlight)           |  builds FEN                   |  Stockfish worker (wasm)
                                |  decides turn                 |  AggroChess worker (wasm)
                                |  quick-reply logic            |
 clicks / drags  <--events--    |  executes the move  <--uci--  |
                             overlay.js (panel UI)
```

### Files

| File | Role |
| --- | --- |
| `manifest.json` | Manifest V2. Loads the content scripts below (settings, chessmini, humanize, boardstate, clock, pgn, brilliant, recorder, overlay, content), in order, on chess.com. The background page loads `settings.js`, `chessmini.js`, `ponderstats.js` (2.0.6, temporary) and `background.js`. |
| `ponderstats.js` | **2.0.6, temporary.** The ponder-stats recorder's pure functions: records, trim, merge, summary, the export file and its parser (see *Temporary: ponder stats*). |
| `settings.js` | Defaults, limits and validation for every setting, plus the parser and matcher for `allowed-pages.txt`. Shared by the page scripts and the popup. |
| `allowed-pages.txt` | Plain-text list of pages where auto-play is allowed. |
| `chessmini.js` | Small rules engine: FEN parsing, legal moves, make-move, check, mate and stalemate. Used to recognise obvious moves and finished games; it never chooses moves, but the recorder uses it to reconstruct missed moves. |
| `humanize.js` | Quick-reply classification, delay distribution, cursor paths, input-method choice. No DOM access. |
| `boardstate.js` | Pure board logic: grid to FEN, last-move highlights, castling rights, and the history tracker (move reconstruction, takeback, new game, halfmove / fullmove, repetition count) with its events. |
| `clock.js` | Pure: clock text parsing and the AggroChess clock budget (`soft` / `hard`). |
| `pgn.js` | Pure: SAN (disambiguation, check / mate, promotion), plain PGN assembly, sacrifice counting, auto-save rule, saved-game list merging. |
| `recorder.js` | Keeps every board position that was seen, rebuilds the move list from them when a game is built (missed moves are reconstructed by a legal-move search, using all later positions as context) and builds the saved record. |
| `brilliant.js` | Best-effort brilliant-move count from chess.com's post-game popup; all selector candidates in one block at the top. |
| `overlay.js` | The on-page panel, in a Shadow DOM so chess.com's CSS cannot affect it. Includes the Tools & backup section. |
| `content.js` | Reads the board (DOM only), calls the pure modules, decides when to move, runs the watchdog, detects game over, reads clock and names, performs the move with pointer events (the panel is ignored when picking the target of a synthetic event), saves games, builds the debug report. |
| `background.js` | Hosts the two engines and answers `analyze` requests. Implements Stockfish MultiPV and imperfection, runs AggroChess in a main worker plus a pool of 1-7 killable ponder workers (start timeout, think timeout, error cooldown; failures reach the panel as `AggroChess: ...`). It compiles the AggroChess `.wasm` once (the SIMD build when the browser validates SIMD, else the plain one) and posts the compiled module to every worker. Also serves the text of `allowed-pages.txt` to the page scripts. |
| `engine/sf-worker.js` | Small wrapper worker for the **unmodified** Stockfish loader: it receives the compiled `.wasm` Module from `background.js` and lets the loader's own `instantiateStreaming` step use it instead of fetching and compiling again (verified in Node with the real loader in a browser-like vm; the direct path stays as the fallback). GPL-3.0, written for ChessVision. |
| `engine/stockfish-19-lite.js` + `.wasm` | The **threaded** lite build from the same npm package, byte-identical (and reproduced from source by `tools/build-stockfish.sh` since 2.0.6), used only for `sfThreads` > 1 when the SharedArrayBuffer test passes. |
| `engine/stockfish-19-lite-rsimd.js` + `.wasm` | **2.0.6.** The same threaded build with WebAssembly relaxed SIMD (`tools/build-stockfish.sh`), tried first for `sfThreads` > 1 where the relaxed probe validates; any failure falls back to the npm threaded build. |
| `popup.html`, `popup.js` | Toolbar popup with the Auto-play switch. |
| `LICENSE` | GNU GPL v3. |
| `.github/workflows/tests.yml` | GitHub Action that syntax-checks the scripts and runs the unit tests on every push and pull request. |
| `engine/` | Engine binaries and workers. `stockfish-19-lite-single.js` + `stockfish-19-lite-single.wasm` (Stockfish.js 19, WebAssembly, lite net, single thread; the file name is the constant `SF_FILE` at the top of the Stockfish section of `background.js`), `stockfish-19-asm.js` (asm.js fallback, used only if the wasm engine fails to start), `aggrochess.wasm` and `aggrochess-simd.wasm` (AggroChess 4.6.1; the same engine built without and with simd128), `aggro-worker.js` (all GPL-3.0). The AggroChess source is in `engine-src/aggrochess/` (2.0.2, see Development). Sources, build commands and sha256 of the binaries: `engine/NOTICE.txt`. |
| `chessvision-project-summary.md` | Project context for the next person or model; kept in the zip and updated with every change. |
| `tests/` | Node unit tests, and `bench-aggro.js`, `bench-stockfish.js` + `bench-stockfish-sims.js` (benchmarks, not part of the test run). |

### Reading the position

The extension has no access to chess.com's game state, so it builds a FEN from the page:

- **Pieces:** every `.piece` element's classes (`wp`, `bk`, ... and `square-FR`).
- **Side to move:** the colour of the piece on the highlighted last-move square, then the opposite colour. If nothing is highlighted, White.
- **En passant:** inferred from a highlighted two-square pawn push.
- **Castling rights:** inferred from whether kings and rooks are still on their home squares; reset when a new game is detected.
- **Move counters:** the halfmove clock (reset by a pawn move or capture) and the fullmove number come from the history tracker (below). A game recorded from mid-game starts counting at 0 / 1.
- **History:** every board read on an allowed page (also with Auto-play off) is shown to the tracker in `boardstate.js`, which reconstructs the move between two observed positions by trying each legal move; if a move was missed it tries every two-move sequence; if that is still ambiguous it reports a gap and restarts the history from the current position (counted as `historyResets`). Stockfish gets `position fen <startFen> moves ...` and AggroChess gets the same start and moves, so both see repetitions and the 50-move rule; if the history does not end at the current position the bare FEN is sent as before. A probe of `aggrochess.wasm` showed that its rules honour threefold repetition and the 50-move rule from the move list (status 5 and 3); whether its search steers around draws was not shown by the probe.
- **Your colour:** Black if the board element has the `flipped` class, otherwise White.

### Allowed pages

Auto-play only runs on pages matched by `allowed-pages.txt`, a plain-text file in the extension folder:

```
# comment
chess.com/play/computer
chess.com/game/computer
*.example.com/bots
```

- One entry per line. Blank lines and lines starting with `#` are ignored; `#` after a space ends the line's entry.
- Entries are compared with the page address **without** `https://`, `www.`, query string and fragment, case-insensitively. A pasted full URL such as `https://www.chess.com/play/computer/` works; it is normalised.
- An entry matches that page **and everything below it**: `chess.com/play/computer` matches `chess.com/play/computer/Nelson` but not `chess.com/play/computerx`, and not `chess.com.evil.com/play/computer`.
- `*` matches any text. `*.chess.com/play/computer` matches subdomains but not the bare `chess.com`; list both if you want both.
- The match is re-evaluated on every board check, because chess.com navigates without reloading the page.
- A missing, empty or unreadable file means nothing is allowed.
- After editing: reload the add-on at `about:debugging`, then refresh the tab. The file is read once per browser session by the background script.

The status line shows `paused - this page is not in allowed-pages.txt` on any page that does not match.

---

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| Panel is not visible | Reload the chess.com tab after loading the add-on. Make sure the add-on is listed at `about:debugging`. |
| `paused - this page is not in allowed-pages.txt` | The page is not matched by any entry. Open a bot game, or check the entries and reload the add-on after editing the file. |
| `loading page list...` stays on screen | The background script could not read `allowed-pages.txt`; reload the add-on and check the console. |
| `no board found` | The board element was not found; chess.com may have changed its markup. |
| Stays on `WFO` | Lower the watchdog interval. If it still happens, open the console (F12) and look for `[ChessVision]` lines; check that the last-move highlight is on the board. |
| `move not registering` | The clicks were ignored. Try Input: Click, switch off Curved cursor path, or reload the tab. Then use **Copy debug info** and check `board.fen`, `board.turn` and `state`. |
| Status ends with `click fallback` | A drag did not register, so clicks are being used. Change Input to reset it. |
| `game over` but the game is still running | The result-dialog check matched something else on the page. Report it with **Copy debug info**; the selector is in `gameOverFor()` in `content.js`. |
| Moves look wrong for castling or en passant | Rights are inferred from the page; a position loaded mid-game can differ from the real one. |
| Slow replies with Stockfish | Lower the depth, or set **Stockfish max think time** to cap the time per move. Stockfish normally runs as WebAssembly (`engine/stockfish-19-lite-single.js` + `.wasm`); if it failed to start, the much slower asm.js engine is used instead. The background console (`about:debugging` > Inspect) shows `[ChessVision] Stockfish active: ...` and, after a failed start, `falling back to engine/stockfish-19-asm.js`. |
| Console is noisy | Set `DEBUG = false` at the top of `content.js`. |

---

## Development

```
for t in tests/*.test.js; do node "$t" || exit 1; done     # all tests (plain Node, node:assert, no dependencies)
node tests/ponder.test.js               # ponder state: keys, hit / miss / late, lead time, no-downgrade, runningMeta, PV seed, deepening planner, late-wait rule, fast reply
node tests/search-mode.test.js          # sfShouldStop truth table, hard cap, AggroChess budget (pause, clock, quick-look accounting), PV parsing
node tests/boardstate-signature.test.js # BS.signature for the stable read
node tests/settings.test.js             # 2.0.0 keys: sanitize, export / import round trip, the 1.8.0 values
node tests/background-sim.test.js       # the real background.js with fake workers: delay / depth / clock mode, early ponder -> hit, discarded move -> miss, PV seed, deepening passes, late wait, main warm-up
node tests/engine-signature.test.js     # 2.0.2: both AggroChess builds still search exactly like 4.6.1 (depth-8 bench signature; since 2.0.10 the pinned search of the B50 net, 98 702 nodes); small budgets; 2.0.6: both threaded Stockfish builds at Threads 1 = the depth-14 signature
node tests/notice.test.js               # 2.0.3: every file in engine/ has its sha256 in engine/NOTICE.txt
node tests/ponder-pool.test.js          # 2.0.2: recycled / interruptible AggroChess ponder workers (fake workers)
node tests/aggro-worker.test.js         # 2.0.2: engine/aggro-worker.js with the real engine in a vm (queue, floor, stop of a queued request)
node tests/sf-wrapper.test.js           # 2.0.2: both Stockfish builds start through sf-worker.js with a shared Module (real engines)
node tests/mutation-filter.test.js      # 2.0.4: the board MutationObserver filter on synthetic records
node tests/saved-games.test.js          # 2.0.4: saved games per key (= mergeSaved's rules), background save / list / clear, the migration (also interrupted)
node tests/clock-select.test.js         # 2.0.4: clock / name selection = the 2.0.3 rules
node tests/tracker-match.test.js        # 2.0.4: the fast gap matcher = the 2.0.3 one (32 000 random cases); counters() / history()
node tests/perft.test.js                # 2.0.4: perft, legalMoves identical to 2.0.3 (fingerprint), hasLegalMove, the replay cache
node tests/ponder-stats.test.js         # 2.0.6 (temporary): the ponder-stats recorder: grouping, buckets, median / p90, trim, merge, the file round trip
node tests/aggro-options.test.js        # 2.0.8: set_option / get_option / reset_options on all three builds: defaults, clamps, deep switch, signature after reset, developer knobs
for f in *.js engine/sf-worker.js engine/aggro-worker.js; do node --check "$f"; done
```

The 1.8.0 zip did not contain the `tests/` folder its notes mention (`perft`, `humanize`, `allowlist`, `stockfish`, `stockfish-pool`, `recorder`, ... and `bench-stockfish.js`, `bench-aggro.js`); the folder was recreated in 2.0.0 with the tests above. `tests/_load.js` loads the modules the way the extension does, `tests/_fakebg.js` is the fake-worker harness.

No build step. Edit the files and reload the add-on from `about:debugging`.

**Packaging (2.0.4):** `tools/package.sh` writes `dist/chessvision-<version>.zip` with the runtime files only: `manifest.json`, every script it lists, `popup.html` and the scripts it loads, `engine/` (with `NOTICE.txt`), `LICENSE` and `allowed-pages.txt` (added by its path; the script never reads it). `tools/package.sh --lean` also leaves out `engine/stockfish-19-asm.js` (the asm.js fallback; Firefox always has WebAssembly). 2.0.4 lean also left out the threaded build; **since 2.0.6 lean keeps both threaded builds** (`engine/stockfish-19-lite.js/.wasm`, `engine/stockfish-19-lite-rsimd.js/.wasm`): release Firefox has no SharedArrayBuffer in extension pages, but Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled` runs them (owner-verified on Android, 2.0.5). Without them `background.js` keeps the single-thread engine (tested in `background-sim`). After zipping it unpacks the zip into a temporary directory and checks every path the manifest lists, the popup's scripts and every engine file `background.js` names (with each Stockfish loader's `.wasm`), then prints the size: 2.0.6 7.53 MB default (31 files), 6.12 MB lean (30 files); 2.0.4: 6.39 / 3.85 MB. The repository keeps every file, so the 2.0.2 fallback rules hold for the default package.

```
node tests/bench-delay-mode.js [--only delay|warm] [--json]     # 2.0.0: real Stockfish loader under Node (child_process)
```

The older benchmark text below (`bench-stockfish.js`, `bench-aggro.js`) describes scripts that are not in this repository.

The benchmark (plain Node, `worker_threads`, a few minutes) reports instantiate time, the lazy-init cost of a cold first search, depth at 150 / 500 / 1500 ms on 5 fixed positions (cold first search vs warmed-up), depth with 1 / 2 / 3 concurrent instances, a check that a warmed-up instance answers exactly like a cold one, and how often the engine polls the clock. `--wasm engine/aggrochess-simd.wasm` measures the SIMD build.

**Rebuilding the engine binaries** (not needed to use the extension). Since 2.0.2 the AggroChess source is in the repository (`engine-src/aggrochess/`: AggroChess v4.6.1, the web wrapper and ChessVision's changes, see its README) and one command rebuilds both binaries with the pinned toolchain (Rust 1.100.0, `cargo --locked`, `opt-level = 3`, fat LTO, `codegen-units = 1`, `panic = "abort"`):

```
tools/build-aggrochess.sh                       # engine/aggrochess.wasm and engine/aggrochess-simd.wasm (+simd128)
node tests/engine-signature.test.js             # the search must be unchanged (depth-8 signature, both builds)
node tests/bench-engines.js --diff OLD NEW      # two builds answer identically under a deterministic clock
node tests/bench-engines.js [--sig12]           # signature, nodes per second, depth at think(100/300/1000), start-up
node tests/bench-engines.js --stockfish        # Stockfish: depth-14 signature, nodes per second, depth at soft 300/800, start ms
tools/build-stockfish.sh [--only single|threaded]   # Stockfish 19 lite single + threaded: plain (reproduce the shipped files) + relaxed SIMD
node tests/bench-threads.js [--only nps|load|hash|mem|stopwait]   # 2.0.6: headless Chromium, COOP/COEP page: threaded builds, hash, the stop overlap
node tests/bench-ponder-rank.js                 # how often the AggroChess ranking pass puts the opponent's move in its top k
node tests/bench-delay-mode.js --only hit       # depth of a Stockfish ponder hit with and without the top-up
node tests/bench-jspi.js                        # headless Chromium (Playwright): JSPI polling overhead and stop latency
NODE_PATH=.build/node_modules node tests/smoke-board.js   # jsdom page harness (npm install --no-save --prefix .build jsdom@31.0.1)
NODE_PATH=.build/node_modules node tests/bench-content.js [--seconds 60] [--only idle,ponder,cycle,slider,hover,hidden] [--root DIR]   # 2.0.4: counts per scenario
node tests/bench-pure.js                        # 2.0.4: tracker gap matcher, legalMoves / gameState / perft, the replay cache
node tests/bench-hittest.js                     # 2.0.4: headless Chromium, event targets with the panel over the board (old vs new rule)
tools/package.sh [--lean]                       # 2.0.4: the extension zip
node tests/bench-presets.js [--wasm F] [--only default,bullet,classic,classic10,classicNoClock]   # 2.0.8: time safety of the presets in simulated games
node tests/bench-solve.js [--only st,mt] [--threads 4]   # 2.0.8: AggroChess 4.6.1's famous / puzzle positions: defaults vs Bullet Tal vs Classic, 1 and 4 threads
```

**Continuous integration:** (not in this repository; the 1.8.0 notes describe it) `.github/workflows/tests.yml` runs `node --check` on every script, validates `manifest.json` and runs all `tests/*.test.js` on every push and pull request (Node 20). The browser-level checks below are not part of CI.

What has been checked, and what has not:

- The move generator matches the standard perft results for the start position, Kiwipete and three other test positions.
- The panel, settings, watchdog, quick replies, input modes the allowed-pages list (a non-listed page stays paused; adding an entry enables it), drag-to-click fallback, checkmate detection for both outcomes, new-game reset, the result-dialog check and the Tools & backup buttons were exercised in Chromium against a mock board that imitates chess.com's markup and a random bot. In that setup the 1.2.0 code stopped moving once DOM notifications stopped, and 1.3.0 kept playing at every watchdog interval tried (300, 1000 and 5000 ms).
- Stockfish imperfection was run through `background.js` with the real engine; every returned move was legal.
- **2.0.0:** the new logic runs in `background.js` under Node with fake engine workers (`tests/background-sim.test.js`), the pure helpers are unit-tested, and the delay-matched search was benchmarked with the real Stockfish loader (`tests/bench-delay-mode.js`). A one-off smoke run (not in the repository) loaded every content script into jsdom on a mock chess.com board against the real `background.js` with fake workers: both engines played 8 moves each without errors, with early ponder the ponder job began on average ~1.15 s before the opponent's move instead of ~0.5 s. In that run a board update made of two DOM steps (piece removed, then the new board 15 ms later) let a **watchdog** read hit the half-updated board now and then, which the tracker took as a gap (one ponder miss in about every other 8-move game; none with the watchdog at 5 s, none with one-step updates). The stable read protects mutation-triggered reads only; whether chess.com updates in steps is not known.
- **Not tested: real Firefox.** Everything above ran in Node (and earlier versions in Chromium). Firefox's handling of the extension has not been measured here.
- **Not tested on the live chess.com site.** Its markup and its handling of synthetic pointer events can differ from the mock, so drag and mixed input in particular should be treated as experimental. Click mode is the one carried over from 1.2.0.

## Changelog

**2.0.9** (the threaded AggroChess reworked: Layout v2, a zero-restart ponder on the main slot, helpers for the rescue look / Tal's look / swindle tries; an opt-in Stockfish check of AggroChess's move ("Sound Tal"); device recommendations. Task: the owner's 2.0.9 prompt, carried out on a contributed change set (reviewed, kept where sound, fixed where not; see "Fixed against the contributed version"). Manifest: the version and `pgn.js` among the background scripts (the Sound Tal check writes the SAN of Stockfish's move). **The defaults play like 2.0.8 where 2.0.8 ran**: the single-thread builds answer exactly as 2.0.8, Sound Tal is off, the settings' defaults are unchanged. Measurements: Node 22, x86-64 container with 4 cores. **Nothing ran in Firefox (Desktop or Nightly for Android): every Firefox behaviour below is unverified.**)
- **A Engine, all three builds** (`engine-src/aggrochess/README.md`, "2.0.9"): lazy NNUE accumulator updates (with a parent-key check, `acc_parent`), an uninitialised move list, `push_move`. **Identity**: `tests/bench-engines.js --diff` 2.0.8 vs 2.0.9 identical (all 145 steps, answers and `js_now` / `js_random` calls) at fake clock steps 0.1 / 0.037 / 0.013 ms for the plain and the SIMD build; depth-8 signature 118 270 nodes (`engine-signature` 10/10), `aggro-options` 16/16. Compiled-in defaults unchanged (`DEEP_MIN_MS` = `TAL_LOOK_MIN_MS` = 4000, `PRESSURE_START` 20, aggression 220, sacrifice bonus 300, swindle on). Rebuilt with `tools/build-aggrochess.sh` (pinned toolchains unchanged), **byte-reproducible (two clean builds identical)**, sha256 in `engine/NOTICE.txt`, `upstream.diff` regenerated.
- **B Engine, threaded build** (behind `cfg(target_feature = "atomics")`): Layout v2 control words (one 64-byte line per slot; rows for the ponder flag and the ponderhit soft / hard limits), 2 MiB stacks (`CV.AGGRO_SLOT_STACK_MB` 2; the main slot's linker stack 2 MiB), a lock-free job hand-off, per-thread search tables reused between searches, thread-diverse Lazy SMP with a vote of the helpers' moves, and the rescue look / Tal's quick filter / swindle tries shared out over the helpers. The zero-restart ponder on slot 0: promoted on a hit (it searches on with the soft / hard limits written, 0 / 0 = answer now), ended by a stop, or by its own ceiling (the request's `ms`). One instance of the threaded build also answers exactly as 2.0.8 (`bench-engines.js --diff`, fake clock 0.1 ms).
- **C Background** (`background.js`): when the predicted reply is known and the threaded engine (Layout v2) runs with shared-hash pondering, slot 0 ponders it with every helper (`CV.AGGRO_MT_SLOT0_PONDER`); the ponder slots rank and search the other replies, at most `CV.aggroBackupPonderCap` of them at a time (2 on up to 4 cores, else 3). On a **hit** slot 0 goes on in the same tree for the rest of the hit pause (`msg.hitSoftMs`, the time 2.0.8's top-up search gets) and its move is stored like any reply search's, so the normal hit path plays it (ponder stats, no second pause; a quick look answers at once and the full search after it hits again). A pause long enough for deep mode (at least `aggroDeepMinMs`) is not spent in the ponder (a ponder never runs in deep mode): slot 0 answers at once and the usual top-up think takes the pause, as in 2.0.8 (`aggro.mt.slot0PonderDeepHandoffs`). On a **miss** or any stop, slot 0 is stopped through its stop word before the real search; a ponder request that times out is stopped too (`slot0PonderTimeouts`). AggroChess now cancels Stockfish pondering before it looks for a ponder hit (2.0.8 could return a Stockfish ponder result as AggroChess's move). Copy debug info: `aggro.mt.slot0Ponder*`.
- **D Sound Tal (Stockfish check)**, opt-in (`aggroHybridCheck`, `aggroHybridToleranceCp`, `aggroHybridMs`; settings table): two short Stockfish searches after AggroChess's move (the position, and the position after the move); when Stockfish's move is better by more than the tolerance it is played (`hybridOverride`, `talUci`, the SAN of the move played, sacrifice / swindle cleared, a hit top-up dropped). Skipped for book moves and mates, while Stockfish is not running yet (it is started then, outside the move's time), while it is busy, and when the clock's hard limit has no room. Not applied to a hit's top-up move. Content.js sends it for full searches only and logs an override. Copy debug info: `hybrid`.
- **E Panel**: the Sound Tal section (collapsed, under Engine tuning) and **Recommended for this device** under Search hash (`CV.recommendedThreads`, `CV.recommendedHashMb`, `CV.isAndroid`). Defaults unchanged.
- **F Stockfish output** (`engine/sf-worker.js`): info lines are thinned before they cross to the background page: a new depth, a new first move or a mate score at once; same-depth updates of a line held for 120 ms (the newest one, per multipv); bound and currmove / nodes-only lines rate-limited; `info string`, `bestmove` and `readyok` always pass, a held line is sent before them (`tests/sf-info-filter.test.js`).
- **G Tests**: `aggro-mt-ponder` (the real threaded engine in worker_threads: a ponder ends by itself at its ceiling, a hit promotes it and it answers within the hit's hard limit, 0 / 0 answers at once, a stop ends it in under 300 ms, helpers park again, `push_move` lands on the same positions as `set_position` and a new game resets), `sf-info-filter`, `settings` (Sound Tal keys, device helpers), `background-sim` (Layout v2 in the fake threaded engine: hits promoted with the rest of the pause, misses stopped, backup slots capped, the deep-mode hand-off; Sound Tal off / starting / within / over tolerance / no time; v1 engines never ponder on slot 0). `tests/bench-aggro-chromium.js` and the Node harness index the control words by layout version. All 23 test files pass.
- **H Measured** (Node, 4 cores, one run each; the 2.0.8 numbers from a `git archive` of 2.0.8 run right after). **Stacks** (`bench-aggro-mt.js --only stack`): high-water marks main 188, helpers 184-209, ponder instance 217 KB of 2 MiB (>= 9.5x headroom; the rule is 4x). **Stops** (`--only stop`, 20 each): 3 s search median 0.39 ms (ponder instance) / 0.49 ms (main + 3 helpers), max 0.8 ms; during a 5 s deep search median 12.6 / 3.7 ms, max 26.6 / 6.4 ms (the parallel looks see the stop word). **Depth** (`--only depth`, mean over the bench positions, 2.0.8 -> 2.0.9): 1 thread 12.33 / 13.78 / 16.78 / 17.11 -> 12.44 / 14.33 / 16.89 / 17.89 at 300 / 1000 / 2500 / 5000 ms; 4 threads 12.44 / 15.78 / 18.67 / 18.67 -> 13.11 / 15.33 / 18.67 / 19.11. **Solved** (`bench-solve.js --only mt --threads 4`, 23 positions, 2.0.8 -> 2.0.9): defaults 8 -> 9, Bullet Tal 12 -> 14, Classic 14 -> 16, mean depth 16.67 / 14.04 / 18.67 -> 17.13 / 15.67 / 18.71. One round: 2.0.8's own runs differed by 1-2 between rounds, so this is "not worse, maybe better", not a measured gain. **Time used** (`think_clock(1000, 3000)`, 4 threads, 23 positions, 5 interleaved rounds per version, 110 searches each): Bullet Tal pooled median 1028 ms (2.0.8) vs 1009 ms (2.0.9), mean 1362 vs 1364 ms, searches cut at the 3 s hard limit 12 vs 11: no difference. Defaults: median 1102 vs 1169 ms, mean 1282 vs 1407 ms, cut at 3 s 3 vs 9 (not significant, p about 0.13; mean depth 18.38 vs 18.95). A single round swings a lot (the one-round solve run above showed Bullet Tal 992 vs 1376 ms, which five rounds do not confirm): with 4 threads the search is not deterministic, and AggroChess checks its soft limit only between iterations (upstream, unchanged), so a position whose last iteration ends just under soft x 1.6 starts one more, which can run to the hard limit; which positions hit that edge differs from run to run, in both versions. Every search stays within its hard limit (`clock.js` sets it, unchanged). `tests/bench-presets.js` was not run again (it drives the single-thread build, which searches exactly as 2.0.8).
- **Fixed against the contributed version** (found by review and probes, before anything shipped): a slot-0 ponder ignored its time limit (still running after 6 s on a 300 ms ponder) and a timed-out ponder request was never stopped, so the next real move queued behind it and the threaded engine was shut down; a missed ponder overwrote the remembered score that steers the next move's sacrifice appetite; ponder hits ran without deep mode where 2.0.8's top-up could run with it (now the hand-off above); quick looks used up the ponder; the helpers' parallel looks ignored the main search's stop word and the rescue split had no deadline; the lazy NNUE update could use a stale parent; a quiet change put 4+ threads into deep mode from 1.8 s when the setting held 4000 (removed: the threshold is the setting); the single-thread binaries did not rebuild from the shipped source (7 bytes off), and `NOTICE.txt` listed the new hashes under 2.0.8; the Sound Tal check changed only the move (not its SAN / sacrifice flag), ran on the move's time while Stockfish started, and never on hits; three settings tests had not been updated; unused shared-clock helpers in `mt.rs` and an unused `pop_move` export removed; the module documentation of `mt.rs` restored. A claimed "lower TT eviction priority for backup ponder slots" is not in the code and is not claimed here.

**2.0.8** (AggroChess presets "Bullet Tal" and "Classic (4 s)" through run-time engine options; upstream's `AGGRO_DEV` knobs reachable as an experiment. Task: `docs/OPUS_PROMPT_2.0.8.md` (written against 2.0.6 as "2.0.7"; done on top of 2.0.7). Manifest: only the version. **The defaults are 2.0.7**: the engine's compiled-in values are unchanged, the new settings default to them, and at the defaults background.js sends no option to any worker (the 2.0.7 commands; `background-sim` still compares the `CV.AGGRO_MT = false` page with the 2.0.6 page). Measurements: Node 22, x86-64 container with 4 cores; nothing ran in Firefox.)
- **A Engine: `set_option` / `get_option` / `reset_options` / `list_options`** (`engine-src/aggrochess/src/lib.rs`, appended at the end so no other line moved; README there). The five values `deep_min_ms` (0-60000), `tal_look_min_ms` (0-60000), `pressure_start` (1-200), `after_sac_bonus` (-1-1000), `rescue_tt_mb` (1-256); `get_option('deep')` = the last search of this instance ran in deep mode. **Identity at the defaults**: `node tests/bench-engines.js --diff <2.0.7> <2.0.8>` **identical, all 145 steps** (answers and js_now / js_random calls) at clock steps 0.1 / 0.037 / 0.013 ms for the plain, the SIMD **and** the threaded build; the depth-8 signature (118 270 nodes) unchanged, also with the five defaults set explicitly and after a bullet set + developer knobs + `reset_options()` (`tests/aggro-options.test.js`, all three builds). **Deep switch**: `think_clock(500, 1500)` gives `deep` 0 at the defaults, 1 after `deep_min_ms 1300`, 0 again at hard 1200 and after `reset_options`; `think_depth(8, 3500)` gives 0 at the defaults. Unknown names / bad values answer 0 and change nothing. Rebuilt with `tools/build-aggrochess.sh` (pinned toolchains unchanged), byte-reproducible (two clean builds identical), sha256 in `engine/NOTICE.txt`; `upstream.diff` regenerated (unchanged: `lib.rs` is ChessVision's own file).
- **A+ Upstream's `AGGRO_DEV` knobs, experimental** (asked for by the owner in addition to the task). Upstream AggroChess answers its 71 hidden `setoption` names (`x_sacbonus`, `x_aftersac`, `x_deepms`, `x_lookmin`, `x_pstart`, `x_tallook`, `x_prime`, `x_mateprobe`, `x_fortress`, ...) and `swindle` only when the environment variable `AGGRO_DEV` is set, in `uci.rs`. The web crate has neither `uci.rs` nor an environment (`std::env` is empty on `wasm32-unknown-unknown`), so the bypass is a run-time switch in the wrapper: `set_option("aggro_dev 1")` opens the same 71 names + `swindle` with upstream's meanings and clamps (one exception: `x_looktt` is capped at 64 MB, upstream 1024, to stay inside the threaded build's memory plan). Closed by default and by `reset_options`. In the panel: **Engine tuning › Developer knobs** (`aggroDevOptions`, one `name value` per line, `CV.parseAggroDevOptions`); Copy debug info shows what the engine accepted and rejected. Not measured for strength; untested combinations can weaken the engine.
- **B Workers**: `{ type: 'options', values }` in both `engine/aggro-worker.js` and `engine/aggro-mt-worker.js`, queued like any request (never inside a search), always `reset_options()` first so a recycled worker ends exactly like a fresh one; `init` takes `options` (applied before the warm-up); `bestmove` carries `deep`; a build without `set_option` answers `optionsSupported: false` and keeps working (tested with an engine whose new exports are hidden). **Threaded build**: the shared values are stored only by the main instance (the table's owner); a ponder instance stores only its per-instance values (`x_sacbonus`, `x_contempt`, `x_aggression`, `swindle`); helpers get none (they use the context of the search they work for).
- **C Background**: `CV.aggroEngineOptions(cfg)` (settings.js) turns the settings into engine values and a key; content.js sends the settings with `analyze`, `aggroIdle` and `warm`. Every AggroChess handle has an `optionsKey`; a new worker gets the options in its init, a live one an `options` request, which its queue runs before any later search; the key is checked where a worker is claimed (`aggroEnsureOptions`: the main search, the hit top-up, `ponderClaim`, recycled and stopping workers, reused threaded slots). `background-sim`: 12 moves in four option phases on the 2.0.6 workers and on the threaded engine: **every search ran with the options of its phase** (0 stale), workers started at the defaults got the 2.0.7 init, helpers got nothing, no instance terminated. Copy debug info: `options` (`wanted`, `inUse`, `optionsSupported`, `dev`, `rejected`, `deep` of the last main search, `deepSearches` / `mainSearches`, `mainKeyCurrent`).
- **D Settings / presets**: `aggroDeepMinMs`, `aggroLookMinMs`, `aggroPressureStart`, `aggroAfterSacBonus`, `aggroRescueTtMb`, `aggroDevOptions` (settings table above); `CV.AGGRO_PRESETS` (frozen), `CV.applyAggroPreset`, `CV.aggroPresetOf` (derived, never stored). A preset changes only its seven keys (tested against every other key).
- **E Panel**: Preset row (Bullet Tal / Classic (4 s), the active one highlighted, the label), one line on when deep mode runs, a collapsed **Engine tuning** group with the five sliders and the developer knobs. Checked in headless Chromium at 390 px width (the real `overlay.js`): a click is one save; the label follows (`Custom (engine defaults)` -> `Bullet Tal` -> `Classic (4 s)` -> a slider moved: `Custom`; `+ dev knobs` with knobs); no horizontal scroll (panel 300 px).
- **F.3 Time safety** (`node tests/bench-presets.js`, real clock; simulated games: 60 of our moves per game, 2 games per row, our clock only, the opponent's 30 ms replies not counted; the budget exactly as content.js / background.js compute it: `clockBudget`, the human pause capped by `delayCap`, `softMs` = pause - 40, `CV.aggroBudget`, `think_clock`; a move costs max(pause, search)). **Gates met everywhere: no search over its hard limit + 50 ms, no game below 0 s.**

| Run (build) | overrun max / p95 (ms) | time left after 60 moves (s) | moves in deep mode | last deep move at (s left) | peak wasm memory | mean depth |
| --- | --- | --- | --- | --- | --- | --- |
| defaults 1+0 (plain) | +1 / -86 | 5.5, 12.1 | 0% | - | 52 MiB | 21.9 |
| defaults 1+0 (SIMD) | 0 / 0 | 5.3, 6.1 | 0% | - | 52 MiB | 19.0 |
| Bullet Tal 1+0 (plain) | +1 / -139 | 6.4, 12.2 | 95% | 10.6 | 126 MiB | 18.9 |
| Bullet Tal 1+0 (SIMD) | 0 / -765 | 7.1, 10.8 | 96% | 10.0 | 102 MiB | 15.1 |
| Classic 1+0 (plain) | +1 / -148 | 5.6, 9.2 | 38% | 32.6 | 101 MiB | 16.9 |
| Classic 1+0 (SIMD) | 0 / -875 | 9.2, 9.8 | 44% | 31.7 | 102 MiB | 22.1 |
| Classic 10+0 (plain, 1 game) | 0 / -4883 | 395 | 100% | - | 117 MiB | 15.4 |
| Classic 10+0 (SIMD, 1 game) | 0 / -4957 | 359 | 100% | - | 117 MiB | 16.9 |
| Classic, no clock: `think(4000)` (plain, 20 moves) | +9 / +8 | - | 100% (median search 4000 ms) | - | 117 MiB | 15.7 |
| Classic, no clock (SIMD, 20 moves) | +8 / +3 | - | 100% | - | 101 MiB | 17.4 |

  As predicted: Bullet runs deep mode until about 10 s are left (the low-time rule then switches it off), Classic at 1+0 until about 32 s are left, Classic without a clock thinks exactly 4 s per move. The extra memory is the rescue / look tables of deep mode (Bullet's 16 MB rescue hash keeps it near Classic's peak). Mean depth is lower in deep mode: its forcing-line, look and rescue phases take part of the time (the depth numbers come from different games per row and are only a rough guide).
- **F.4 Does it find more?** (`node tests/bench-solve.js`: the 23 positions with an expected move from AggroChess 4.6.1's `tests/famous.epd`, `puzzles.epd`, `puzzles_extra.epd`, copied to `tests/fixtures/aggrochess-4.6.1/`; one search each from an empty table, real clock; `sacrifice` share over all 24 positions incl. Penrose's fortress.)

| Run | solved, round 1 / round 2 | found (round 2) | sacrifice flagged | mean depth | searches in deep mode | median ms |
| --- | --- | --- | --- | --- | --- | --- |
| st 1t · defaults, think_clock(1000, 3000) | **7/23 / 7/23** | F1 F2 F3 F4 F6 F8 F11 | 33% / 33% | 15.96 / 15.96 | 0/24 | 1232 / 1089 |
| st 1t · bullet, think_clock(1000, 3000) | **13/23 / 14/23** | F1 F2 F3 F4 F5 F6 F7 F8 F10 F11 F12 P6 P7 X3 | 38% / 42% | 15.46 / 15.5 | 23/24 | 1101 / 1051 |
| st 1t · classic, think(4000) | **16/23 / 16/23** | F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 P3 P6 P7 X3 | 50% / 50% | 18.46 / 18.33 | 23/24 | 4002 / 3911 |
| mt 4t · defaults, think_clock(1000, 3000) | **8/23 / 9/23** | F1 F2 F3 F4 F5 F6 F8 F11 P1 | 33% / 38% | 17.58 / 17.25 | 0/24 | 1110 / 1287 |
| mt 4t · bullet, think_clock(1000, 3000) | **13/23 / 12/23** | F1 F2 F3 F4 F5 F6 F7 F8 F10 F11 P6 P7 | 38% / 38% | 15.71 / 15.92 | 22/24 | 800 / 993 |
| mt 4t · classic, think(4000) | **15/23 / 17/23** | F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 P1b P3 P6 P7 X3 | 42% / 50% | 19.13 / 19.46 | 22/24 | 4002 / 3677 |

  (`st 1t` = engine/aggrochess-simd.wasm, one thread; `mt 4t` = engine/aggrochess-mt-simd.wasm with 4 Lazy SMP threads; two rounds, real clock.) **Yes, clearly**: at the same bullet budget the Bullet Tal values find the expected move about twice as often as the defaults (one thread 7 -> 13-14 of 23; F7 Evergreen, F10 / P6 the Weird Check, F12 Byrne-Fischer's queen sacrifice and P7 Friedel's study only in deep mode), and Classic `think(4000)` finds a few more (F9 / P3 Asauskas-Malisauskas, X3). Measured on 23 positions, one search each: a puzzle score, not playing strength. Upstream measured no strength loss at 20 s + 0.2 s with the features from 1.3 s on a desktop build; on wasm (about 600-870 k nodes/s here) the time goes further on a phone only if it is as fast: **unverified on the phone**.
- **Multi-threading for the main AggroChess search** (owner's question): it is in since 2.0.7 (`aggroThreads`, Lazy SMP on the threaded build, needs SharedArrayBuffer: Firefox Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled`); the default stays 1 until it is verified on the phone. With the presets (rows `mt 4t` above): 4 threads add depth and a solve or two at the defaults (+1.3-1.6 plies, 8-9 vs 7 of 23) but almost nothing once deep mode is on (+0.3-0.4 plies): the forcing-line priming, Tal's look and the rescue look run on the main instance alone (upstream starts its helpers only after the priming), so a short deep-mode search is mostly serial. The helpers do not help deep mode find more here (bullet: 13 / 14 of 23 with 1 thread, 13 / 12 with 4; classic 16 / 16 vs 15 / 17: within the run-to-run noise). Spreading those serial phases over the helpers would change upstream's search; not done.
- **Also fixed:** `tests/background-sim.test.js` "CV.AGGRO_MT = false plays exactly like 2.0.6" failed in 2 of 6 runs **on the unchanged 2.0.7 tree**: the ranking pass and the reply slices end on the wall clock, so two pages run one after the other can make a ranking scan (or, under CPU load, a reply search) more or less. It now compares the main worker's commands and every other request exactly, and the ponder workers' ranking scans and reply searches within 2 each (4 copies in parallel: 4/4 green).
- Tests: 17 test files, all green (`aggro-options.test.js` new); `node --check` on every root script and both engine wrappers; `tools/package.sh` and `--lean` pass their zip checks (8.26 MB, 33 files; lean 6.84 MB, 32 files).
- **Unverified** (needs real Firefox / the phone): everything in Firefox; the presets' time safety and deep-mode share on the phone's speed (the clock rules are unchanged, so the hard limit still bounds every search); memory of deep-mode searches on Android (peak +50-65 MiB per searching instance here); the panel on Firefox for Android; the developer knobs' effect on strength.

**2.0.7** (a multi-threaded AggroChess on shared memory: Lazy SMP helpers for the main search, and pondering on the main search's hash table. Task: `docs/OPUS_PROMPT_2.0.7.md`. Manifest: only the version. 2.0.6 behaviour stays reachable: `CV.AGGRO_MT = false` restores 2.0.6 exactly (tested against the 2.0.6 background page from git: the same moves, timings and worker commands); `aggroThreads` 1 and `aggroHashMb` 32 are the defaults. Release Firefox has no SharedArrayBuffer in extension pages and runs 2.0.6 unchanged. Measurements: Node 22 (`worker_threads`) and headless Chromium 158 (Playwright, a COOP/COEP page), x86-64 container with **4 cores**: 7 threads, and 4 threads plus ponder instances, are oversubscribed there (the phone has 8). Nothing here ran in Firefox.)
- **A.1 Toolchain, decided by a spike** (`tools/mt-spike/`, `run.sh`; decision and evidence in `engine-src/aggrochess/README.md`). **Chosen: `wasm32-unknown-unknown` + atomics** with a **pinned nightly-2026-11-20** (rustc 1.102.0-nightly 6905905bb) and `-Z build-std=std,panic_abort`. Stable 1.100.0 links such a module, but its prebuilt std has no-op locks (`sys/sync/*/no_threads.rs`) and an unlocked allocator, and flags `+atomics` as being phased out: rejected. The spike (Node, 1 + 4 instances on one memory): own stack and TLS per instance (`thread_local!` and `#[thread_local]`), two parked helpers woken by one `memory.atomic.notify` (0.3 ms), 4 x 10^5 concurrent alloc / free rounds plus a shared `Mutex`: no corruption, no deadlock. **`wasm32-wasip1-threads` rejected**: a thread's stack and TLS are set only inside `wasi_thread_start` from a pthread block made by `pthread_create` in another instance, and it ends when that returns, so a message-driven ponder instance (R2) has neither.
- **A.2-A.6 The threaded build** `engine/aggrochess-mt-simd.wasm` (threads + SIMD; no plain threaded build: every browser with SharedArrayBuffer and wasm threads ChessVision runs in has SIMD). `tools/build-aggrochess.sh` builds it (`--threaded`, `--no-threaded`, default all three), byte-reproducible (two clean builds), sha256 in `engine/NOTICE.txt`; `--upstream-diff` regenerated. **The two 2.0.6 builds are byte-identical** (`7207bed5...`, `bf5d7821...`): they embed panic locations (file:line:column), so every crate change is line-neutral (same-line `cfg_attr` / paired `cfg` declarations) and the new code is in `src/mt.rs` (checked: inserting one cfg'd line in search.rs changes their bytes). **Slots**: 0 main (linker stack 16 MiB, TLS from the start function), 1-6 helpers, 7-13 ponder instances (bootstrap stack, a TLS block in a static area, then their own pattern-filled stack). **Lazy SMP**: upstream's helper loop is unchanged; its `std::thread::Builder` is replaced (same line) by `mt::HelperBuilder`, which hands the closure to a parked helper instance (or drops it: the search never waits for one) and `join`s by waiting until the helper reported done. **Per-instance state** (full audit in the crate README): the game, I/O buffer and last-search results are `#[thread_local]`; the per-search values helpers read (`TAL_MODE`, `DEEP`, the noise, the engine colour, the personality values `analyze()` switches off, swindle / beautiful mates) live in a per-instance context that a helper borrows from the search it works for. **Stop**: a stop word and a run word per slot in a static array (initial memory); the search ends when `stop >= run` (one atomic load per clock check, no import).
- **A.4 Stacks**: high-water marks after long searches (think 2500 on 10 middlegames, think 5000 deep mode on sharp positions and studies, a concurrent ponder instance, analyze): **main 204 KB, helpers 206-229 KB, ponder 228 KB** of 16 MiB (>= 71x headroom): `CV.AGGRO_SLOT_STACK_MB` stays 16. After every search a worker checks its stack's lowest 256 bytes (a wasm overflow would be silent) and reports a fatal error otherwise.
- **A.7 Correctness at Threads 1**: depth 8 = **118 270** and depth 12 = **1 422 083** nodes, the same moves (`tests/engine-signature.test.js` checks depth 8, the exports and a fake-clock comparison); `node tests/bench-engines.js --diff engine/aggrochess-simd.wasm engine/aggrochess-mt-simd.wasm`: **identical, all 145 steps** (answers and js_now / js_random calls) at clock steps 0.1, 0.037 and 0.013 ms.
- **B.1 `engine/aggro-mt-worker.js`**: one script, roles `main` / `helper` / `ponder` (init `{ module, memory, slot, role, layout, stackMb, ttMb, threads }`), the protocol and answers of `aggro-worker.js` (kept separate: `aggro-worker.js` is unchanged), plus `config` (threads, hash), `stats` (memory, parked helpers, stack marks, info lines) and `privateTt`. A trap or a stack overflow answers `fatal`.
- **B.2 Shared memory**: background.js reads the module's memory import (`CV.wasmMemoryImport`: initial 330 pages, maximum 32 768 = 2 GiB, shared) and makes the memory with the largest of `CV.AGGRO_MT_MAX_MEMORY_MB` (2048 / 1024 / 512 MiB) that fits the plan (`CV.aggroMtMemoryPlan`: room for every helper and ponder instance this device could use) and that the browser grants; `aggroHashMb` is capped by it (`CV.aggroHashCap`). Node and Chromium grant 2 GiB; **what Firefox for Android grants is unverified** (Copy debug info: `aggro.mt.maxMemory`). Memory (Node, 4 threads, after a 2.5 s search): **106 / 138 / 202 / 330 MiB at `aggroHashMb` 32 / 64 / 128 / 256** (102 / 134 / 198 / 326 at start: the module's 20.6 MiB, the table, 3 helper stacks of 16 MiB). The look / rescue tables are allocated one at a time per search, so they were not made per-instance.
- **B.3 Starting it**: `aggroThreads` (1-7, `CV.aggroThreadCount`: at most cores - 1, 1 without SharedArrayBuffer) and `aggroHashMb` (16-256) in the settings, export / import, the panel and the settings table; content.js sends them with `analyze`, `aggroIdle` and `warm`. The threaded engine is used when `CV.aggroMtWanted` (CV.AGGRO_MT, SharedArrayBuffer, SIMD, and `aggroThreads` > 1 or shared-hash pondering) and nothing failed before; background.js creates every worker (main, helpers, ponder instances: no nested workers). Settings changes are applied before a main search, while it is idle: more helpers are started, threads and hash go to the main instance as `config` (a new size clears the table), a switch between threaded and 2.0.6 shuts the old engine down. Lazy start-up and idle release (2.0.4) apply to the whole engine. **Fallback**: a failed start, a helper that does not park within `CV.AGGRO_MT_HELPER_PARK_MS`, a trap, a stack overflow, a stuck search, a stopped instance that does not answer within `CV.AGGRO_MT_RETIRE_MS`: the whole engine (every instance and the memory) is shut down at once, the reason is kept (`aggro.mt.failed`, `failures`) and the 2.0.6 workers play for the rest of the session; a main search that was running is asked again on the 2.0.6 worker. **No instance of a shared engine is ever terminated alone.**
- **B.4 Stop through shared memory** (`Atomics.store` of the request id into the slot's stop word; the background page never waits): **Node**, ordinary searches (think 3000): **ponder instance 0.43 ms median, 0.77 ms p95; main + 3 helpers 0.47 / 0.98 ms**; deep-mode searches (think 5000: the stop also finishes the look tables those phases still allocate) 5.2 / 33.6 ms and 21.1 / 31.0 ms. **Chromium**: ordinary searches **ponder 0.53 ms median, 0.71 p95; main + 3 helpers 0.60 / 1.41 ms**, deep mode 19.4 / 34.6 and 18.8 / 29.6 ms (15 stops each, all answered `stopped`). 2.0.6 on Firefox without JSPI: the slice runs out or the worker is terminated; with JSPI (the owner's Firefox 163 had it in 2.0.5: ~5.5 ms median) a stop was already cheap. Stopped AggroChess ponder instances are kept warm (`aggroStopRelease`, as JSPI workers were).
- **B.5 Overlap**: with 7 ponder instances stopped and the main search started at once (think 300), the main search answered after **301 ms** (median of 5) while the 7 stopped within **1.3 ms**; with deep-mode slices 356 ms (they finished in 114 ms on the oversubscribed 4 cores). Waiting for them first would only move that delay in front of the main search: **no `CV.AGGRO_MAIN_WAIT_STOP_MS`**.
- **B.6 Threads** (Node; 9 middlegame positions of `bench-delay-mode.js` (the 10th is a book move), empty table each search, think 3900 ms, medians; time to depth from the search's own info lines): 

| Build | Threads | nodes/s | time to depth 14 / 16 / 18 (ms) | depth 18 reached |
| --- | --- | --- | --- | --- |
| 2.0.6 SIMD | 1 | 596 608 | 897 / 1700 / 3433 | 6/9 |
| threaded SIMD | 1 | 607 912 | 979 / 1767 / 3380 | 6/9 |
| threaded SIMD | 2 | 1 204 034 | 553 / 1475 / 3240 | 6/9 |
| threaded SIMD | 4 | **2 476 109** | **406 / 1040 / 2222** | 8/9 |
| threaded SIMD | 7 (oversubscribed) | 2 441 795 | 488 / 1131 / 2692 | 6/9 |

At one thread the threaded build is as fast as the 2.0.6 SIMD build (within the machine's noise of about +-5%; an earlier run gave -4.5%). Every helper that was asked for was parked and used in every search.  Depth reached (mean, think 300 / 1000 / 2500 / 5000 ms): 1 thread **12.22 / 13.89 / 16.67 / 17.22**, 4 threads **12.89 / 15.78 / 18.44 / 18.78**: the gain starts at about a second (+0.7 at 300 ms, +1.9 at 1 s, +1.8 at 2.5 s, +1.6 at 5 s, where the forcing-line phase of deep mode runs on the main instance alone first).  **Chromium** (think 1000): 1 thread 626 273 nodes/s (depth 13.89), 4 threads 2 447 448 (depth 15.89): the same picture as Node.
- **C Panel / packaging / NOTICE**: Search threads and Search hash sliders with a note in the AggroChess options; Copy debug info has `aggro.mt` (`file`, `maxMemory`, `slots`, `helpersParked`, `stackHighWater`, `failures`, `failed`, `threads`, `hashMb`, `sharedPonder`, ...). `tools/package.sh` and `--lean` include `engine/aggrochess-mt-simd.wasm` and `engine/aggro-mt-worker.js` (the zip check requires them): default 8.23 MB (33 files), lean 6.81 MB (32 files).
- **D Shared-hash pondering** (`CV.AGGRO_SHARED_PONDER`, default **true**: a late reply gets clearly deeper, a miss is no worse, a hit's top-up gets deeper, stops are sub-millisecond and nothing is killed): with the threaded engine running, the AggroChess ponder workers are instances on its memory (`role: 'ponder'`, slots 7-13), warmed on a private 1 MB table, searching into the main search's one table (`aggroPonderHashMb` is then unused). The pool's logic is unchanged (queues, tokens, claims, deepening, spares, recycling); a worker the pool no longer wants is stopped and its slot reused (never terminated). **One owner**: only the main instance creates, resizes, clears and ages the table; a ponder instance's `clear` resets only its own game state; only the main search bumps the 6-bit age (analysis of `store()`'s rule in the crate README). **Isolation** (`bench-aggro-shared.js --only isolation`, deterministic): depth-11 searches of the main instance on a private table give **identical node counts** alone and while the ponder instance runs 93 `analyze` calls on its own table. **Late / miss / hit** (20 middlegame positions after our move; ranking scans of every legal opponent move first; ponder search of the reply to the opponent's best move stopped after P ms; then the main search T ms; shared vs separate = 2.0.6, where the main search starts without the ponder work; main search 1 thread for exact node counts): 

**Late** (main search on the position the ponder search was on; mean depth over 20 positions; "ms / nodes to the ponder depth" = median, ">T" = not reached within T):

| P / T (ms) | ponder depth | main depth, shared | main depth, separate (2.0.6) | ms to the ponder depth, shared / separate | nodes to it, shared / separate |
| --- | --- | --- | --- | --- | --- |
| 300 / 300 | 11.05 / 11.15 | **11.8** | 10.6 | 114 / 289 | 72826 / 174415 |
| 300 / 1000 | 10.95 / 10.8 | **13.3** | 12.55 | 144 / 230 | 81044 / 152656 |
| 1000 / 300 | 12 / 12.4 | **12** | 10.5 | 242 / >T | 128458 / >T |
| 1000 / 1000 | 12.65 / 12.35 | **13.65** | 12.55 | 359 / 640 | 256816 / 451976 |
| 2000 / 300 | 13.85 / 13.2 | **12.2** | 10.6 | >T / >T | >T / >T |
| 2000 / 1000 | 13.85 / 13.85 | **14.05** | 12.65 | 698 / >T | 429759 / >T |

 **Miss** (main search after a move that was only scanned):

| P / T (ms) | ponder depth | main depth, shared | main depth, separate (2.0.6) | ms to the ponder depth, shared / separate | nodes to it, shared / separate |
| --- | --- | --- | --- | --- | --- |
| 300 / 300 | 10.85 / 10.85 | **12** | 11.65 | 168 / 280 | 114397 / 154132 |
| 300 / 1000 | 10.85 / 10.9 | **14.15** | 14.05 | 211 / 248 | 127572 / 125540 |
| 1000 / 300 | 12.45 / 12.3 | **11.8** | 11.7 | >T / >T | >T / >T |
| 1000 / 1000 | 12.4 / 12 | **13.9** | 14.15 | 596 / 468 | 362321 / 304793 |
| 2000 / 300 | 13.7 / 13.05 | **11.7** | 11.5 | >T / >T | >T / >T |
| 2000 / 1000 | 14 / 13.15 | **14.4** | 14.05 | >T / >T | >T / >T |

No worse (mean +0.1 ply over the six rows): the scans and the ponder tree rarely transpose, and they do not crowd the main search out.

 **Hit** (the ponder search ran its full P; then the top-up T on the same position, as `aggroHitTopUp` does):

| P / T (ms) | prepared reply depth | top-up depth, shared | top-up depth, separate (2.0.6) |
| --- | --- | --- | --- |
| 300 / 300 | 10.9 / 10.75 | **11.5** | 10.35 |
| 300 / 1000 | 10.65 / 10.8 | **13.3** | 12.45 |
| 1000 / 300 | 13.15 / 13.05 | **12.4** | 10.55 |
| 1000 / 1000 | 12.85 / 12.75 | **13.85** | 12.4 |
| 2000 / 300 | 14.5 / 14.4 | **12.75** | 10.65 |
| 2000 / 1000 | 14.4 / 14.5 | **14.2** | 12.6 |

The top-up now continues on the ponder tree: 1.1-2.1 plies deeper than 2.0.6, whose main worker started it from its own table.

 **Stop** (7 ponder instances busy, then a `late`): shared **0 kills**, main search answered after 301 ms (think 300), all 7 stopped in 1.3 ms; 2.0.6 without JSPI: **7 kills**, main 331 ms, 7 warm replacements ready after 231 ms (competing with the main search for the CPU). **Memory** (one table vs 2.0.6's 32 + N x 32 MB, after a search on every instance): 4 ponder instances **124 / 156 / 220 / 348 MiB** at `aggroHashMb` 32 / 64 / 128 / 256 vs **256 MiB**; 7: **176 / 208 / 272 / 400 vs 410 MiB**. **Harvest** (`CV.AGGRO_MT_HARVEST`, true): on a `late` the stopped ponder search's last completed depth (11-14 here) is played at once when it reached `CV.AGGRO_PARTIAL_MIN_DEPTH` 8, and the hit top-up then deepens it on the same table during the pause, so it is never worse than starting the main search (12.0-12.2 after 300 ms in the late table). **Ranking scans on a private table** (`--scans private`, late, P 1000): main depth 11.85 / 13.95 at T 300 / 1000 vs 12.0 / 13.65 with the scans on the shared table (separate: 10.5 / 12.45): no measurable difference, so `CV.AGGRO_MT_SCAN_PRIVATE_MB` = 0 (the shared table, simpler).
- **E Ponder stats**: the run key also has `mt` and `sharedPonder` (shared and separate pondering are separate rows), `threads` is AggroChess's effective Lazy SMP count and `mainHash` its `aggroHashMb`; records get the main search's first-info depth (`fd`, threaded engine) next to its final depth (`md`) on a late / miss; the summary has `lateMainDepthMed`, `lateFirstDepthMed`, `missMainDepthMed`, `missFirstDepthMed`. Keys of 2.0.6 still read. Note: AggroChess prints every depth from 1 (iterative deepening; cheap with a full table), so the first-info depth is ~1 in both modes and says little; the final depth and the depth over time are the useful measures.
- **Tests**: `background-sim` (the AGGRO_MT = false comparison with the 2.0.6 page; the threaded engine with fake workers on a real shared memory: roles and slots, stops through the stop word, no instance terminated, threads / hash changes, every fallback, a stuck stop, a slot stopped while starting), `settings` (the new pure functions), `engine-signature`, `ponder-stats`, `notice`. Benchmarks: `tests/bench-aggro-mt.js`, `tests/bench-aggro-shared.js`, `tests/bench-aggro-chromium.js`; `tests/_aggro-mt.js` runs the real engine in `worker_threads`.
- **Unverified** (nothing here ran in Firefox): the threaded AggroChess on **Firefox Nightly 163 for Android** (that the extension page gets shared WebAssembly memory for it, workers start, helpers park); **the shared-memory maximum Firefox grants there** (`aggro.mt.maxMemory`; 2 GiB in Node and Chromium); the **real stop latency** and pondering on the phone (8 cores: the 4-core numbers above are oversubscribed at 7 threads); whether the Lazy SMP gain holds with Firefox's wasm threads.

**2.0.6** (a stronger main Stockfish search on our move, and a temporary ponder-stats recorder. Task: `docs/OPUS_PROMPT_2.0.6.md`. Manifest: the version and `ponderstats.js` in the background scripts. 2.0.5 behaviour stays reachable: `sfThreads` 1 and `sfHashMb` 32 are the defaults, `CV.SF_THREADED_RSIMD = false` restores the npm threaded build, `CV.SF_MAIN_WAIT_STOP_MS` is 0, `CV.PONDER_STATS = false` turns the recorder off. Measurements: headless Chromium 158 through Playwright on a page served with COOP/COEP (`tests/bench-threads.js`), x86-64 container with **4 cores**, so Threads 7 is oversubscribed there.)
- **A Main search: up to 7 threads.** `CV.LIMITS.sfThreads` = `[1, 7, 1]`; `CV.sfThreadCount` still caps at `max(1, cores - 1)` (a 4-core device: 3) and gives 1 without SharedArrayBuffer. The main search runs on our turn, when the ponder workers are idle (a ponder job starts once our move is decided). **A3, the overlap on `late` / `miss`** (the main `go` while the ponder workers are still answering `stop` + `isready`): new `CV.SF_MAIN_WAIT_STOP_MS` lets the main `go` wait for their `readyok`, at most that long. Measured in Chromium with real engines (rsimd threaded main worker + single-thread ponder workers, each ponder worker searching, then stop + isready for all of them and the main `go`; 12-24 rounds per row):

  | main threads + ponder workers | wait | cancels | over the 1.5 s kill limit | cancel median / max (ms) | main `go` delayed, median / max (ms) |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 3 + 3 | 0 | 36 | 0 | 9 / 48 | 0 / 0 |
  | 3 + 3 | 40 | 36 | 0 | 29 / 49 | 30 / 40 |
  | 4 + 6 | 0 | 72 | 0 | 28 / 47 | 0 / 0 |
  | 4 + 6 | 40 | 72 | 0 | 26 / 50 | 39 / 40 |
  | 7 + 6 | 0 | 72 | 0 | 26 / 60 | 0 / 0 |
  | 7 + 6 | 40 | 72 | 0 | 21 / 59 | 39 / 40 |

  No configuration came near a kill (13 threads on 4 cores included), and waiting only delayed the move by 30-40 ms. So **`CV.SF_MAIN_WAIT_STOP_MS` stays 0** (2.0.5). The mechanism is kept and tested with a fake slow stop in `background-sim` (25 ms stop: waited 15-40 ms; 300 ms stop: capped at 40 ms; no kills). The phone's `no readyok after stop` x4 / `start failed` x1 with 6 workers are therefore **not explained by this overlap** as measured here (they need > 1.5 s without `readyok`); the ponder-stats recorder now counts kills per move, which should show when they happen.
- **B Main hash setting** `sfHashMb` (Search hash; 16-256 MB, step 16, default 32 = 2.0.5), in `sanitize`, export / import, the panel and the settings table. The main worker starts with it (`sfSpawn(..., { hashMb })`, single-thread, threaded and asm.js); a change is sent as `setoption name Hash value N` only when it changed and only right before the next search (never during one; it clears the table). The value comes with `analyze` and `warm`. Ponder workers keep `sfPonderHashMb`. Limits: the engine lists `Hash` max 33 554 432; every wasm build can grow its memory to 2 GB (threaded: shared memory initial 128 MB, maximum 32 768 pages), so 256 MB fits (512 MB was tried and worked). Memory (Chromium, one engine, Threads 4, after a 1 s search; RSS of all browser processes, idle 389 MB): **588 / 629 / 696 / 827 MB at 32 / 64 / 128 / 256 MB**, i.e. about the hash size on top of ~200 MB. Depth and nodes (10 middlegame positions of `bench-delay-mode.js`, Threads 4, rsimd threaded build, empty hash before each search):

  | hash | 1 s: mean / min depth, median nodes | 2.5 s: mean / min depth, median nodes |
  | --- | --- | --- |
  | 32 MB | 22.0 / 19, 3.64 M | 24.1 / 21, 9.19 M |
  | 128 MB | 20.4 / 19, 3.45 M | 24.2 / 21, 9.06 M |

  No gain from a larger table in single searches of this length (the difference at 1 s is within the run-to-run spread of a 4-thread search). A larger table may still help across the moves of a game (the hash is kept within a game); that is not measured. The default stays 32.
- **C A relaxed-SIMD threaded Stockfish** `engine/stockfish-19-lite-rsimd.js/.wasm`. `tools/build-stockfish.sh` now also builds the threaded lite build (`node build.js --lite --no-split`): the plain one reproduces `engine/stockfish-19-lite.{js,wasm}` (the npm 19.0.1 files) **byte for byte** (the script stops if it does not), then the same with `RELAXED_SIMD=yes`: 48 relaxed dot instructions (byte scan), 1 696 652 bytes; the loader differs from the npm one only in the `.wasm` size it reports. `--only single|threaded` builds one kind; the single builds still reproduce byte for byte. `background.js`: the threaded builds are a candidate list (`CV.sfThreadedCandidates`): rsimd threaded (when `sfRelaxedOk` and `CV.SF_THREADED_RSIMD`) -> npm threaded -> the single-thread engine; a failure falls back one step and is remembered (`stockfish.rsimdThreadedFailed`, `stockfish.threadedFailed` in Copy debug info). Every wasm loader gets the `.wasm` of its own name in `#<url>,worker`; the pthread workers load the loader's own URL, so in Chromium the rsimd threaded loader fetched only `stockfish-19-lite-rsimd.wasm` (`bench-threads.js --only load`). **Signature:** both threaded builds run under Node (worker_threads), and at Threads 1 give the depth-14 signature of the single builds (748 260 nodes, same moves), now in `tests/engine-signature.test.js`. **Nodes per second** (Chromium, `go movetime 1000`, 10 bench positions, empty hash each, median of 2 interleaved rounds; k nodes/s):

  | Threads | npm threaded | rsimd threaded | gain |
  | ---: | ---: | ---: | ---: |
  | 1 | 616 | 845 | +37% |
  | 2 | 1 193 | 1 775 | +49% |
  | 4 | 2 624 | 3 645 | +39% |
  | 7 (4 cores) | 2 626 | 3 693 | +41% |

  `tools/package.sh --lean` now keeps both threaded builds and leaves out only the asm.js fallback (7.53 MB default, 6.12 MB lean); the lean test in `background-sim` was updated, and every "extension pages have no SharedArrayBuffer" statement now says: true on release Firefox; on Nightly with `dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled` the threaded build runs (owner-verified on Android, 2.0.5).
- **D Temporary ponder-stats recorder** (`CV.PONDER_STATS`, `ponderstats.js`, marked blocks `PONDER_STATS (temporary) begin/end`): one record per ponder decision with the run's settings, decision, depths, opponent think time, lead time, rank, our latency and kills; stored per game, written at a game end and at most every 10 s, capped at 60 000 records / 5 MB; a panel block with Download stats (one `.txt` file: header, summary per run, hit rate by opponent think time, one CSV section per worker count), Copy summary and Reset stats. See *Temporary: ponder stats* (with the removal steps). `downloadText` takes a MIME type (default PGN). Tests: `tests/ponder-stats.test.js` (grouping, buckets, median / p90, trim, merge, the file round trip) and `background-sim` (records, latency arriving with the next message, one write per game, export / summary / reset, a reload keeps the data and numbers new games after it; on and off play the same moves at the same speed). jsdom smoke run (`smoke-board.js --ponder-stats`): the page's fields arrive (opponent think time, latency per move). Chromium: the panel block, the `.txt` download and the two-click reset work.
- Tests: 16 test files, all green; `node --check` on every root script and both engine wrappers; `tools/package.sh` and `--lean` pass their zip checks.
- ***Unverified*** (real Firefox Nightly on the phone): threads above 4; the relaxed-SIMD threaded build (relaxed SIMD in a pthread build on Firefox; Copy debug info `background.stockfish.active` should read `engine/stockfish-19-lite-rsimd.js`, else `rsimdThreadedFailed` says why); the hash's memory and any depth gain on the phone; the recorder's download on Android (if the `.txt` is not saved, Copy summary or the copy fallback); clock readings for the recorder on the real site (the clock selectors are unverified).

**2.0.5** (more cores for pondering). `aggroPonderWorkers` and `sfPonderWorkers` go up to 7 (were 3); the number used is still capped at `max(1, cores - 1)`, so a 4-core device gets at most 3 as before and an 8-core phone up to 7. With more than 4 Stockfish ponder workers the ranking search asks for `2 × workers` MultiPV lines (at most 14, `CV.sfRankLines`), because the deepening passes work on the top `2 × workers` moves and moves past the ranked lines are only in legal-move order. `minDelay`, `maxDelay`, `quickMinDelay` and `quickMaxDelay` may be 0 (floors were 100 and 40, with no reason recorded). Copy debug info shows `background.cpu` (`hardwareConcurrency` as Firefox reports it, and the effective ponder worker count). Not measured on a phone yet.

**2.0.4** (less idle work, less memory, fewer storage writes, no slow paths in a hidden tab; the same moves, at least as fast. Task: `docs/OPUS_PROMPT_2.0.4.md`. Manifest: the version, and the lichess host removed (A5). Every behaviour change has a constant in `settings.js` whose `false` restores 2.0.3 (table under *Settings reference › Constants*), except the one-way move of the saved games (C2). Engine binaries, search, pondering and humanization are unchanged, apart from the hidden-tab cursor (D1).)
- **A1 The watchdog skips unchanged boards** (`CV.WATCHDOG_SKIP_UNCHANGED`, `CV.WATCHDOG_FORCE_MS` 5000, `CV.ATTACH_LAZY`). A tick reads the board once and ends when it equals the board the last check used and nothing is pending (a move in progress, a re-check, the move-confirmation timer); a changed board gets the stable read as before. A full check runs at least every 5 s, and only that one also looks for the result dialog with the attribute-substring selector (in one query); the others query the plain class. The re-attach timer searches the document every 5th second while its board is in the page. Gate met: 60 s idle, board reads -67%, document queries -81%; the move cycle plays the same move with the same recording. *Unverified:* the result of a game that ends without a board change (resignation, time) now shows up within ~5 s instead of ~1 s.
- **A2 The stable read's second read feeds `check()`** (`CV.STABLE_READ_REUSE`): one stable check = two board reads instead of three (move cycle 17 -> 13 reads with A1), the same tracker events and history. Direct checks (`schedule()`, the retry timer) still read fresh.
- **A3 Board mutations are filtered** (`CV.MUTATION_FILTER`, `CV.boardstate.mutationRelevant`, `tests/mutation-filter.test.js`): only a `class` change on an element that has or had `piece` / `highlight` (`attributeOldValue`), a `class` change on the board itself, or a child list change adding / removing a `.piece` / `.highlight` (or an element containing one) schedules the stable read. 10 s of hover squares and arrows: 201 -> 9 board reads. Copy debug info: `state.filteredMutations`. *Unverified on chess.com's markup* (the watchdog stays the safety net).
- **A4 The ponder status is pushed** (`CV.IDLE_STATUS_PUSH`): each tab opens one `runtime.connect({ name: 'chessvision' })` port (reconnected when it drops); the background pushes `{ pondering, evalLine, found }` with the job's key on the port of the tab that started the job, only on change and at most every 250 ms (the check runs only while a job reports). The page stopped sending `aggroIdleStatus` (the handler stays for debug use and pages without a port). Gate met: 60 s of the opponent's turn with pondering, 60 -> 0 status messages. Debug: `background.idleStatus`.
- **A5 lichess removed** from `content_scripts.matches` and `permissions` (no code reads a lichess board; the owner confirmed `allowed-pages.txt` has no lichess entry).
- **B1 Engines start on first use and stop when idle** (`CV.LAZY_ENGINES`, `CV.ENGINE_IDLE_MS` 10 min). Nothing starts with the background page; `analyze`, `aggroIdle` and the new `{ type: 'warm', engine }` start an engine (`ensureStockfish` / `ensureAggro`); the page sends `warm` when Auto-play is on on an allowed page and when the engine setting changes. After 10 min without a request and without a connected tab, both main workers, every ponder worker (active, spare, stopping) and the compiled modules are dropped. The stop only runs with nothing in flight (no request, search, ponder job or top-up), and requests re-check the engine generation after waiting, so none sees a half-stopped engine; a request after a stop starts a fresh one (tested: first request, idle stop, a stop forced while a request waits, an engine switch). Debug counters survive; new `background.engines` (`starts`, `stops`, `ports`). Gate met (`background-sim`, fake workers, 5 runs): first move after `warm` 23-24 ms, 2.0.3 (started at load) 23 ms, without `warm` 37-39 ms. *Unverified:* memory in Firefox.
- **B2 Ponder spares released when nobody needs them** (`CV.PONDER_RELEASE_ON_DISCONNECT`): the last port gone (also at the B1 stop) -> `ponderWanted = false`, the job cancelled, the spares terminated; a tab that closes during its own job cancels that job. A new idle job makes them again.
- **C1 Fewer settings writes** (`CV.SETTINGS_FEWER_WRITES`): a slider previews in its tab while it moves (`opts.onPreview`) and stores once on release; a tab ignores the storage echo of values it already has; `render` re-places the panel (a forced layout) only when `overlayX` / `overlayY` / `overlayOpen` changed. Gate met: one drag over 11 steps, 11 -> 1 `storage.local.set`, 22 -> 0 `getBoundingClientRect`, the same value.
- **C2 Saved games: one key per game, written by the background.** `game:<id>` + the index `savedGameIds` (newest first); the page sends `saveGame` / `listGames` / `clearGames`, the background runs them one at a time for every tab (2.0.3: the whole list rewritten by the tab, serialised per tab only). Pruning keeps `mergeSaved`'s rules (`CV.mergeSavedIndex`: the same ids in the same order on 3 000 random cases, count and 4 MB size caps, a re-save in place) and deletes the keys that fall out. The panel re-reads the list only while *Game saving* is open (else on opening it); the settings listener ignores the game keys. One-way migration at the first start: the old `savedGames` list is written out as keys + index, read back, and only then removed; idempotent, tested interrupted after the write, with a game saved meanwhile, with a half-written copy and with a copy that does not read back. Gate met: one save with 50 games stored writes the game and the index (1 940 bytes; 2.0.3: the whole list, 81 007 bytes) and removes the oldest key. *Unverified:* the migration on a real Firefox profile (`background.savedGames.migrated`).
- **D1 Hidden tab: no per-step cursor waits** (`CV.HIDDEN_NO_STEP_WAIT`): while `document.hidden`, a cursor path's events are sent without a sleep per step (Firefox clamps background timers to ~1 s; a path has 8-38 steps); the pause before the move is one timer and stays. Harness with a fake hidden tab whose every timer is clamped to 1 s: the opponent's move -> our move 47.0 s -> 8.0 s (another run: 36.0 -> 8.0), 103 -> 23 timers. *Unverified in Firefox.*
- **D2 Cheaper hit-testing and geometry** (`CV.CHEAP_HIT_TEST`): `targetAt` asks `elementFromPoint` and falls back to `elementsFromPoint` only on the panel (its shadow host) or nothing; the board's rect is read once per move. Headless Chromium with the real panel over a mock board, open and collapsed: the same element at all 32 890 grid points (`tests/bench-hittest.js`). Move cycle: `getBoundingClientRect` 5 -> 1, `elementsFromPoint` 51 -> 0 (`elementFromPoint` 50). *Unverified in Firefox.*
- **D3 Clocks and names in one pass, cached** (`CV.DOM_CACHE`, `CV.DOM_CACHE_RESCAN_MS` 30 s): `readClocks` returns both clocks with the increment from one scan (Clock mode scanned twice); the clock, increment and name elements are re-read directly while they are in the page and valid (class unchanged, text parses), a fresh scan otherwise and every 30 s. The selection rules moved to `clock.js` (`pickClock`, `pickClocks`, `pickNames`) and equal the 2.0.3 code on 20 000 random candidate lists (`tests/clock-select.test.js`). *The selectors stay unverified on the real site.*
- **E1 Tracker gap matching** (`CV.TRACKER_FAST_MATCH`): in any matching sequence each ply's from-square ends up different from the start, so only moves from changed squares are tried, at both levels (`chess.legalMovesFrom`, which also returns the position after each move instead of applying it twice); a first ply leaving more than 4 squares wrong is not continued. The same results, in the same order, on 32 000 random cases (`tests/tracker-match.test.js`). `node tests/bench-pure.js`, 118 middlegame gaps: `matchTwo` 221.4 -> 4.3 ms, `matchOne` 7.3 -> 0.8 ms.
- **E2 chessmini** (`CV.CHESS_EARLY_EXIT`, `CV.REPLAY_CACHE`): `attacked()` without arrays / closures per call, the queen's directions and `apply()`'s squares built once, `hasLegalMove()` (first legal move) for `gameState` / `isMate`. `legalMoves` is unchanged: perft start d4 197 281, kiwipete d3 97 862, positions 3 / 4 / 5 (43 238 / 9 467 / 62 379), and a sha256 of every `legalMoves` list and game state over 17 654 positions equals 2.0.3's (`tests/perft.test.js`). 812 positions: `legalMoves` 22.7 -> 12.1 ms, `gameState` 25.2 -> 2.9 ms; perft(start, 4) 202 -> ~95 ms. Ponder jobs replay the game through `CV.createReplayCache` (only the plies since the last job; the same result as `replayUci`, tested): 40 jobs over an 80-ply game 46.5 -> 1.2 ms.
- **E3 Cheap tracker counters** (`CV.TRACKER_COUNTERS`): `tracker.counters()` and `tracker.history()` (the live list, sent or copied at once) instead of `info()`, which copied the moves and counted repetitions on every check; `info()` stays for the debug info.
- **F1 `tools/package.sh [--lean]`**: the runtime files only, checked after zipping (see *Development*): 6.39 MB, lean 3.85 MB (the whole repository zipped: 7.49 MB). `background.js` already survived a missing threaded build (new test).
- **Also fixed:** a flaky `background-sim` test (about one run in three on the unchanged 2.0.3 code): a Stockfish timer can fire 1 ms before `Date.now()` shows its time, so the hard-cap timer did not stop a delay search (the next info line did) and the debug "late" values could be -1.
- **Not done:** nothing; A5 was done after the owner's answer.

**2.0.4, measured** (`NODE_PATH=.build/node_modules node tests/bench-content.js`: every content script in jsdom on a mock chess.com board with player bars, against the real `background.js` with fake engines; the 2.0.3 column ran the same harness on the 2.0.3 files with `--root`. Idle = the opponent to move after 1. e4 e5 2. Nf3, nothing happens; counted after a 3 s settle):

| | 60 s idle, pondering off: 2.0.3 | 2.0.4 | 60 s idle, pondering on: 2.0.3 | 2.0.4 | one move cycle: 2.0.3 | 2.0.4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| board reads (`readPosition`) | 180 | **59** | 179 | **59** | 17 | **13** |
| document-wide `querySelector` / `All` | 167 | **32** | 167 | **32** | 12 | **5** |
| `getBoundingClientRect` | 0 | 0 | 0 | 0 | 5 | **1** |
| `elementsFromPoint` / `elementFromPoint` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 51 / 0 | **0 / 50** |
| `runtime.sendMessage` | 0 | 0 | 60 (status polls) | **0** | 7 | **3** |
| port messages to the page | - | 0 | - | 1 | - | 7 |
| `storage.local.set` | 0 | 0 | 0 | 0 | 0 | 0 |
| move played, recorded PGN, tracker history | | | | | a2a3 | the same |

Other scenarios: one slider drag (11 steps): `storage.local.set` 11 -> **1**, `getBoundingClientRect` 22 -> **0**. 10 s of hover churn (a hover square every 50 ms, an arrow every 500 ms): board reads 201 -> **9**. One move cycle in a hidden tab (every timer clamped to 1 s): 47.0 s -> **8.0 s**. One saved game with 50 stored: 81 007 -> **1 940** bytes written (`tests/saved-games.test.js`). Pure code (`node tests/bench-pure.js`): see E1 / E2.

*Not verified:* everything in real Firefox and on chess.com: the mutation filter against the real markup, the result-dialog check every 5 s, ports and the status push, `warm` and the idle shutdown (memory), the saved-games migration on a real profile, hidden-tab timing, `elementFromPoint` with the panel over the board, the clock / name caches.

**2.0.3** (fixes from the 2.0.2 debug info of a real phone, Firefox 163 on Android, which also confirmed JSPI, relaxed SIMD and the worker recycling in Firefox. Only the version changes in `manifest.json`. Each change has a constant that restores 2.0.2.)
- **Pondering no longer spins in forced lines** (`CV.PONDER_SETTLE`). The phone's dump showed one "until the opponent moves" job with 21 271 passes: the bot had one legal move and we then mated in one, so every reply search returned in under 3 ms and the next pass started at once (since 2.0.0; Stockfish showed 2 507 passes and depth 245, its ceiling, reached at once). A reply is now *settled* when a deepening-pass search ends in under a quarter of its slice and comes back no deeper than before (`CV.ponderSettled`): later passes leave it out, the next likely moves take its place, and the job ends once every ranked reply is settled. Pass 1 never settles (Stockfish's pass 1 is depth-limited on purpose). Test with a fake engine that answers every search at once with a mate: 5 passes and 40 searches in 1.2 s, then the job ends; 2.0.2: 199 passes and 814 searches and still running. Debug info: `ponder.settled`, `ponder.maxPasses`.
- **Stockfish ponder workers are reused while they stop** (`CV.SF_CLAIM_STOPPING`). The phone started 27 Stockfish workers for 31 ponder jobs. The next ponder job begins right after a hit (or with the early ponder) while the last job's workers are still answering `stop`; 2.0.2 started new workers for it and terminated the stopped ones afterwards as surplus. A new job now takes a worker that is still stopping (as 2.0.2's A7 does for AggroChess); its first step waits for the stop, and if the old search never ends a new worker takes its place in the job. jsdom page harness (3 games x 8 moves): worker starts per ponder job 0.88 -> 0.25 (the phone: 0.87), the same hits.
- **Stockfish timing in Copy debug info.** One search on the phone ran 4 752 ms with a 3 000 ms cap. `background.stockfish.lastSearch` now says why and when `stop` was sent (`stopBy`: info line / soft timer / hard timer / superseded; `stopAtMs`), how long the bestmove took after it (`replyAfterStopMs`), how late the timers fired, and when the last depth arrived; `overruns` counts searches that ended more than 250 ms after their cap (the last 5 kept in full), `kills` counts terminated workers by reason, `cancelMs` the last 20 ponder stops. In Node, Stockfish answers `stop` within 4 ms, so a late answer on a phone means a late timer or a starved worker; the next dump will say which.
- **`engine/NOTICE.txt`** lists the sha256 of the threaded Stockfish build (`stockfish-19-lite.js/.wasm`, used only with `sfThreads` > 1 where SharedArrayBuffer works; checked byte for byte against npm `stockfish` 19.0.1); `tests/notice.test.js` fails when a file in `engine/` is missing there.

**2.0.2** (faster engines, workers and pondering. Only the version changes in `manifest.json`. Engine binaries changed for the first time since 1.7.9, under the 2.0.2 rules: reproducible builds (`tools/build-aggrochess.sh`, `tools/build-stockfish.sh`), sha256 of every binary in `engine/NOTICE.txt`, pure speed-ups keep the bench signatures bit-identical, the old builds stay as fallbacks. Every behaviour change has a setting or constant that restores 2.0.0: `ponderHitTopUp` off, `aggroPonder` / `sfPonder` off, `boardDebounceMs` 80, `CV.AGGRO_PONDER_RECYCLE`, `CV.AGGRO_INTERRUPT`, `CV.WATCHDOG_STABLE_READ` false, `CV.AGGRO_SCAN_FLOOR_MS` 20.)
- **AggroChess source in the repository** (`engine-src/aggrochess/`): the 4.6.1 web package was not available, so its wrapper (`lib.rs`, `web_clock.rs`) was rebuilt from the shipped binaries on top of AggroChess v4.6.1 from GitHub. Accepted because it is indistinguishable from the 2.0.0 binaries: 145 scripted calls under a deterministic fake clock give identical answers and identical clock / random call counts (`node tests/bench-engines.js --diff`), and the bench signature is reproduced exactly (depth 12: 1 422 083 nodes, depth 8: 118 270). Byte-reproducible build (Rust 1.100.0, binaryen 132).
- **Explicit WebAssembly SIMD for AggroChess's NNUE** (SIMD build; bit-exact): +27-30% nodes per second.
- **TT index without a 128-bit multiply** (no `__multi3` call on wasm32; exact): speed within noise, kept.
- **`wasm-opt -O3`** for both AggroChess builds: 11% smaller, the same search, speed within noise.
- **Faster AggroChess start-up**: zeroed hash tables, nets read in place, warm-up with `think_depth(1)` (28 instead of 45 ms; 54 MiB less resident memory per fresh worker).
- **Small budgets honoured**: new exports `analyze_floor` / `think_floor`; the ranking scans of an AggroChess ponder job take the 5-12 ms they ask for (they took 20 ms each), so the pass ranks every move inside its window (`CV.AGGRO_SCAN_FLOOR_MS`).
- **Interruptible AggroChess (JSPI, feature-detected)**: the engine asks the page every 8 ms whether to stop; with `WebAssembly.Suspending` / `promising` the worker can receive `stop` meanwhile. A cancelled busy ponder worker is stopped (150 ms cap, then terminated) and recycled; a `late` reply search far from done is stopped and its move so far played (depth >= 8). Without JSPI (Firefox before ~153) nothing changes. *Not verified in Firefox.*
- **Stockfish with relaxed SIMD** (`engine/stockfish-19-lite-single-rsimd.js/.wasm`): chosen when a relaxed-SIMD probe validates, else the plain build; identical depth-14 signature, ~+30% nodes per second. *Not verified in Firefox* (relaxed SIMD on by default since ~146 per caniuse).
- **AggroChess ponder workers recycled** (`CV.AGGRO_PONDER_RECYCLE`): an idle worker keeps its hash instead of being terminated after every job; `clear` on a new game; the worker that searched the played line goes first.
- **Ponder hits never lose depth** (`ponderHitTopUp`, default on): the hit pause is drawn before the search and the main worker deepens the prepared reply through it (Stockfish: when recent searches reached more than the reply's depth in that time; AggroChess: when the pause is at least the reply's slice). The cursor aims at the prepared move and turns if the move changes. The next ponder job starts once the move is final.
- **Pondering on by default** (`aggroPonder`, `sfPonder`, 1 worker): see the cost note under AggroChess options.
- **Stable read for the watchdog; board debounce 80 -> 40 ms** (`CV.WATCHDOG_STABLE_READ`, `boardDebounceMs`).
- **Measured and not adopted**: an eval cache inside each search (the TT's stored eval already serves 28.9% of evaluation sites; the cache would catch 4.5% of the remaining calls; no measurable speed-up, gate +5%); an optional "peek" message during the stable read (a hit's answer is already immediate; the human pause dominates; cannot save the 15 ms the task asked for).

**2.0.2, measured** (Node 22, x86-64 container, 4 cores, ±15% run to run; interleaved builds, medians of 3-6 rounds; Chromium = headless Chromium 157 through Playwright):

| AggroChess (`node tests/bench-engines.js`) | 2.0.0 search (unchanged rebuild) | 2.0.2 |
| --- | ---: | ---: |
| bench signature, depth 8 / 12 (nodes) | 118 270 / 1 422 083 | identical, same moves |
| SIMD build, k nodes per second (`think(1000)`, 9 positions) | 686 (597-712) | **873** (816-957) |
| SIMD build, average depth at `think(100 / 300 / 1000)` | 12.22 / 14.67 / 17.78 | **12.67 / 15.33 / 18.67** |
| plain build, k nodes per second | 542 | 553 |
| binary size, SIMD / plain (bytes) | 2 070 888 / 2 069 099 | 1 836 746 / 1 841 645 |
| first `think_depth(1)` of a fresh instance | 27.6 ms | 24.2 ms |
| worker warm-up | 45 ms (`think(5)`) | 28 ms (`think_depth(1)`) |
| resident memory after a warm-up | +59.7 MiB | +5.3 MiB |
| one ranking scan asking for 12 ms | 20.2 ms | 12.1 ms |
| ranking pass, budget 1500 ms: moves ranked in the window, opponent's move in the top 1 / 3 / 5 / 8 (80 positions, opponent AggroChess 150 ms) | 24.8 of 33.9; 44 / 68 / 73 / 75% | 33.5 of 33.9; **55 / 74 / 85 / 88%** |
| interruptible (Chromium, JSPI): polling cost, stop latency | not interruptible | within noise (993 vs 976 k/s); median 5.6-6.3 ms, max 28-37 ms |

| Stockfish (`node tests/bench-engines.js --stockfish`, `tests/bench-delay-mode.js --only hit`) | 2.0.0 (`stockfish-19-lite-single`) | 2.0.2 (relaxed SIMD) |
| --- | ---: | ---: |
| depth-14 signature (nodes; moves d5e6 d2d3 e1g1 c4d5 c3b5 e4e5 f5d3 b4b2 f4f5 d4d8) | 748 260 | identical |
| k nodes per second (`go movetime 1000`), Node / Chromium | 537 (521-574) / 545 | **703** (630-745) / **776** |
| average depth, delay search stopped at 300 / 800 ms | 17.1 / 20.1 | 17.7 / 20.7 |
| start to the first `readyok` | 150 ms | 140 ms |
| depth played on a ponder hit with a pass-1 reply (10 positions) | 10.0 | 15.6 / 15.5 / 16.9 (top-up of 60 / 150 / 260 ms) |

| Pondering (simulations with fake engines: `tests/ponder-pool.test.js`, `tests/smoke-board.js`) | 2.0.0 | 2.0.2 |
| --- | ---: | ---: |
| AggroChess ponder workers started per move (2 workers, job ends before the opponent moves / until the opponent moves) | 2 / 2 | 1 / 2; with JSPI 0.25 / 0.25 |
| AggroChess jobs that got a still-starting worker, per move (same) | 1 / 2 | 1 / 2; with JSPI 0.25 / 0.25 |
| watchdog every 200 ms, two-step board updates: tracker gaps / ponder misses in 32 moves | 3 / 3 | 0 / 0 |
| bot update -> our first click, median (pause included; one-step updates, 3 x 8 moves), Stockfish / AggroChess | 331 / 378 ms | 319 / 370 ms |
| early-ponder lead (job start -> opponent's move), Stockfish / AggroChess | 1686 / 1730 ms | 1627 / 1697 ms (a top-up delays the job's start) |
| Stockfish hits that were deepened (top-up) | - | 7 of 21 hits |

*Not verified:* everything in real Firefox and on chess.com: JSPI and relaxed SIMD in Firefox (`background.stockfish.relaxedSimd`, `background.ponder.interrupt.mainInterruptible` in Copy debug info), the speed on a phone, the hit rate against real bots (the 88% of 1.8.0 was not re-measured: the fake engines answer every move in time), the extra round trip and the re-aimed cursor of a top-up on the real site, chess.com's real board-update pattern for the 40 ms debounce.

**2.0.0** (speed and engine strength. Only the version changes in `manifest.json`: no permission, CSP, COOP/COEP or engine binary change. Every behaviour change has a setting or constant that restores 1.8.0: `earlyPonder` off, `boardDebounceMs` 250, `sfSearchMode` `depth`, `ponderHitFast` off, `ponderUntilMove` off, `CV.AGGRO_DELAY_MATCH = false`.)
- **Early ponder** (`earlyPonder`, default on). The idle key is the move history (`CV.ponderKey`), so the ponder job for the position after your move starts as soon as the move is decided. The ponder state records when each job began and the lead time when the opponent moves (`background.ponder.lastLeadMs` / `avgLeadMs`). *Verified:* unit tests, background simulation (hit; a discarded move gives `miss`), jsdom smoke run (lead ~0.5 s -> ~1.15 s on the mock). *Not verified:* real chess.com.
- **Stable-read debounce** (`boardDebounceMs`, default 80 ms, was a flat 250 ms): two reads a frame + 20 ms apart must agree (`BS.signature`), at most 10 unstable retries in a row; `check()` reads the board once instead of twice. `state.unstableReads` in debug info. *Verified:* unit tests, jsdom smoke run. *Not verified:* chess.com's real update pattern.
- **Delay-matched search** (`sfSearchMode`, default `delay`). The human-like delay is drawn before the full search; Stockfish searches `go depth 64` and is stopped by `CV.sfShouldStop` (soft budget used and minimum depth done, or the hard cap). AggroChess: `max(Think time, softMs)`, with a clock never above `hard` (`CV.aggroBudget`). *Verified:* unit tests, simulation, benchmark below with the real engine (Node). *Not verified:* Firefox / phone speed.
- **Cursor during the pause**: `executeMove` = `aimMove` (glide to the from-square) + `finishMove`; with the curved cursor the glide runs while the pause runs, the position is re-checked before anything is clicked. *Verified:* jsdom smoke run (moves registered on the mock board). *Not verified:* chess.com's handling of the events.
- **Fast reply on ponder hit** (`ponderHitFast`, default on): quick delay range and the faster hand through `delayFor`'s new `fastReply` flag, not a quick category.
- **PV seeding** (Stockfish): the main search's last exact PV and `ponder` token are kept; the next ponder job gets `pv[2]` as an instant reply to `pv[1]` at depth - 2 (`CV.pvSeed`, depth >= 8) and searches `pv[1]` first; a stored reply is never replaced by a shallower one. AggroChess: its predicted move's reply is searched first by the first ready worker. *Verified:* unit tests, simulation.
- **Pondering until the opponent moves** (`ponderUntilMove`, `ponderMaxMs`, defaults on / 8 s): pass 1 = the 1.8.0 reply queue, then deepening passes from `CV.ponderDeepenPlan` (top `max(2, 2 x workers)` moves, slices doubling up to 4 s) with worker affinity; Stockfish deepening passes have no depth cap in Delay / Clock mode; a deeper running search is harvested on a hit. Debug info: `ponder.passes`, `ponder.hitDepths`, `ponder.harvestUpgrades`. *Verified:* unit tests, simulation. *Not verified:* memory / battery on a phone with an 8 s job, hit rate on real bots. Note: pass 1 keeps `go depth N movetime slice` also in Delay mode, so the first pass covers as many moves as in 1.8.0; only the later passes drop the depth cap.
- **AggroChess `late` wait**: `addRunning(uci, { startedAt, ms })`, `decide()` returns `runningMeta`; a reply search that ends within `min(400 ms, half the think budget)` (`CV.lateWaitMs`) is awaited and played as a ponder hit (`ponder.lateWaits` / `lateWaitHits`). `PONDER_STEPPED` stays off. *Verified:* unit tests, simulation.
- **Stockfish `clock` mode** (optional): `go wtime/btime/winc/binc` from both clocks (new `readOppClock`), JS stop at the `clock.js` hard limit, continued as a delay search if it ends before the pause is used. *Verified:* simulation. **Not verified: the clock selectors on the real site.**
- **Small fixes**: an AggroChess quick look that was not obvious is subtracted from the full think budget (floor 100 ms); the main Stockfish worker is warmed up before it is used (Node: ~20 ms, first depth-10 search 56 -> 39 ms); debug info `background.stockfish.searchMode`, `depthDone`, `softMs`, `elapsedMs`, `mainWarmMs`, `pvSeeds`.

**Delay-matched search, measured** (`node tests/bench-delay-mode.js`: Node 22, x86-64 container with 4 cores, the real `stockfish-19-lite-single` loader as a UCI process, 10 fixed middlegame positions, empty hash before each search, minimum depth 10; the stop includes the pipe round trip, which is why `soft 150` ends near 183 ms; the 40 ms margin covers it):

| search | mean depth | min depth | median ms | max ms | same move as depth 10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `go depth 10` (1.8.0) | 10.0 | 10 | 16 | 40 | - |
| delay, soft 150 ms | 14.2 | 11 | 183 | 185 | 10/10 |
| delay, soft 300 ms | 15.8 | 12 | 318 | 319 | 8/10 |
| delay, soft 500 ms | 17.0 | 15 | 545 | 548 | 7/10 |
| delay, soft 800 ms | 18.1 | 16 | 816 | 819 | 7/10 |

With the default delay (300-800 ms) the move is played at the same time as in 1.8.0 but from a search about 6-8 plies deeper. A phone is several times slower, so expect fewer plies there.

**1.8.0** (Stockfish: pondering pool, shared module, optional clock cap and threads. Only the version changes in `manifest.json`: no permission, no CSP change. Defaults leave Stockfish behaving as in 1.7.9.)
- **Stockfish pondering** (`sfPonder`, `sfPonderMs`, `sfPonderWorkers`, `sfPonderHashMb`; off by default). Same pool, shared ponder state, token / deadline logic and hit / miss / late accounting as AggroChess; the main Stockfish worker is never used for idle work. Cancel is `stop` + `isready` (terminate only after 1.5 s without an answer). Ranking by one MultiPV search (8 lines), reply searches from one shared queue, one legal move = think about it for the whole time, a running reply search is harvested when the opponent plays that move and it is already at depth 8. Failure handling as for AggroChess (start timeout, `onerror`, error cooldown, a failing worker drops out, the main engine is unaffected).
- **Shared compiled module** through the new `engine/sf-worker.js` (the shipped Stockfish loader is untouched): the `.wasm` is compiled once (`compileStreaming`, then `fetch` + `compile`), posted to the wrapper, and used by the loader's own wasm step. Start order for every Stockfish worker: wrapper + module, loader directly, asm.js (main worker only).
- **Warm spares**: a ponder worker is warmed up before it counts as ready and spares exist only while pondering is wanted and no real search is running; a new game sends them `ucinewgame`.
- **`sfThreads`** (default 1) and the threaded build `engine/stockfish-19-lite.js/.wasm` (byte-identical copies from the npm package, `stockfish@19.0.1`). A runtime test of `SharedArrayBuffer` / `Atomics` / shared memory (shown in Copy debug info) decides; any failure keeps the single-thread engine and is not retried. **No manifest, CSP or header change was made; none is needed for the code to run, but whether Firefox allows SharedArrayBuffer in the background page is unverified.**
- **`sfUseClock`** (default off): caps the full search with the clock budget of `clock.js` (never more than a quarter of the remaining time), combined with `sfMaxMs`.
- `setoption MultiPV` is only sent when the value changes. New tests (`tests/stockfish-pool.test.js`, additions to `tests/ponder.test.js`); older tests unchanged and green. New `tests/bench-stockfish.js`.
- **What was measured and not changed** (details below): Hash 64 / 128 for the main worker (no gain), ponder-hit reuse by swapping roles (+0.25 ply), UCI pondering with `go ponder` (hit rate 52% against 88% for the queue), Move Overhead (no effect with `go depth` / `movetime`).

**Measured in Node 22.23 on 1 CPU core (Intel Xeon @ 2.10 GHz), engine `stockfish-19-lite-single` in worker_threads. Node/V8 only: not Firefox, not a phone. The machine has 1 core, so every number about several workers shows time-slicing, not a speed-up.**

| Start-up and memory (median) | before (1.7.9) | after (1.8.0) |
| --- | ---: | ---: |
| cold worker, creation to `readyok` (Hash 32) | 144 ms, paid when needed | 144 ms, paid in the background by a warm spare; a ready spare starts at once |
| warm-up | none | 28 ms (before the spare counts as ready) |
| first search, `movetime 30` | 33.2 ms | 31.3 ms after warm-up (the repeat costs 31.0) |
| V8 compile of the `.wasm` per extra worker | 4.7 ms (lazy in V8; Firefox compiles up front, not measured) | once for all workers |
| memory per worker (RSS growth) | - | 58 MiB (Hash 16), 74 (32), 106 (64), 170 (128) |

| Depth of the first search of a fresh worker, mean of 5 positions x 3 | 150 ms | 500 ms | 1500 ms |
| --- | ---: | ---: | ---: |
| cold (1.7.9, no warm-up) | 11.7 | 16.8 | 20.1 |
| after the warm-up | 12.9 | 17.1 | 20.3 |

The warm-up helps the very first 150 ms search (mostly one position, 8.0 -> 10.7, probably the engine code still being optimised) and is within noise at 500 / 1500 ms. Nodes per second of a warmed worker: 177k (150 ms), 371k (500 ms), 451k (1500 ms). **Warm and cold agree exactly:** with `go nodes 60000` and Threads 1, 14 of 14 searches (warm vs cold, and after `stop` + `ucinewgame` vs cold) gave the same bestmove, score, depth and node count (so the warm-up and the stop-cancel leave no state behind). Concurrent workers at 500 ms, mean depth per worker: 17.8 (1), 16.3 (2), 15.2 (3), on 1 core.

| Ponder hit rate (48 positions after our move, 31.9 legal opponent moves on average, simulation) | top 1 | top 3 | top 5 | top 8 |
| --- | ---: | ---: | ---: | ---: |
| opponent AggroChess 150 ms: per-move scan 12 ms (401 ms wall) | 38% | 73% | 88% | 96% |
| opponent AggroChess 150 ms: MultiPV 8, 120 ms (121 ms wall) | 46% | 77% | 88% | 94% |
| opponent AggroChess 150 ms: the engine's own UCI `ponder` move | 52% | - | - | - |
| opponent Stockfish depth 9 (same engine family, optimistic): MultiPV 120 ms | 71% | 92% | 98% | 98% |
| opponent Stockfish depth 9: scan 12 ms | 56% | 81% | 92% | 98% |

At a 1500 ms ponder time with a 250 ms reply slice the model gives room for 4-5 replies with 1 worker (MultiPV: 5, scan: 4), 8-10 with 2 and 12-15 with 3 (workers assumed parallel). Hit rate at that capacity, opponent AggroChess: 1 worker 77-81% (MultiPV 60-120 ms) against 75% (scan 12 ms); 2 workers 88-94% against 88%; 3 workers 90% against 100% (scan 12 ms). Against a random-move opponent (floor): 1 worker 23% (MultiPV) vs 13% (scan); 3 workers 44% vs 54%. So MultiPV ranks better and costs a third of the CPU with 1 worker (the case that matters on a phone); with 3 workers the scan ranks the whole move list and is slightly better against very weak opponents. `SF_RANK_MODE` is `'multipv'`; switch it to `'scan'` if you mostly use 3 workers against weak bots. The single-move UCI ponder (`go ponder` / `ponderhit`) would cover one move (52% hit, same as the top 1 above) while the queue covers 4-5 (88%), so it was **not implemented**.

| Move quality (30 positions; loss in cp against a depth-14 best move, moves scored at depth 12) | mean loss | losing > 100 cp | same move as the normal search |
| --- | ---: | ---: | ---: |
| normal search, `go depth 10` | 2.8 | 0 | - |
| ponder reply, `go depth 10 movetime 250` | 2.4 | 0 | 30 / 30 |
| ponder reply stopped after 60 ms (harvest) | 3.4 | 0 | 29 / 30 |

On these positions the ponder replies were not weaker than the normal search (sample is small; this is not a strength rating). Main-worker hash at equal time (500 ms, 16 positions): depth 17.19 / 16.81 / 16.88 and 405k / 381k / 383k nodes/s for 32 / 64 / 128 MB: **no gain, the main hash stays 32 MB and there is no setting for it.** Ponder-hit reuse (next real search, 250 ms, 16 positions): depth 15.31 on the ponder worker that searched the position, 15.06 on the main worker with its older hash, 14.31 cold: +0.25 ply for the role swap, **not implemented**. Threaded build (`stockfish-19-lite`, Node): it runs, depth 17.8 / 15.6 / 14.2 for Threads 1 / 2 / 4 and 484k / 485k / 493k nodes/s at equal time, which on this **1-core** machine only shows time-slicing; no speed-up was or could be measured.

- **Not done, and why:** Move Overhead (only used with `wtime`/`btime`; the extension sends `depth` / `movetime`); stopping pondering when the opponent replies faster than a minimum slice (the opponent's speed is unknown); "skip the search when pointless" (one legal move, recapture, promotion, mate in 1 already go through the quick-reply path; a prepared reply is the new case, done); batching `postMessage` and info parsing (the main worker already parses `info` only with MultiPV above 1; ponder workers parse the few lines they get); SIMD: the shipped lite-single wasm was not scanned for v128 opcodes and no SIMD gain is claimed; true `go ponder`; swapping the roles of ponder and main worker.
- **Not tested:** real Firefox and Firefox for Android (the wrapper worker with `importScripts`, `compileStreaming` on a `moz-extension://` URL, `postMessage` of a Module, memory of 3 Stockfish workers on a phone, the time `stop` takes there), whether Firefox allows `SharedArrayBuffer` / threaded workers in the background page (so whether `sfThreads` above 1 ever starts), the hit rate against real chess.com bots (the simulation used AggroChess, Stockfish and random moves), the panel's new section, `sfUseClock` with the real chess.com clock.

**1.7.9** (AggroChess engine path faster; nothing else changed. Only the version changes in `manifest.json`: no permission, no CSP change.)
- **Ponder worker pool** (`aggroPonderWorkers`, 1-3, default 1 = the old behaviour; capped at `max(1, hardwareConcurrency - 1)`; about 50 MiB per worker). The workers take opponent moves from one shared queue for the ranking pass and for the reply searches; the token / deadline / overrun checks apply to every worker; a miss, a late reply, a new game or switching pondering off terminates all of them; a real search never waits for a ponder worker. The ponder state keeps a *set* of running moves (the old `setRunning` still works) and `decide()` also says whether a worker was on the very move the opponent played. A failing worker drops out and the others finish the job. Small fix: a real request while a job had no entry yet (evaluation line still running) did not stop the ponder workers; it does now.
- **Shared compiled module + warm spare.** `background.js` compiles the `.wasm` once (`compileStreaming`, falling back to `fetch` + `arrayBuffer`) and posts the module to every worker, which only instantiates it; without a module (or if cloning or instantiating throws) the worker fetches the file as before. Before `ready` a worker now runs a warm-up (`set_position` of a non-book middlegame FEN, `think(5)`, `clear_hash`, `set_position('')`), so the engine's lazy initialisation (net, book, hash table) is not paid inside the first real search. If the engine traps in the warm-up, a clean second instance is used. After ponder workers are killed, warmed replacements are made (only while pondering or the evaluation line is on, never more workers in total than the cap, and not while a real search is running, so they cannot take CPU from it). Start timeout, `onerror`, cooldown and think timeout work as before.
- **Engine: AggroChess 4.6.1 (was an older build) in two builds.** `engine/aggrochess.wasm` and `engine/aggrochess-simd.wasm` (simd128); `background.js` picks the SIMD one when `WebAssembly.validate` accepts a tiny SIMD module and compiles it, else the plain one. Both come from the 4.6.1 web source with a small patch (clock polled every 256 nodes instead of 1024; new exports `set_tt_mb(mb)` and `think_depth(depth, ms)`). The playing code is untouched. **This replaces the older engine binary that 1.7.8 shipped**: on 5 positions x 3 runs at 300 ms the first move was the same as the old binary's in 15 of 15 searches, but that is not a strength test.
- **New setting `aggroPonderHashMb`** (4-64 MB, default 32): hash size of the ponder workers only, so more of them fit on a phone. The main worker is unchanged.
- **Stepped ponder replies (off).** `think_depth` lets a ponder reply be searched one depth at a time, each finished depth being a usable partial reply. It is wired in behind `PONDER_STEPPED = false` at the top of the ponder section of `background.js`, because replies from it have not been compared with `think(ms)` replies for strength. Cancelling still terminates the worker (the pool rules above), so the "cancel between depths and keep the hash" idea is not used.
- **New `tests/bench-aggro.js`** (see Development) and tests for the pool, the hand-off and its fallbacks, the SIMD choice, the hash size, the stepped path, the worker's warm-up and `ponder.test.js` additions. All earlier tests unchanged and green.
- **Measured in Node 22 on 1 CPU core of a 2.3 GHz Xeon (V8, not Firefox; numbers vary by machine):**

| Start-up, median of 7 (ms) | 1.7.8 | 1.7.9 |
| --- | ---: | ---: |
| instantiate in each worker | 8.2 (from bytes) | 1.0 (shared module) |
| warm-up before `ready` | - | 61 |
| first search (budget 30 ms), wall | 55.4 | pays no lazy init |
| the lazy init inside that first search | 21.8 | ~0 |

(V8 compiles lazily, so the compile cost, 0.6 ms here, is under-stated; Firefox compiles up front.)

| Depth of the first search of a fresh instance, mean of 5 positions | 150 ms | 500 ms | 1500 ms |
| --- | ---: | ---: | ---: |
| 1.7.8 (compiled from bytes, no warm-up) | 11.6 | 14.2 | 16.8 |
| 1.7.9 (shared module + warm-up) | 11.6 | 14.4 | 16.8 |

No depth gain was measurable (the lazy init is 20-60 ms, once per worker); the gain is that the first search no longer loses that time, and that a replacement ponder worker is ready before it is needed. **Warm-up leaves no trace:** with a deterministic clock and random source, a warmed-up instance gave exactly the same move, score, depth and flags as a cold one in 16 of 16 searches (both builds; includes the warm-up position itself and positions with move history). Concurrent instances, 500 ms, mean depth per instance: 14.8 (1), 13.0 (2), 12.2 (3), but this machine has **1 core**, so that only shows time-slicing; it says nothing about a multi-core phone.

| AggroChess build (Node, same work) | time for identical searches | identical results |
| --- | ---: | ---: |
| plain vs SIMD | SIMD took 0.83-0.86 of the time in two orders (plain vs plain control: 0.95, so about 5% noise) | 15 / 15 (move, score, depth, number of clock polls) |

SIMD therefore looks about 15% faster in V8. **Not measured: Firefox, Firefox for Android, ARM.**
- **Clock polling:** the clock is now read every 256 nodes (was 1024): about 3 times as many calls (1996 vs 685 per second at 150 ms), 99th-percentile gap between reads 1.6 ms instead of 6.8 ms. The 50 ms overrun seen in the browser was **not reproduced in Node** (overrun past the budget was at most 1.4 ms before and 4.5 ms after over 40 searches at 100/200 ms), so no overrun gain is claimed.
- Not tested: real Firefox (module hand-off by `postMessage`, `WebAssembly.compileStreaming` on a `moz-extension://` URL, `WebAssembly.validate` of the SIMD probe, memory use of 3 ponder workers on Android, the hit rate with more workers), the real chess.com page.

**1.7.8**
- **PGN recorder rewritten.** The recorder now keeps every board position that was seen and rebuilds the moves when the game is built. Missed moves (a gap between two reads) are reconstructed at the end by searching the legal move sequences between the earlier and the later position, with all later positions as context (side to move, last-move square, the bot's announced moves). Before, a gap was guessed on the spot, wrongly, and the following moves were then recorded from a wrong position, which produced illegal PGN that chess.com rejected.
- Moves you play by hand while Auto-play is paused are recorded like any other; only the bot's moves count for sacrifices, matched by position and move so they also count inside a reconstructed gap.
- The PGN is plain (no `{gap}` comments); it has the full seven-tag roster, and two optional headers (`ChessVisionReconstructedPlies`, `ChessVisionIncomplete`). SAN checked for check / mate markers, promotions, castling, en passant and disambiguation.
- The live history tracker (used for the engines) no longer accepts a two-ply explanation when the side to move says it cannot be one.
- **Maia-3 removed completely:** the `maia3` engine option, its three settings (`maiaElo`, `maiaOppoElo`, `maiaTemperature`), `maia.js`, `tests/maia.test.js`, `tools/`, the ONNX model and the onnxruntime-web files in `engine/`. The package shrinks by about 61 MB. A stored `engine: maia3` setting is ignored and AggroChess is used. `engine/NOTICE.txt` was not edited and still lists the Maia-3 and onnxruntime-web components; remove those entries by hand.
- `chessvision-project-summary.md` is part of the zip and is updated with every change.
- New test: `tests/recorder.test.js` (the reported game, sparse snapshots, castling / promotion / en passant in gaps, takeback, new game, stray reads, unreachable positions). Not tested: the real chess.com page, real Firefox.

**1.7.2**
- Pondering prepares replies for many opponent moves inside the ponder time (ceiling) and uses whatever was found when the opponent moves; the status shows the number of replies found.
- Brilliant layer c (colour match) built; new host permission `*://*.chesscomfiles.com/*` (images only, fetched by the background page).
- Panel header: the "ChessVision" title is gone and "waiting for opponent" is now "WFO", so the pondering state is readable while the panel is collapsed.
- AggroChess fails cleanly: a worker that errors before `ready`, raises `onerror` or does not start within 15 s makes the move request return `AggroChess: ...` (shown in the panel in the error tone) instead of waiting forever; a failed worker is not re-created for 15 s, then retried with a fresh one. Every think is guarded by a timeout (3x the requested time plus 4 s); on timeout the stuck worker is terminated and re-created.
- History: Stockfish and AggroChess get the game's start and moves (repetition, 50-move rule); correct halfmove and fullmove numbers in the FEN; takebacks no longer count as new games. New pure module `boardstate.js` holds the board logic that used to be in `content.js`.
- Clock: AggroChess sizes its search from your clock (`aggroUseClock`, default on).
- AggroChess's hash is cleared on a real new game; new **Clear engine memory** button.
- The panel no longer blocks moves when it is dragged over the board (synthetic events skip it).
- **AggroChess options** group: clock, pondering on the opponent's time with a separate killable worker, evaluation line, position verification.
- Game recording to PGN, sacrifice counter (AggroChess's own flag), piece-type toggles, automatic saving rule, saved games list with download / copy, best-effort brilliant-move count (untested on the real site).
- Version strings unified (the content script said 1.3.0; it now reads the manifest). The manifest change is the version and the new content scripts in the list; no permission or CSP change. New tests: `boardstate`, `clock`, `ponder`, `pgn`; `stockfish.test.js` gained history-command and AggroChess-failure cases (the existing cases are unchanged).
- Not tested: the real chess.com page (clock selectors, player names, result dialog, brilliant popup), real Firefox, the Blob download, the AggroChess sacrifice flag on a real game, takebacks on the real site, ponder hit rate, the panel-over-the-board fix.

**1.6.0**
- Stockfish now runs as WebAssembly: Stockfish.js 19, lite NNUE net, single thread (`engine/stockfish-19-lite-single.js` + `.wasm`, GPL-3.0, see `engine/NOTICE.txt`). The multi-thread builds are not used (they need cross-origin isolation). The old `engine/stockfish-19-asm.js` stays as an automatic fallback if the wasm worker errors or does not answer `readyok` within 30 s; the active engine is logged in the background console.
- The search state is no longer cleared on every move: `ucinewgame` is sent only when a new game starts (first request, the standard start position, or more pieces than the previous request), detected in `background.js` from the FEN.
- `setoption name Threads value 1` and `setoption name Hash value 32` are sent once after start-up, before `isready`; the engine's option list is checked (a missing `Threads` option on the asm fallback is ignored).
- New optional setting **Stockfish max think time** (`sfMaxMs`, 0 = off, default 0, 0-10000 ms): `go depth N movetime M` when above 0. Included in Export/Import and the settings table. Quick replies are unchanged.
- If Stockfish cannot be started at all, the panel shows `Stockfish: could not start (...)` instead of waiting forever.
- Node check, 2 positions (start, Kiwipete), 1 CPU core, `ucinewgame` before each run, two runs: asm.js 19 took 0.4-7.8 s for depths 10-16 (about 23 s in total), WebAssembly Stockfish.js 18 lite 0.02-0.35 s (about 1.0 s in total; measured before the switch to the 19 lite build, which was not re-timed). The two engines search different node counts, so compare times, not nodes/s. Strength was **not** measured. Not tested: real Firefox, the wasm worker inside the extension, the asm fallback in a browser, timings on a real machine.
- No manifest permission or CSP change (the existing CSP already has `'wasm-unsafe-eval'`). New test: `tests/stockfish.test.js`.

**1.3.0**
- On-page control panel replaces the popup for all settings.
- Human-like play: natural delays, rare pauses, curved cursor, off-centre clicks, click/drag/mixed input, Stockfish imperfection.
- Quick replies for forced moves, recaptures, promotions and endgame pawn runs, and mate in one.
- Adjustable watchdog; changes arriving during a move are no longer dropped; stuck attempts time out.
- Auto-play only runs on pages listed in `allowed-pages.txt` (default: chess.com computer-bot pages).
- Drag moves fall back to clicks automatically when they do not register.
- Maia-3 as a third engine (`maia3`, removed in 1.7.8): runs the Maia-3 ONNX network locally with onnxruntime-web, loaded on first use; move choice masked to legal moves with temperature sampling; new settings Maia-3 rating, Opponent rating and Temperature (600-2600 / 0-1); replaces Imperfection for that engine. Adds about 46 MB (23M model) and 15 MB (runtime). Maia-3 and its ONNX export are AGPL-3.0; onnxruntime-web is MIT (see `engine/NOTICE.txt`).
- Game-over detection (checkmate, stalemate, result dialog) and per-game state reset.
- Tools & backup: export/import settings, copy debug info.
- GitHub Actions workflow for the unit tests; GPL-3.0 `LICENSE`.

**1.2.0** Initial version in this repository.

## License

GNU General Public License v3.0, see [`LICENSE`](LICENSE). The bundled engines in `engine/` are also GPL-3.0 (see `engine/NOTICE.txt`), which is why the extension's own code uses the same licence. Since 2.0.10 AggroChess's net (`aggro.nnue`, B50) was trained in part on Leela Chess Zero training data (Open Database License v1.0, contents under the Database Contents License v1.0); the credit is in `engine/NOTICE.txt`.

The Stockfish.js 19 WebAssembly files (`stockfish-19-lite-single.js` / `.wasm`, GPL-3.0) are listed with their source and checksums in `engine/NOTICE.txt`; both files come from the npm package `stockfish` 19.0.1 (`bin/`).
