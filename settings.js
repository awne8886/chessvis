// Shared settings: defaults, limits and validation.
// Loaded by the content scripts and by the popup (isolated world, shared `CV` namespace).
(function (root) {
  'use strict';
  const CV = (root.CV = root.CV || {});

  CV.DEFAULTS = {
    // --- core ---
    enabled: false,
    engine: 'aggro',          // 'aggro' | 'stockfish'
    depth: 10,                // Stockfish search depth
    sfMaxMs: 0,               // Stockfish max think time per move in ms (0 = off: search to the full depth)
    thinkMs: 1000,            // AggroChess think time
    minDelay: 300,            // ms, lower bound of the pre-move delay
    maxDelay: 800,            // ms, upper bound of the pre-move delay

    // --- human-like play ---
    humanize: true,           // master switch for the block below
    delayStyle: 'natural',    // 'natural' | 'uniform'
    hesitation: true,         // rare, longer pauses
    mouseMove: true,          // cursor glides along a curved path
    clickOffset: true,        // click a random spot inside the square, not the centre
    inputMode: 'click',       // 'click' | 'drag' | 'mixed'
    imperfection: 0,          // % chance per move of a near-best alternative (Stockfish only)

    // --- quick replies ---
    quickReplies: true,       // master switch for the block below
    quickOnlyMove: true,      // only one legal move
    quickRecapture: true,     // retake the piece that just captured
    quickPromotion: true,     // promotion and passed-pawn runs in endgames
    quickMate: true,          // mate in one
    quickMinDelay: 80,        // ms
    quickMaxDelay: 300,       // ms
    quickThinkMs: 300,        // ms, reduced AggroChess budget when a move looks obvious

    // --- watchdog ---
    watchdogMs: 1000,         // how often the board is re-read, whatever the DOM says

    // --- AggroChess options (shown only when the engine is AggroChess) ---
    aggroUseClock: true,      // size the search from my chess.com clock (think_clock) when a clock can be read
    aggroPonder: true,        // think on the opponent's time with a second, killable worker (2.0.2: on by default; false = 2.0.0)
    aggroPonderMs: 1500,      // ms of pondering per opponent move
    aggroPonderHashMb: 32,    // hash table of each ponder worker in MB (32 = the engine's own size; lower fits more workers on a phone)
    aggroPonderWorkers: 1,    // ponder workers working through the opponent's moves together (~50 MiB each; capped by the CPU count)
    aggroThreads: 1,          // 2.0.7: search threads of the main AggroChess search (Lazy SMP); above 1 only with SharedArrayBuffer
    aggroHashMb: 32,          // 2.0.7: the main hash table in MB (32 = 2.0.6); with shared pondering the one table of every instance
    // 2.0.8: engine tuning (set in every AggroChess worker at run time; the defaults are AggroChess's own = 2.0.7)
    aggroDeepMinMs: 4000,     // hard limit (ms) from which deep mode is on (Tal's look's companions: forcing lines, mate prover, rescue, fortress)
    aggroLookMinMs: 4000,     // hard limit (ms) from which Tal's look runs
    aggroPressureStart: 20,   // full move from which the sacrifice appetite grows until AggroChess has sacrificed in the game
    aggroAfterSacBonus: 60,   // sacrifice bonus once AggroChess has already sacrificed in the game
    aggroRescueTtMb: 64,      // hash (MB) of the rescue look's search for each move it checks
    aggroDevOptions: '',      // 2.0.8, experimental: upstream's AGGRO_DEV knobs, "x_name value" per line ('' = off)
    aggroShowEval: false,     // show a short evaluation line while the opponent is thinking
    aggroVerify: false,       // compare the engine's position with the page's (warn only)
    aggroHybridCheck: false,  // opt-in "Sound Tal": quick Stockfish blunder-check on AggroChess's chosen move
    aggroHybridToleranceCp: 180, // max centipawn drop vs Stockfish top move allowed before falling back
    aggroHybridMs: 100,       // time budget (ms) for the quick Stockfish blunder-check

    // --- Stockfish options (shown only when the engine is Stockfish) ---
    sfUseClock: false,        // cap the search with a budget sized from my chess.com clock (never more than a quarter of what is left)
    sfPonder: true,           // think on the opponent's time with extra Stockfish workers, never the main one (2.0.2: on by default; false = 2.0.0)
    sfPonderMs: 1500,         // ms of pondering per opponent move (a ceiling)
    sfPonderWorkers: 1,       // ponder workers sharing the opponent's moves (capped by the CPU count; each costs wasm memory + its hash)
    sfPonderHashMb: 16,       // hash table of each ponder worker in MB (the main worker keeps 32)
    sfThreads: 1,             // search threads of the MAIN worker; above 1 only with the threaded build and only if the browser allows SharedArrayBuffer
    sfHashMb: 32,             // 2.0.6: hash table of the MAIN worker in MB (32 = 2.0.5; the ponder workers keep sfPonderHashMb)

    // --- 2.0.0: speed (both engines unless noted) ---
    earlyPonder: true,        // start pondering the moment our move is decided, not when the board shows it (false = 1.8.0)
    boardDebounceMs: 40,      // wait after a board change before the stable-read check (2.0.2: 40; 80 = 2.0.0, 250 = the 1.8.0 timing)
    ponderUntilMove: true,    // keep pondering (deepening the likely replies) until the opponent moves, up to ponderMaxMs (false = the *PonderMs budget, 1.8.0)
    ponderMaxMs: 8000,        // ceiling of a ponder job with ponderUntilMove
    ponderHitFast: true,      // a ponder hit is answered with the quick delay and the faster hand (false = 1.8.0: normal delay)
    ponderHitTopUp: true,     // 2.0.2: on a ponder hit the main worker searches on through that pause when it can go deeper than the prepared reply (false = 2.0.0)
    sfSearchMode: 'delay',    // Stockfish full search: 'depth' (1.8.0: go depth N) | 'delay' (search through the human-like pause, depth = minimum) | 'clock'

    // --- game recording and saving ---
    saveWithSacrifices: false,       // save a finished game when its counted sacrifices reach the threshold
    saveSacrificeThreshold: 3,
    saveEveryGame: false,            // save every finished game
    sacrificeTypePawn: true,         // which sacrificed piece types are counted (the type of the piece that moved)
    sacrificeTypeKnight: true,
    sacrificeTypeBishop: true,
    sacrificeTypeRook: true,
    sacrificeTypeQueen: true,
    maxSavedGames: 50,
    countBrilliants: false,          // best effort: read chess.com's post-game popup
    brilliantWaitSec: 4,

    // --- overlay UI ---
    overlayOpen: true,
    overlayX: null,           // null = default corner
    overlayY: null,
  };

  // [min, max, step]
  CV.LIMITS = {
    depth: [1, 20, 1],
    sfMaxMs: [0, 10000, 100],
    thinkMs: [200, 5000, 100],
    minDelay: [0, 3000, 50],
    maxDelay: [0, 3000, 50],
    imperfection: [0, 30, 1],
    quickMinDelay: [0, 1000, 10],
    quickMaxDelay: [0, 1500, 10],
    quickThinkMs: [100, 2000, 50],
    watchdogMs: [200, 5000, 100],
    boardDebounceMs: [0, 300, 10],
    aggroPonderMs: [200, 5000, 100],
    aggroPonderWorkers: [1, 7, 1],   // 2.0.5: 7 (was 3); the effective count is still capped at cores - 1
    aggroPonderHashMb: [4, 64, 4],
    sfPonderMs: [200, 5000, 100],
    sfPonderWorkers: [1, 7, 1],
    sfPonderHashMb: [4, 64, 4],
    sfThreads: [1, 7, 1],            // 2.0.6: 7 (was 4); the effective count is still capped at cores - 1
    sfHashMb: [16, 256, 16],
    aggroThreads: [1, 7, 1],         // 2.0.7: the effective count is capped at cores - 1, and 1 without SharedArrayBuffer
    aggroHashMb: [16, 256, 16],      // 2.0.7: capped further by the shared memory's maximum (CV.aggroHashCap)
    aggroDeepMinMs: [500, 10000, 100],   // 2.0.8
    aggroLookMinMs: [500, 10000, 100],
    aggroPressureStart: [1, 60, 1],
    aggroAfterSacBonus: [0, 300, 10],
    aggroRescueTtMb: [4, 64, 4],
    aggroHybridToleranceCp: [50, 500, 10],
    aggroHybridMs: [30, 300, 10],
    ponderMaxMs: [1000, 30000, 500],
    saveSacrificeThreshold: [1, 20, 1],
    maxSavedGames: [5, 200, 1],
    brilliantWaitSec: [1, 15, 1],
  };

  CV.ENUMS = {
    engine: ['aggro', 'stockfish'],
    delayStyle: ['natural', 'uniform'],
    inputMode: ['click', 'drag', 'mixed'],
    sfSearchMode: ['depth', 'delay', 'clock'],
  };

  // Returns a cleaned copy of `obj`: unknown keys dropped, numbers clamped, enums checked.
  CV.sanitize = function (obj) {
    const out = {};
    for (const k of Object.keys(CV.DEFAULTS)) {
      if (!(k in obj)) continue;
      const v = obj[k], def = CV.DEFAULTS[k];
      if (CV.LIMITS[k]) {
        const n = Number(v);
        if (!Number.isFinite(n)) continue;
        const [lo, hi, step] = CV.LIMITS[k];
        const dec = (String(step).split('.')[1] || '').length;   // 0.05 -> 2: avoids 0.30000000000000004
        out[k] = +Math.min(hi, Math.max(lo, Math.round(n / step) * step)).toFixed(dec);
      } else if (CV.ENUMS[k]) {
        if (CV.ENUMS[k].includes(v)) out[k] = v;
      } else if (typeof def === 'boolean') {
        out[k] = !!v;
      } else if (k === 'overlayX' || k === 'overlayY') {
        out[k] = Number.isFinite(Number(v)) && v !== null ? Number(v) : null;
      } else if (k === 'aggroDevOptions') {
        out[k] = CV.parseAggroDevOptions(v).text;     // 2.0.8: only well-formed lines are kept
      }
    }
    return out;
  };

  // ---- Stockfish helpers (pure; used by background.js) ----
  const SF_START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  const fenPlacement = (fen) => String(fen || '').split(' ')[0];

  // Number of pieces on the board in a FEN.
  CV.sfPieceCount = function (fen) {
    return (fenPlacement(fen).match(/[a-zA-Z]/g) || []).length;
  };

  // True when a request starts a new game: the engine has not searched yet, the position is the standard
  // start position, or there are more pieces than in the previous request (pieces never come back in one game).
  // Only then is `ucinewgame` sent; within a game the search state (hash table) is kept.
  CV.sfIsNewGame = function (prevCount, fen) {
    if (prevCount === null || prevCount === undefined) return true;
    return fenPlacement(fen) === SF_START_PLACEMENT || CV.sfPieceCount(fen) > prevCount;
  };

  // The UCI `go` command. maxMs 0/invalid = depth only; otherwise whichever limit is reached first stops the search.
  CV.sfGoCommand = function (depth, maxMs) {
    const [dlo, dhi] = CV.LIMITS.depth, [mlo, mhi] = CV.LIMITS.sfMaxMs;
    const d = Math.min(dhi, Math.max(dlo, Math.round(Number(depth)) || CV.DEFAULTS.depth));
    const m = Math.min(mhi, Math.max(mlo, Math.round(Number(maxMs)) || 0));
    return 'go depth ' + d + (m > 0 ? ' movetime ' + m : '');
  };

  // Keeps min <= max for the two delay pairs.
  CV.fixRanges = function (c) {
    if (c.minDelay > c.maxDelay) c.maxDelay = c.minDelay;
    if (c.quickMinDelay > c.quickMaxDelay) c.quickMaxDelay = c.quickMinDelay;
    return c;
  };



  // ---- backup: export / import ----
  // Not part of a backup: panel position/state (per device) and Auto-play, so importing can never start play.
  const UI_KEYS = ['overlayOpen', 'overlayX', 'overlayY', 'enabled'];
  CV.exportSettings = function (cfg) {
    const out = {};
    for (const k of Object.keys(CV.DEFAULTS)) if (!UI_KEYS.includes(k) && k in cfg) out[k] = cfg[k];
    return JSON.stringify({ type: 'chessvision-settings', version: 1, settings: out }, null, 2);
  };

  // Parses pasted JSON. Unknown keys are ignored and values are clamped; returns { ok, values, count, error }.
  CV.importSettings = function (text) {
    let obj;
    try { obj = JSON.parse(String(text)); } catch (e) { return { ok: false, error: 'not valid JSON' }; }
    if (!obj || obj.type !== 'chessvision-settings' || typeof obj.settings !== 'object' || obj.settings === null) {
      return { ok: false, error: 'not a ChessVision settings export' };
    }
    const raw = {};
    for (const k of Object.keys(obj.settings)) if (!UI_KEYS.includes(k)) raw[k] = obj.settings[k];
    const values = CV.sanitize(raw);
    return { ok: true, values, count: Object.keys(values).length };
  };


  // ---- history, engine messages and pondering (pure; used by background.js and the page scripts) ----
  CV.STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  // Plays one UCI move on a chessmini position; { move, pos } or null if it is not legal there.
  CV.applyUci = function (pos, uci) {
    const m = CV.chess.legalMoves(pos).find((x) => x.uci === uci);
    return m ? { move: m, pos: CV.chess.apply(pos, m) } : null;
  };

  // Replays a move list from a FEN: { ok, pos, failedAt }.
  CV.replayUci = function (startFen, moves) {
    let pos = CV.chess.parseFen(startFen);
    const list = moves || [];
    for (let i = 0; i < list.length; i++) {
      const r = CV.applyUci(pos, list[i]);
      if (!r) return { ok: false, pos, failedAt: i };
      pos = r.pos;
    }
    return { ok: true, pos };
  };

  // 2.0.4 (E2): replayUci with a memory of the last successful replay { startFen, moves, pos }: a request whose moves
  // extend it (the next ponder job: two more plies) applies only the new moves. Positions are never modified after they
  // are made (chess.apply returns a new one), so the cached one can be shared. The result is the same as replayUci's
  // (tests/perft.test.js), including { ok: false, pos, failedAt } with failedAt counted from the start.
  CV.createReplayCache = function () {
    let last = null;
    return {
      replay(startFen, moves) {
        const list = moves || [];
        let i = 0, pos;
        if (last && last.startFen === startFen && last.moves.length <= list.length && last.moves.every((m, k) => list[k] === m)) { i = last.moves.length; pos = last.pos; }
        else pos = CV.chess.parseFen(startFen);
        for (; i < list.length; i++) {
          const r = CV.applyUci(pos, list[i]);
          if (!r) return { ok: false, pos, failedAt: i };
          pos = r.pos;
        }
        last = { startFen, moves: list.slice(), pos };
        return { ok: true, pos };
      },
      clear() { last = null; },
    };
  };
  // 2.0.4 (E2): the background's ponder jobs replay the game through CV.createReplayCache (false = 2.0.3: CV.replayUci,
  // the whole game every job). chessmini's gameState / isMate stop at the first legal move (CV.CHESS_EARLY_EXIT; false =
  // they list every legal move).
  CV.REPLAY_CACHE = true;
  CV.CHESS_EARLY_EXIT = true;

  // The Stockfish `position` command. With a usable history: `position fen <startFen> moves m1 m2 ...`
  // (so the engine sees repetitions and the 50-move counter); without: the old `position fen <fen>`.
  CV.sfPositionCommand = function (fen, startFen, moves) {
    if (typeof startFen === 'string' && startFen && Array.isArray(moves) && moves.length) {
      return 'position fen ' + startFen + ' moves ' + moves.join(' ');
    }
    return 'position fen ' + (typeof startFen === 'string' && startFen && Array.isArray(moves) ? startFen : fen);
  };

  // How many ponder workers may run: the setting (1-7), at most max(1, hardwareConcurrency - 1) so the main worker and the
  // page keep a core. An unknown CPU count (undefined, 0, not a number) counts as 1 core: one worker, the old behaviour.
  CV.ponderWorkerCount = function (setting, hardwareConcurrency) {
    const lim = CV.LIMITS.aggroPonderWorkers;
    const want = Math.min(lim[1], Math.max(lim[0], Math.round(Number(setting)) || lim[0]));
    const hc = Math.floor(Number(hardwareConcurrency));
    const cap = Number.isFinite(hc) && hc > 0 ? Math.max(1, hc - 1) : 1;
    return Math.min(want, cap);
  };

  // 2.0.5: MultiPV lines of the Stockfish ranking search. The deepening passes work on the top max(2, 2 x workers) moves
  // (CV.ponderDeepenPlan); below the ranked lines the order is just the legal-move order, so with many workers the
  // ranking covers 2 x workers lines (at least `base`, at most CV.SF_RANK_LINES_MAX: each extra line costs ranking depth).
  CV.SF_RANK_LINES_MAX = 14;
  CV.sfRankLines = function (base, workers) {
    const b = Math.max(1, Math.floor(Number(base)) || 8), w = Math.max(1, Math.floor(Number(workers)) || 1);
    return Math.min(Math.max(b, CV.SF_RANK_LINES_MAX), Math.max(b, 2 * w));
  };

  // Identity of a position by its history: same start and same moves = same key.
  CV.ponderKey = function (startFen, moves) {
    return String(startFen || '') + '|' + (moves || []).join(' ');
  };

  // Why pondering must be cancelled when settings change: 'engineSwitch', 'ponderOff' or null.
  CV.ponderCfgChange = function (prev, next) {
    if (prev.engine === 'aggro' && next.engine !== 'aggro') return 'engineSwitch';
    if (prev.engine === 'stockfish' && next.engine !== 'stockfish' && prev.sfPonder) return 'engineSwitch';   // 1.8.0: Stockfish pondering
    if ((prev.aggroPonder && !next.aggroPonder) || (prev.aggroShowEval && !next.aggroShowEval)) return 'ponderOff';
    if (prev.sfPonder && !next.sfPonder) return 'ponderOff';
    return null;
  };

  // Is pondering wanted for this engine and these settings? (content.js and the debug info use it)
  CV.ponderWanted = function (cfg) {
    return cfg.engine === 'aggro' ? !!cfg.aggroPonder : cfg.engine === 'stockfish' ? !!cfg.sfPonder : false;
  };

  // Pondering state (pure). One entry per opponent turn: the position after OUR move (startFen + base moves), the
  // opponent moves that are planned (every legal one) and, per opponent move, the reply found so far. Replies arrive
  // one by one while the opponent thinks; when the opponent moves, whatever was already found is used.
  // decide() -> { decision, result }:
  //   'none' no entry | 'miss' other position / no history | 'hit' that move has a finished reply
  //   'late' that move is planned but its search has not finished (it is dropped by the caller).
  // Several ponder workers can run at once, so the state keeps a SET of running opponent moves (the moves whose reply
  // search is under way). setRunning(uci) is the old single-move call (it replaces the set; null clears it);
  // addRunning / removeRunning are used by the pool. 'late' = planned, no finished reply yet (whether or not it is
  // running); decide() also says in `running` whether a worker was on that very move when the opponent played it.
  CV.createPonderState = function () {
    const counters = { attempts: 0, hits: 0, misses: 0, late: 0, skipped: 0, lastLeadMs: null, avgLeadMs: null, leadSamples: 0 };
    let entry = null, leadSum = 0;
    const sameBase = (e, startFen, moves) => Array.isArray(moves) && startFen === e.startFen && moves.length === e.base.length + 1 &&
      e.base.every((m, i) => moves[i] === m);
    const syncRunning = (e) => { e.running = e.runningSet.size ? [...e.runningSet].pop() : null; };   // old field: the latest started one
    return {
      counters,
      get: () => entry,
      begin(startFen, base, planned) {
        counters.attempts++;
        entry = { startFen, base: base.slice(), planned: new Set(planned), results: {}, running: null, runningSet: new Set(), runningMeta: new Map(), counted: new Set(), beganAt: Date.now() };
        return entry;
      },
      skip() { counters.skipped++; },
      setRunning(uci) { if (entry) { entry.runningSet.clear(); entry.runningMeta.clear(); if (uci) entry.runningSet.add(uci); syncRunning(entry); } },
      // meta (2.0.0, optional): { startedAt, ms } of that reply search; decide() hands it back as runningMeta (CV.lateWaitMs)
      addRunning(uci, meta) { if (entry && uci) { entry.runningSet.add(uci); if (meta) entry.runningMeta.set(uci, { startedAt: meta.startedAt, ms: meta.ms }); else entry.runningMeta.delete(uci); syncRunning(entry); } },
      removeRunning(uci) { if (entry) { entry.runningSet.delete(uci); entry.runningMeta.delete(uci); syncRunning(entry); } },
      runningMoves: () => (entry ? [...entry.runningSet] : []),
      // Stores the reply found for one opponent move. False if the entry is gone or the answer is empty, or (2.0.0) when a
      // DEEPER reply is already stored for that move (a seed from the main search's PV, or an earlier deepening pass, is never
      // replaced by a shallower search; equal or greater depth replaces it as before).
      addResult(oppUci, r) {
        if (!entry || !entry.planned.has(oppUci) || !r || !r.uci) return false;
        const old = entry.results[oppUci];
        if (old && old.depth > (r.depth || 0)) return false;
        entry.results[oppUci] = { uci: r.uci, san: r.san || null, depth: r.depth || 0, sacrifice: !!r.sacrifice, ms: r.ms || 0 };
        return true;
      },
      found: () => (entry ? Object.keys(entry.results).length : 0),
      decide(startFen, moves) {
        if (!entry) return { decision: 'none', result: null, running: false, runningMeta: null };
        let decision = 'miss', result = null, running = false, runningMeta = null;
        if (sameBase(entry, startFen, moves)) {
          const opp = moves[moves.length - 1];
          if (entry.results[opp]) { decision = 'hit'; result = entry.results[opp]; }
          else if (entry.planned.has(opp)) { decision = 'late'; running = entry.runningSet.has(opp); runningMeta = (running && entry.runningMeta.get(opp)) || null; }
        }
        const key = String(startFen) + '|' + (Array.isArray(moves) ? moves.join(' ') : '');
        let leadMs = null;
        if (decision !== 'miss') leadMs = Date.now() - entry.beganAt;   // 2.0.0: how long before the opponent's move the job began (early ponder makes it longer)
        if (!entry.counted.has(key)) {
          entry.counted.add(key); counters[decision === 'hit' ? 'hits' : decision === 'late' ? 'late' : 'misses']++;
          if (leadMs !== null) { counters.lastLeadMs = leadMs; leadSum += leadMs; counters.leadSamples++; counters.avgLeadMs = Math.round(leadSum / counters.leadSamples); }
        }
        return { decision, result, running, runningMeta, leadMs };
      },
      // Drops the entry (new game, takeback, setting off, engine switch, miss...). True if there was one.
      invalidate() { const had = !!entry; entry = null; return had; },
    };
  };

  // ---- Stockfish 1.8.0 helpers (pure; used by background.js and content.js) ----
  // Can this browser context run the threaded Stockfish build? It needs SharedArrayBuffer, Atomics and shared WebAssembly
  // memory. `env` is what the caller sees (globalThis in a browser); a test passes a fake. crossOriginIsolated is reported
  // but not required: an extension page may have SharedArrayBuffer without it. 2.0.6: release Firefox has none in the
  // extension background page; Firefox Nightly with dom.postMessage.sharedArrayBuffer.bypassCOOP_COEP.insecure.enabled has
  // it (owner-verified on Android with 2.0.5: sab.ok true, crossOriginIsolated false), hence this test.
  CV.sabSupport = function (env) {
    env = env || {};
    const checks = {
      sharedArrayBuffer: typeof env.SharedArrayBuffer === 'function',
      atomics: typeof env.Atomics === 'object' && env.Atomics !== null,
      sharedMemory: false,
      crossOriginIsolated: env.crossOriginIsolated === true,
    };
    try {
      const W = env.WebAssembly;
      if (W && typeof W.Memory === 'function') { const m = new W.Memory({ initial: 1, maximum: 1, shared: true }); checks.sharedMemory = !!(m && m.buffer); }
    } catch (e) { checks.sharedMemory = false; }
    const failed = ['sharedArrayBuffer', 'atomics', 'sharedMemory'].find((k) => !checks[k]) || null;
    return { ok: !failed, reason: failed ? failed + ' missing' : null, checks };
  };

  // Search threads for the main worker: the setting (1-7 since 2.0.6), at most max(1, hardwareConcurrency - 1) so the page keeps a core,
  // and 1 whenever the threaded build cannot run (sabOk false). Unknown CPU count -> 1.
  CV.sfThreadCount = function (setting, hardwareConcurrency, sabOk) {
    const lim = CV.LIMITS.sfThreads;
    const want = Math.min(lim[1], Math.max(lim[0], Math.round(Number(setting)) || lim[0]));
    if (!sabOk) return 1;
    const hc = Math.floor(Number(hardwareConcurrency));
    const cap = Number.isFinite(hc) && hc > 0 ? Math.min(lim[1], Math.max(1, hc - 1)) : 1;
    return Math.min(want, cap);
  };

  // 2.0.6 (C): the threaded builds to try for the main worker, best first: 'rsimd' (engine/stockfish-19-lite-rsimd.js, the
  // relaxed-SIMD build, only when the relaxed probe validates and CV.SF_THREADED_RSIMD is on), then 'npm' (the npm
  // stockfish 19.0.1 threaded build of 2.0.5). A build that failed to start once is left out for good (failed.rsimd /
  // failed.npm); [] = stay on the single-thread engine. CV.SF_THREADED_RSIMD = false: 2.0.5 (the npm build only).
  CV.SF_THREADED_RSIMD = true;
  CV.sfThreadedCandidates = function ({ relaxedOk, failed } = {}) {
    const f = failed || {};
    const out = [];
    if (CV.SF_THREADED_RSIMD && relaxedOk && !f.rsimd && !f.npm) out.push('rsimd');
    if (!f.npm) out.push('npm');
    return out;
  };
  // 2.0.6 (A3): on a `late` / `miss` the main search may wait until the ponder workers it just stopped answered readyok,
  // at most this long (0 = 2.0.5: `go` at once). See the 2.0.6 changelog for the measurement behind the value.
  CV.SF_MAIN_WAIT_STOP_MS = 0;

  // ---- 2.0.7: threaded AggroChess on one shared memory (pure; used by background.js) ----
  // CV.AGGRO_MT = false: 2.0.6 exactly (the threaded build is never loaded; separate ponder workers).
  CV.AGGRO_MT = true;
  // Ponder instances on the main search's shared memory and table (Part 2). Default from tests/bench-aggro-shared.js
  // (see the 2.0.7 changelog).
  CV.AGGRO_SHARED_PONDER = true;
  // Stack of every slot but the main one (MiB). Peak measured 229 KB (A.4): 2 MiB gives ~9x headroom.
  CV.AGGRO_SLOT_STACK_MB = 2;
  // Shared memory maxima to try, largest first (MiB). The phone's Firefox may refuse to reserve a large one.
  CV.AGGRO_MT_MAX_MEMORY_MB = [2048, 1024, 512];
  // `late` with shared pondering: the ponder search on exactly the move played is stopped and its last completed depth
  // played when it reached CV.AGGRO_PARTIAL_MIN_DEPTH (as with JSPI since 2.0.2); false = it is stopped and the main search
  // starts on the table it filled. See the 2.0.7 changelog (tests/bench-aggro-shared.js) for the choice.
  CV.AGGRO_MT_HARVEST = true;
  // Ranking scans of shared-hash pondering on a private table of this many MB per ponder instance (0 = the shared table).
  CV.AGGRO_MT_SCAN_PRIVATE_MB = 0;
  // Every Lazy SMP helper must have parked within this after its start, and a stopped instance of the shared engine must
  // have answered within this (ms); otherwise the whole engine is shut down and the 2.0.6 workers take over.
  CV.AGGRO_MT_HELPER_PARK_MS = 5000;
  CV.AGGRO_MT_RETIRE_MS = 2000;
  // Slots: 0 = main, 1-6 = Lazy SMP helpers, 7-13 = ponder instances.
  CV.AGGRO_MT_HELPER_SLOT0 = 1;
  CV.AGGRO_MT_PONDER_SLOT0 = 7;
  // Zero-restart ponderhit on slot 0 (Layout v2): slot 0 ponders the predicted reply with all Lazy SMP helpers.
  CV.AGGRO_MT_SLOT0_PONDER = true;
  // Device-aware recommendations (2.0.9; the panel's "Recommended for this device"). CV.DEFAULTS stay as they were.
  CV.isAndroid = function (ua) {
    return /android/i.test(String(ua !== undefined ? ua : (typeof navigator !== 'undefined' ? navigator.userAgent : '')));
  };
  // The main AggroChess table: 64 MB on Android, 128 MB elsewhere, at most maxMb (CV.aggroHashCap of the shared memory
  // when known), always a valid setting (a multiple of 16 within LIMITS.aggroHashMb).
  CV.recommendedHashMb = function (ua, maxMb) {
    const lim = CV.LIMITS.aggroHashMb;
    const target = Math.min(CV.isAndroid(ua) ? 64 : 128, Number(maxMb) > 0 ? Number(maxMb) : Infinity);
    return Math.max(lim[0], Math.min(lim[1], Math.floor(target / lim[2]) * lim[2]));
  };
  // Search threads: cores - 1 (the page keeps one), at most 4 on Android and 7 elsewhere (LIMITS.aggroThreads).
  CV.recommendedThreads = function (cores, ua) {
    const c = Math.max(1, Math.floor(Number(cores)) || 1);
    const max = CV.isAndroid(ua) ? 4 : 7;
    return Math.min(max, Math.max(1, c - 1));
  };
  // Backup ponder slots alongside slot 0 pondering (2.0.9): at most 2 on <= 4 cores, at most 3 on more (never more than
  // the ponder setting asks for, at least 1), so slot 0's Lazy SMP helpers keep the cores and the table stays its own.
  CV.aggroBackupPonderCap = function (cores, requested) {
    const c = Math.max(1, Math.floor(Number(cores)) || 1);
    const cap = c <= 4 ? 2 : 3;
    return Math.max(1, Math.min(cap, Number(requested) || 1));
  };

  // The memory import of a WebAssembly binary: { initial, maximum, shared } in 64 KiB pages (maximum null = none), or
  // null when the module imports no memory (or the bytes are not a module). Only the import section is read.
  CV.wasmMemoryImport = function (bytes) {
    try {
      const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      if (b.length < 8 || b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d) return null;
      let p = 8;
      const leb = () => { let r = 0, s = 0, x; do { x = b[p++]; r += (x & 0x7f) * 2 ** s; s += 7; } while (x & 0x80); return r; };
      const name = () => { const n = leb(); p += n; };
      const limits = () => { const f = b[p++]; const initial = leb(); const maximum = f & 1 ? leb() : null; return { initial, maximum, shared: !!(f & 2) }; };
      while (p < b.length) {
        const id = b[p++], size = leb(), end = p + size;
        if (id === 2) {
          for (let n = leb(); n > 0; n--) {
            name(); name();
            const kind = b[p++];
            if (kind === 0) leb();
            else if (kind === 1) { p++; limits(); }
            else if (kind === 2) return limits();
            else if (kind === 3) { p += 2; }
            else return null;
          }
          return null;
        }
        p = end;
      }
      return null;
    } catch (e) { return null; }
  };

  // Search threads of the main AggroChess search (Lazy SMP), like CV.sfThreadCount: the setting (1-7), at most
  // max(1, hardwareConcurrency - 1), 1 without SharedArrayBuffer.
  CV.aggroThreadCount = function (setting, hardwareConcurrency, sabOk) {
    const lim = CV.LIMITS.aggroThreads;
    const want = Math.min(lim[1], Math.max(lim[0], Math.round(Number(setting)) || lim[0]));
    if (!sabOk) return 1;
    const hc = Math.floor(Number(hardwareConcurrency));
    const cap = Number.isFinite(hc) && hc > 0 ? Math.min(lim[1], Math.max(1, hc - 1)) : 1;
    return Math.min(want, cap);
  };

  // Is the threaded AggroChess wanted? CV.AGGRO_MT on, SharedArrayBuffer usable, and either more than one search thread
  // or shared-hash pondering on (with pondering wanted at all).
  CV.aggroMtWanted = function ({ mtOn, sabOk, failed, threads, sharedPonder, ponder } = {}) {
    if (!mtOn || !sabOk || failed) return false;
    return (Number(threads) || 1) > 1 || (!!sharedPonder && !!ponder);
  };

  // The shared memory a configuration needs at its peak (MiB): the main table, the slots' stacks (16 MiB static for the
  // main one, CV.AGGRO_SLOT_STACK_MB for each other slot), the look / rescue / quick-look tables a deep-mode search
  // (hard limit >= 4 s: the main search, and a ponder slice of CV.PONDER_DEEPEN_MAX_SLICE_MS) allocates one after the
  // other (search.rs: at most a 64 MiB rescue table or a 16 MiB look table + an 8 MiB quick one alive at a time; 80 is
  // counted), ~3 MiB of histories per searcher (each Lazy SMP helper and ponder instance), and the module's own data +
  // heap (base). Returns { needMb, candidatesMb, maxMb }: the candidate maxima (CV.AGGRO_MT_MAX_MEMORY_MB, capped by the
  // module's declared maximum) that fit, largest first, and the largest (null if none fits).
  CV.aggroMtMemoryPlan = function ({ hashMb, helpers, ponders, stackMb, moduleMaxMb, baseMb, candidatesMb } = {}) {
    const h = Math.max(1, Number(hashMb) || 32), nh = Math.max(0, Number(helpers) || 0), np = Math.max(0, Number(ponders) || 0);
    const st = Math.max(1, Number(stackMb) || CV.AGGRO_SLOT_STACK_MB);
    const base = Number(baseMb) || 26;
    const needMb = Math.ceil(base + h + 80 + nh * (st + 3) + np * (st + 3 + 80));
    const cap = Number(moduleMaxMb) || Infinity;
    const list = (candidatesMb || CV.AGGRO_MT_MAX_MEMORY_MB).map((m) => Math.min(m, cap)).filter((m, i, a) => a.indexOf(m) === i).sort((a, b) => b - a);
    const fit = list.filter((m) => m >= needMb);
    return { needMb, candidatesMb: fit, maxMb: fit.length ? fit[0] : null };
  };

  // The largest main table (MiB, a multiple of 16 within LIMITS.aggroHashMb) that fits a shared memory of maxMb next to
  // everything else of the configuration (the memory never shrinks, so the setting is capped by it).
  CV.aggroHashCap = function (maxMb, plan) {
    const lim = CV.LIMITS.aggroHashMb;
    const other = CV.aggroMtMemoryPlan({ ...(plan || {}), hashMb: 1 }).needMb - 1;
    const room = Math.floor(((Number(maxMb) || 0) - other) / lim[2]) * lim[2];
    return Math.max(lim[0], Math.min(lim[1], room));
  };

  // The time cap of a Stockfish search (ms, 0 = none): the smaller of the user's cap (sfMaxMs) and the clock budget (soft),
  // ignoring whichever is 0 / unusable. The clock budget is already <= remaining / 4 (clock.js).
  CV.sfSearchCap = function (sfMaxMs, clockSoftMs) {
    const a = Math.max(0, Math.round(Number(sfMaxMs)) || 0), b = Math.max(0, Math.round(Number(clockSoftMs)) || 0);
    return a && b ? Math.min(a, b) : (a || b);
  };

  // Score as one number from the side to move's point of view (mates +-100000 - plies).
  CV.sfScoreValue = function (cp, mate) {
    if (mate !== null && mate !== undefined) return mate > 0 ? 100000 - mate : -100000 - mate;
    return cp;
  };

  // One UCI `info` line -> { mpv, depth, cp, mate, uci, nodes, bound } or null when it carries no score / pv.
  CV.sfParseInfo = function (line) {
    if (typeof line !== 'string' || !line.startsWith('info ')) return null;
    const sc = /\bscore (cp|mate) (-?\d+)/.exec(line), pv = / pv (\S+)/.exec(line), d = /\bdepth (\d+)/.exec(line);
    if (!sc || !pv || !d) return null;
    const mpv = /\bmultipv (\d+)/.exec(line), n = /\bnodes (\d+)/.exec(line);
    return {
      mpv: mpv ? +mpv[1] : 1, depth: +d[1], uci: pv[1], nodes: n ? +n[1] : 0,
      cp: sc[1] === 'cp' ? +sc[2] : null, mate: sc[1] === 'mate' ? +sc[2] : null,
      bound: line.includes(' lowerbound') ? 'lower' : line.includes(' upperbound') ? 'upper' : null,
    };
  };

  // The opponent's moves in the order a MultiPV search of the position they face ranked them (best for the opponent first),
  // followed by the other legal moves (in the order given). `lines`: Map or array of { uci, cp, mate } from the OPPONENT's view.
  CV.sfRankFromLines = function (legal, lines) {
    const arr = (lines instanceof Map ? [...lines.values()] : Array.from(lines || [])).filter((l) => l && l.uci && legal.includes(l.uci));
    arr.sort((a, b) => CV.sfScoreValue(b.cp, b.mate) - CV.sfScoreValue(a.cp, a.mate));
    const seen = new Set(), out = [];
    for (const l of arr) if (!seen.has(l.uci)) { seen.add(l.uci); out.push(l.uci); }
    for (const u of legal) if (!seen.has(u)) { seen.add(u); out.push(u); }
    return out;
  };

  // Ranking by the per-move scan: `scores` Map uci -> our score after that opponent move (null = game over, nothing to prepare).
  // Lowest first = best for the opponent; unscanned moves go last.
  CV.sfRankFromScan = function (legal, scores) {
    return legal.filter((u) => scores.get(u) !== null)
      .sort((x, y) => (scores.has(x) ? scores.get(x) : Infinity) - (scores.has(y) ? scores.get(y) : Infinity));
  };

  // ---- 2.0.0: delay-matched search (pure; content.js and background.js) ----
  // The bot waits max(human-like delay, engine time) anyway, so the full search may use the pause: the page draws the delay
  // BEFORE asking the engine and sends softMs = delay - SF_DELAY_MARGIN_MS - time already spent on this move. The margin
  // covers the message round trip and the engine's answer to `stop`, so the move is not later than in 1.8.0.
  CV.SF_DELAY_MARGIN_MS = 40;
  // AggroChess uses the same pause (CV.aggroBudget). false = the 1.8.0 AggroChess budget (thinkMs / the clock budget only).
  CV.AGGRO_DELAY_MATCH = true;
  CV.SF_DELAY_HARD_MIN_MS = 3000;       // hard cap of a delay-matched search without a user / clock cap: max(this, 3 x softMs)

  // Should a delay-matched Stockfish search be stopped now? Yes once the soft budget is used AND the minimum depth is
  // complete, or whatever the depth once the hard cap is reached. depthDone = depth of the latest exact MultiPV-1 line.
  CV.sfShouldStop = function ({ elapsedMs, softMs, depthDone, minDepth, hardMs }) {
    const e = Number(elapsedMs) || 0, soft = Math.max(0, Number(softMs) || 0), d = Number(depthDone) || 0;
    const min = Math.max(1, Number(minDepth) || 1), hard = Number(hardMs) > 0 ? Number(hardMs) : Infinity;
    return (e >= soft && d >= min) || e >= hard;
  };

  // Hard cap of a delay-matched search: the cap the page sent (sfMaxMs, already combined with the clock cap when
  // sfUseClock is on, see CV.sfSearchCap) when there is one, else max(SF_DELAY_HARD_MIN_MS, 3 x softMs).
  CV.sfHardMs = function (softMs, capMs) {
    const cap = Math.max(0, Math.round(Number(capMs)) || 0);
    if (cap > 0) return cap;
    return Math.max(CV.SF_DELAY_HARD_MIN_MS, 3 * Math.max(0, Math.round(Number(softMs)) || 0));
  };

  // AggroChess think budget. thinkMs = the fixed budget, softMs = the delay-matched budget from the page (0 = none),
  // clock = { soft, hard } from clock.js or null. Without a clock: { ms: max(thinkMs, softMs) }; with a clock:
  // { soft: max(clock soft, min(softMs, hard)), hard } - never above hard, so the clock rules stay intact.
  CV.AGGRO_BUDGET_MAX_MS = 60000;
  // spentMs (T10): time a quick look already used on this move when it turned out not obvious; it is taken off the think
  // time (floor 100 ms, or the clock soft when that is lower) so quick look + full think stay within the configured budget.
  CV.AGGRO_BUDGET_FLOOR_MS = 100;
  CV.aggroBudget = function ({ thinkMs, softMs, clock, spentMs }) {
    const max = CV.AGGRO_BUDGET_MAX_MS, floor = CV.AGGRO_BUDGET_FLOOR_MS;
    const extra = Math.max(0, Math.round(Number(softMs)) || 0);
    const spent = Math.max(0, Math.round(Number(spentMs)) || 0);
    if (clock && Number(clock.hard) > 0 && Number(clock.soft) > 0) {
      let hard = Math.min(max, Math.round(clock.hard));
      let soft = Math.min(hard, Math.round(clock.soft));
      if (spent) { const s0 = Math.max(Math.min(floor, soft), soft - spent); hard = Math.max(s0, hard - spent); soft = s0; }
      soft = Math.max(soft, Math.min(extra, hard));
      return { soft, hard };
    }
    let think = Math.max(floor, Math.min(max, Math.round(Number(thinkMs)) || 1000));
    if (spent) think = Math.max(floor, think - spent);
    return { ms: Math.min(max, Math.max(think, extra)) };
  };

  // ---- 2.0.8: AggroChess engine options and the two presets (pure; settings, panel, background) ----
  // The five settings set five engine values in every AggroChess worker at run time (lib.rs set_option); the engine's own
  // defaults (= 2.0.7) are the settings' defaults. A preset changes only the keys it lists.
  CV.AGGRO_OPTION_MAP = Object.freeze({ aggroDeepMinMs: 'deep_min_ms', aggroLookMinMs: 'tal_look_min_ms', aggroPressureStart: 'pressure_start',
    aggroAfterSacBonus: 'after_sac_bonus', aggroRescueTtMb: 'rescue_tt_mb' });
  CV.AGGRO_OPTION_KEYS = Object.freeze([...Object.keys(CV.AGGRO_OPTION_MAP), 'aggroDevOptions']);
  CV.AGGRO_PRESETS = Object.freeze({
    // "Bullet Tal": the long-think features from 1.3 s of hard limit. With the clock, hard = min(remaining / 8, 3 x 1000), so
    // deep mode runs until about 10.4 s are left; below 10 s the low-time rule (remaining / 15) switches it off by itself.
    bullet: Object.freeze({ aggroUseClock: true, thinkMs: 1000, aggroDeepMinMs: 1300, aggroLookMinMs: 1300, aggroPressureStart: 10, aggroAfterSacBonus: 120, aggroRescueTtMb: 16 }),
    // "Classic (4 s)": AggroChess's own values; with the clock hard = min(remaining / 8, 12 000) (deep while >= 32 s are
    // left), without a readable clock think(4000) = a 4-second deep think.
    classic: Object.freeze({ aggroUseClock: true, thinkMs: 4000, aggroDeepMinMs: 4000, aggroLookMinMs: 4000, aggroPressureStart: 20, aggroAfterSacBonus: 60, aggroRescueTtMb: 64 }),
  });
  CV.AGGRO_PRESET_LABELS = Object.freeze({ bullet: 'Bullet Tal', classic: 'Classic (4 s)', custom: 'Custom' });

  // A new cfg with the preset's keys only (unknown name: an unchanged copy).
  CV.applyAggroPreset = function (cfg, name) {
    const p = Object.prototype.hasOwnProperty.call(CV.AGGRO_PRESETS, name) ? CV.AGGRO_PRESETS[name] : null;
    return { ...(cfg || {}), ...(p || {}) };
  };
  // 'bullet' | 'classic' | 'custom', from the values (never stored: moving any of these sliders shows Custom).
  CV.aggroPresetOf = function (cfg) {
    const c = { ...CV.DEFAULTS, ...(cfg || {}) };
    for (const name of Object.keys(CV.AGGRO_PRESETS)) {
      const p = CV.AGGRO_PRESETS[name];
      if (Object.keys(p).every((k) => c[k] === p[k])) return name;
    }
    return 'custom';
  };

  // Experimental (2.0.8): upstream's hidden AGGRO_DEV knobs (`x_*` and `swindle`; engine-src/aggrochess/src/lib.rs). Text:
  // one "name value" per line (also "name=value", ";" or "," between entries, "#" starts a comment). Returns
  // { list: [[name, value]], text (the kept entries, one per line), errors: [the entries that were dropped] }. The engine
  // still rejects a name it does not know (Copy debug info: aggro.options.rejected).
  CV.AGGRO_DEV_MAX = 40;
  CV.parseAggroDevOptions = function (text) {
    const list = [], errors = [], seen = new Map();
    const src = typeof text === 'string' ? text.slice(0, 4000) : '';
    for (let raw of src.split(/[\n;,]+/)) {
      raw = raw.replace(/#.*$/, '').trim();
      if (!raw) continue;
      const m = /^(x_[a-z0-9]+|swindle)\s*(?:=|\s)\s*(-?\d{1,9}|true|false|on|off)$/i.exec(raw);
      if (!m || list.length >= CV.AGGRO_DEV_MAX) { errors.push(raw); continue; }
      const name = m[1].toLowerCase(), value = m[2].toLowerCase();
      if (seen.has(name)) list[seen.get(name)][1] = value;           // the last one wins
      else { seen.set(name, list.length); list.push([name, value]); }
    }
    return { list, text: list.map(([n, v]) => n + ' ' + v).join('\n'), errors };
  };

  // The engine options a cfg asks for: { values: { deep_min_ms, ..., dev }, key } ; values null and key 'default' when
  // they are the engine's own (then nothing is sent to a worker: 2.0.7 exactly).
  CV.AGGRO_OPTIONS_DEFAULT_KEY = 'default';
  CV.aggroEngineOptions = function (cfg) {
    const c = { ...CV.DEFAULTS, ...CV.sanitize(cfg || {}) };
    const values = {};
    let isDefault = true;
    for (const [k, name] of Object.entries(CV.AGGRO_OPTION_MAP)) { values[name] = c[k]; if (c[k] !== CV.DEFAULTS[k]) isDefault = false; }
    const dev = CV.parseAggroDevOptions(c.aggroDevOptions).list;
    if (dev.length) { values.dev = dev; isDefault = false; }
    return isDefault ? { values: null, key: CV.AGGRO_OPTIONS_DEFAULT_KEY } : { values, key: JSON.stringify(values) };
  };

  // The principal variation of an `info ... pv m1 m2 ...` line as an array ([] when there is none).
  CV.sfParsePv = function (line) {
    const m = / pv ((?:\S+ ?)+)$/.exec(String(line || '').trim());
    return m ? m[1].trim().split(/\s+/) : [];
  };

  // ---- 2.0.0: deepening passes while the opponent thinks (pure; background.js) ----
  CV.PONDER_OVERRUN_MS = 70;            // a search can overrun its ms a little (seen: +50 ms); never start one that could end late
  CV.PONDER_MIN_SLICE_MS = 80;          // no search shorter than this is worth using as a reply
  CV.PONDER_DEEPEN_MAX_SLICE_MS = 4000; // longest slice of a deepening pass
  // The reply searches of one pass: [{ uci, ms }], most likely opponent move first; [] = stop.
  //   pass 1    = the 1.8.0 reply queue: every ranked move, firstSlice each (the caller still clamps each slice to the deadline)
  //   pass k>=2 = the top K = min(ranked, max(2, 2 x workers)) moves again, slice min(4000, firstSlice x 2^(k-1))
  // Stops when the time left (leftMs, minus the overrun allowance) cannot fit PONDER_MIN_SLICE_MS, and, with a depth cap
  // (Stockfish 'depth' mode: every search is `go depth N ...`), after pass 1 once every top-K result already has depth >= N.
  // 2.0.3: `settled` (a Set of uci) leaves out replies with nothing more to find (CV.ponderSettled); the next likely moves
  // take their places, and when every ranked move is settled the job ends instead of starting pass after pass.
  CV.ponderDeepenPlan = function ({ ranked, results, pass, workers, firstSlice, leftMs, depthCap, settled }) {
    const list = (Array.isArray(ranked) ? ranked : []).filter((u) => !(settled && settled.has(u)));
    const room = leftMs === undefined || leftMs === null ? Infinity : Number(leftMs) - CV.PONDER_OVERRUN_MS;
    if (!list.length || !(room >= CV.PONDER_MIN_SLICE_MS)) return [];
    const first = Math.max(CV.PONDER_MIN_SLICE_MS, Number(firstSlice) || CV.PONDER_MIN_SLICE_MS);
    const k = Math.max(1, Math.floor(Number(pass)) || 1);
    if (k === 1) return list.map((uci) => ({ uci, ms: first }));
    const top = list.slice(0, Math.min(list.length, Math.max(2, 2 * Math.max(1, Math.floor(Number(workers)) || 1))));
    const cap = Number(depthCap) || 0;
    if (cap > 0 && top.every((u) => results && results[u] && results[u].depth >= cap)) return [];
    const ms = Math.min(CV.PONDER_DEEPEN_MAX_SLICE_MS, first * Math.pow(2, k - 1), room);
    return ms >= CV.PONDER_MIN_SLICE_MS ? top.map((uci) => ({ uci, ms })) : [];
  };

  // 2.0.3: a reply is settled when its search ended in under a quarter of its slice and came back no deeper than before
  // (depth -1 = no result: the game is over after that move). Then a longer slice finds nothing more: a forced mate
  // (AggroChess stops at a proven mate, Stockfish runs to its depth ceiling of 245 at once), a single legal reply, or a
  // finished game. Seen on a phone (2.0.2): the bot's only move followed by our mate in one made every search return in
  // under 3 ms, and the job ran 21 271 passes until the bot moved. false = 2.0.2 (no reply is ever settled).
  CV.PONDER_SETTLE = true;
  // 2.0.3: a new Stockfish ponder job takes workers that are still being stopped (they are free a few ms later) instead
  // of starting new ones; false = 2.0.2 (start new workers; the stopped ones are terminated when the pool is full).
  CV.SF_CLAIM_STOPPING = true;
  CV.PONDER_SETTLE_FRACTION = 0.25;
  CV.ponderSettled = function ({ ms, elapsedMs, depthBefore, depthAfter }) {
    if (!CV.PONDER_SETTLE) return false;
    const slice = Number(ms) || 0, e = Number(elapsedMs);
    if (!(slice > 0) || !(e >= 0) || e >= slice * CV.PONDER_SETTLE_FRACTION) return false;
    const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? -1 : Number(v));
    return num(depthAfter) <= num(depthBefore);
  };

  // ---- 2.0.2: AggroChess ponder workers ----
  // A ponder worker whose job ended or was cancelled while it had no request in flight goes back to the spares with its
  // hash (busy ones are terminated: a wasm think cannot be interrupted); a new game sends it `clear` before its next
  // job. false = 2.0.0: every AggroChess ponder worker is terminated when its job ends or is cancelled.
  CV.AGGRO_PONDER_RECYCLE = true;
  // The ranking pass of an AggroChess ponder job asks for 5-12 ms per opponent move; the engine's analyze() never
  // searched less than 20 ms, so a pass over 30 moves took >= 600 ms and ran out of its window (budget x 0.35) before the
  // last moves. 2.0.2 engines take a floor with the request (analyze_floor). 20 = 2.0.0.
  // Measured (tests/bench-ponder-rank.js, 80 positions, opponent AggroChess 150 ms, budget 1500): moves ranked in the
  // window 24.8 -> 33.5 of 33.9; opponent's move in the top 1 / 3 / 5 / 8: 44 / 68 / 73 / 75% -> 55 / 74 / 85 / 88%.
  CV.AGGRO_SCAN_FLOOR_MS = 3;
  // The watchdog's board read goes through the stable read (two reads a frame + 20 ms apart must agree), like a
  // mutation's. false = 2.0.0: the watchdog reads the board directly (content.js).
  CV.WATCHDOG_STABLE_READ = true;
  // 2.0.4 (A1): a watchdog tick reads the board ONCE and ends there when its signature equals the board the last check()
  // used and nothing is pending (no move in progress, no re-check, no move-confirmation timer). Every WATCHDOG_FORCE_MS a
  // full check runs anyway (a result popup without a board change, a status change, an SPA navigation); only that forced
  // check also looks for the result dialog with the attribute-substring selector. false = 2.0.3 (every tick: a stable
  // read, a check() and the result-dialog query).
  CV.WATCHDOG_SKIP_UNCHANGED = true;
  CV.WATCHDOG_FORCE_MS = 5000;
  // 2.0.4 (A1): the 1-second board re-attach timer searches the document only every ATTACH_FULL_EVERY ticks while the
  // board it is attached to is still in the page (a detached board is replaced at the next tick, as before). false =
  // 2.0.3 (findBoard every second).
  CV.ATTACH_LAZY = true;
  CV.ATTACH_FULL_EVERY = 5;
  // 2.0.4 (A2): the stable read's second read (and a forced watchdog check's read) is the one check() uses: one stable
  // check costs two board reads instead of three. Direct checks (schedule(), the retry timer) still read fresh. false =
  // 2.0.3 (check() reads the board again).
  CV.STABLE_READ_REUSE = true;
  // 2.0.4 (B1): the engines start on first use (a request, or the page's `warm` when Auto-play is on on an allowed page)
  // and are shut down (main and ponder workers, compiled modules) after ENGINE_IDLE_MS without a request while no
  // chess.com tab is open. false = 2.0.3 (both main workers start with the background page and never stop).
  CV.LAZY_ENGINES = true;
  CV.ENGINE_IDLE_MS = 10 * 60 * 1000;
  // 2.0.4 (C1): a slider stores its value once, on release (while it moves only the label and this tab follow); a tab
  // ignores the storage echo of a write whose values it already has; the panel is re-placed (a forced layout) only when
  // its position or open state changed. false = 2.0.3 (a write per slider step, every tab re-renders and re-places).
  CV.SETTINGS_FEWER_WRITES = true;
  // 2.0.4 (A3): a board mutation schedules a stable read only when it can change what a read sees (CV.boardstate.
  // mutationRelevant: pieces, highlights, the board's own class). false = 2.0.3 (every mutation under the board).
  CV.MUTATION_FILTER = true;
  // 2.0.4 (A4): the background pushes the ponder status (pondering, evaluation line, replies found) on the tab's port when it
  // changes, at most 4 times a second; the page no longer asks on every watchdog tick. false = 2.0.3 (aggroIdleStatus polls).
  CV.IDLE_STATUS_PUSH = true;
  // 2.0.4 (B2): when the last chess.com tab disconnects, pondering is no longer wanted: the job is cancelled and the warm
  // spares are terminated (a tab that closed during its own job cancels that job). false = 2.0.3 (spares kept while wanted).
  CV.PONDER_RELEASE_ON_DISCONNECT = true;
  // 2.0.4 (D1): in a hidden tab (timers clamped to ~1 s by Firefox) the cursor path's events are sent without a wait per
  // step. false = 2.0.3 (a timer per step, also when hidden).
  CV.HIDDEN_NO_STEP_WAIT = true;
  // 2.0.4 (D3): the clock and name elements found on the page are cached and read again directly while they are in the
  // page and still valid (a fresh scan at least every DOM_CACHE_RESCAN_MS); both clocks come from one scan. false = 2.0.3
  // (every read scans the document; my clock and the opponent's are two scans).
  CV.DOM_CACHE = true;
  CV.DOM_CACHE_RESCAN_MS = 30000;
  // 2.0.4 (E1): the tracker matches a board change only with moves from squares that changed (the same results, see
  // boardstate.js). false = 2.0.3 (every legal move, and every two-ply sequence for a missed ply).
  CV.TRACKER_FAST_MATCH = true;
  // 2.0.4 (D2): the target of a synthetic event is document.elementFromPoint unless that is the panel (or nothing), and
  // the board's rect is read once per move. false = 2.0.3 (elementsFromPoint for every event, the rect for every point).
  CV.CHEAP_HIT_TEST = true;
  // 2.0.4 (E3): a check reads the tracker's halfmove / fullmove counters and its history directly (tracker.counters(),
  // tracker.history()) instead of info(), which copies the moves and counts repetitions. false = 2.0.3 (info()).
  CV.TRACKER_COUNTERS = true;
  // 2.0.2 (A7): AggroChess workers that report `interruptible` (JSPI in the browser and a 2.0.2 engine) are stopped
  // instead of terminated: a cancelled job's busy worker is stopped and recycled like a Stockfish one, and a `late`
  // reply search far from done is stopped and its move used from this depth on. false = 2.0.0 (terminate).
  CV.AGGRO_INTERRUPT = true;
  CV.AGGRO_PARTIAL_MIN_DEPTH = 8;

  // ---- 2.0.2: ponder hits never lose depth (pure; background.js) ----
  // A prepared reply is often shallower than what the main worker reaches in the pause a hit is played after anyway
  // (Stockfish pass-1 replies: go depth N movetime slice, depth <= 10; PV seeds: depth - 2). The page draws that pause up
  // front and sends hitSoftMs = pause - SF_DELAY_MARGIN_MS - time spent; on a hit the background searches the position
  // on the main worker within hitSoftMs when that is expected to go deeper, and plays the deeper of the two results.
  CV.HIT_TOPUP_MIN_MS = 30;             // shorter than this, the main worker adds nothing (a fresh search, message round trips)
  // { search, ms, reason }. engine 'sf': search when expectedDepth (CV.expectedDepth of the recent main searches; null =
  // not known yet) is above storedDepth. engine 'aggro': search when hitSoftMs is at least storedMs, the slice the stored
  // reply was searched with (its depth is not comparable across budgets; 0 / unknown = search).
  CV.hitTopUp = function ({ engine, storedDepth, storedMs, hitSoftMs, expectedDepth }) {
    const ms = Math.max(0, Math.round(Number(hitSoftMs)) || 0);
    if (ms < CV.HIT_TOPUP_MIN_MS) return { search: false, ms, reason: 'no time' };
    if (engine === 'aggro') {
      const slice = Math.max(0, Number(storedMs) || 0);
      return slice > ms ? { search: false, ms, reason: 'slice longer' } : { search: true, ms, reason: 'pause >= slice' };
    }
    if (expectedDepth === null || expectedDepth === undefined) return { search: true, ms, reason: 'no model yet' };
    return Number(expectedDepth) > (Number(storedDepth) || 0) ? { search: true, ms, reason: 'deeper expected' } : { search: false, ms, reason: 'not deeper' };
  };
  // The depth a main search is expected to complete within ms: for each recent search (samples = [[[depth, ms], ...], ...],
  // the time each depth was completed at), the deepest depth done by ms; the median over the searches. null = no samples.
  CV.expectedDepth = function (samples, ms) {
    const list = (Array.isArray(samples) ? samples : []).filter((s) => Array.isArray(s) && s.length);
    if (!list.length) return null;
    const reach = list.map((s) => s.reduce((d, [depth, t]) => (t <= ms && depth > d ? depth : d), 0)).sort((a, b) => a - b);
    const n = reach.length;
    return n % 2 ? reach[(n - 1) / 2] : (reach[n / 2 - 1] + reach[n / 2]) / 2;
  };

  // ---- 2.0.0: AggroChess `late` with the move's reply search almost done (pure; background.js) ----
  // meta = { startedAt, ms } of the running reply search, mainBudgetMs = the think budget a normal search would get.
  // Returns how long to wait for that search (ms, >= 0), or null = do not wait (think from scratch as in 1.8.0). Waiting is
  // only worth it when the search ends (with its overrun allowance) within min(400, half the main budget).
  CV.LATE_WAIT_MAX_MS = 400;
  CV.lateWaitMs = function (meta, now, mainBudgetMs) {
    if (!meta || !Number.isFinite(Number(meta.startedAt)) || !(Number(meta.ms) > 0)) return null;
    const remaining = Number(meta.startedAt) + Number(meta.ms) + CV.PONDER_OVERRUN_MS - Number(now);
    const limit = Math.min(CV.LATE_WAIT_MAX_MS, 0.5 * Math.max(0, Number(mainBudgetMs) || 0));
    return remaining <= limit ? Math.max(0, Math.round(remaining)) : null;
  };

  // ---- 2.0.0: seeding the ponder table from the main search's principal variation (pure; background.js) ----
  // lastMainPv = { startFen, moves, pv, depth, ponder } of the last main Stockfish search: `moves` led to the position we
  // searched, pv[0] is the move we played, pv[1] the opponent's expected reply, pv[2] our answer to it. A reply from a
  // PV at depth d is worth a depth d - 2 search of the position after pv[1].
  CV.SF_PARTIAL_MIN_DEPTH = 8;          // shallower ponder replies are not used (also the harvest minimum in background.js)
  const pvFollows = (lmp, startFen, moves) => !!lmp && Array.isArray(lmp.pv) && lmp.pv.length >= 1 && Array.isArray(lmp.moves) &&
    Array.isArray(moves) && startFen === lmp.startFen && moves.length === lmp.moves.length + 1 &&
    lmp.moves.every((m, i) => moves[i] === m) && moves[moves.length - 1] === lmp.pv[0];
  // { opp, reply, depth } for an instant ponder result, or null: other start / other move played / PV too short / too shallow.
  CV.pvSeed = function (lmp, startFen, moves) {
    if (!pvFollows(lmp, startFen, moves) || lmp.pv.length < 3) return null;
    const depth = (Number(lmp.depth) || 0) - 2;
    if (depth < CV.SF_PARTIAL_MIN_DEPTH) return null;
    return { opp: lmp.pv[1], reply: lmp.pv[2], depth };
  };
  // The opponent move the main search expects (pv[1], else the `ponder` token of its bestmove), or null.
  CV.pvPredict = function (lmp, startFen, moves) {
    if (!pvFollows(lmp, startFen, moves)) return null;
    return lmp.pv[1] || lmp.ponder || null;
  };
  // `list` with `first` moved to the front (when it is in the list).
  CV.moveFirst = function (list, first) {
    return first && list.includes(first) ? [first, ...list.filter((u) => u !== first)] : list.slice();
  };

  // The `go` command of Stockfish's own time manager ('clock' mode, 2.0.0) from { wtime, btime, winc, binc } in ms, or null
  // when the clocks are not usable.
  CV.sfClockGo = function (c) {
    if (!c) return null;
    const n = (v) => Math.max(0, Math.round(Number(v)) || 0);
    const w = n(c.wtime), b = n(c.btime);
    if (!(w > 0) || !(b > 0)) return null;
    return 'go wtime ' + w + ' btime ' + b + ' winc ' + n(c.winc) + ' binc ' + n(c.binc);
  };

  // ---- saved games (2.0.4, C2; pure, used by background.js) ----
  // Saved games live under one storage key per game ('game:' + id) plus a small index of ids, newest first
  // (SAVED_GAMES_INDEX); the background page writes them, one save at a time. Before 2.0.4 the whole list was one key,
  // 'savedGames', rewritten on every save; it is migrated once (background.js).
  CV.SAVED_GAME_PREFIX = 'game:';
  CV.SAVED_GAMES_INDEX = 'savedGameIds';
  CV.SAVED_GAMES_LEGACY = 'savedGames';
  CV.SAVED_GAMES_MAX_BYTES = 4 * 1024 * 1024;   // = pgn.js SAVED_MAX_BYTES: the list is trimmed (oldest first) above this size
  CV.isSavedGameKey = (k) => k === CV.SAVED_GAMES_INDEX || k === CV.SAVED_GAMES_LEGACY || String(k).startsWith(CV.SAVED_GAME_PREFIX);
  CV.savedGameBytes = (rec) => JSON.stringify(rec).length;
  // CV.pgn.mergeSaved's rules on an index of { id, bytes } (bytes = CV.savedGameBytes of the record) instead of the
  // records: newest first, one entry per id (a re-save replaces it in place), at most `max`, and the JSON of the whole
  // list at most maxBytes (a JSON array of n records is 2 + sum(bytes) + (n - 1) long). Returns { list, dropped }:
  // the new index and the ids that fell out, the same ids in the same order as mergeSaved (tests/saved-games.test.js).
  CV.mergeSavedIndex = function (index, entry, { max, maxBytes } = {}) {
    const limit = Math.max(1, max || 50), cap = maxBytes || CV.SAVED_GAMES_MAX_BYTES;
    const out = index.slice();
    const i = out.findIndex((g) => g.id === entry.id);
    if (i >= 0) out[i] = entry; else out.unshift(entry);
    const dropped = [];
    while (out.length > limit) dropped.push(out.pop().id);
    let total = 2 + out.reduce((n, g) => n + g.bytes, 0) + Math.max(0, out.length - 1);
    while (out.length > 1 && total > cap) { const g = out.pop(); dropped.push(g.id); total -= g.bytes + 1; }
    return { list: out, dropped };
  };

  // PONDER_STATS (temporary) begin
  // 2.0.6 (D): a temporary recorder of ponder results per ponder-worker count (ponderstats.js, background.js, content.js,
  // overlay.js; all in blocks marked like this one). It never changes what the engines search or play. false = off (no
  // records, no panel block). Storage: the index under PONDER_STATS_KEY and one key per game (PONDER_STATS_KEY + ':g' + n).
  CV.PONDER_STATS = true;
  CV.PONDER_STATS_KEY = 'ponderStats';
  CV.isPonderStatsKey = (k) => k === CV.PONDER_STATS_KEY || String(k).startsWith(CV.PONDER_STATS_KEY + ':');
  // PONDER_STATS (temporary) end

  // ---- allowed pages (allowed-pages.txt) ----
  // Turns the file's text into a list of normalised entries.
  CV.parseAllowlist = function (text) {
    return String(text || '').split(/\r?\n/)
      .map((l) => l.replace(/(^|\s)#.*$/, '').trim().toLowerCase())
      .filter(Boolean)
      .map((l) => l.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, ''))
      .filter(Boolean);
  };

  // True if host + path matches any entry (entry = page or anything below it; "*" is a wildcard).
  CV.matchPage = function (entries, hostname, pathname) {
    const page = (String(hostname).toLowerCase().replace(/^www\./, '') + String(pathname).toLowerCase()).replace(/\/+$/, '');
    return entries.some((e) => {
      const re = new RegExp('^' + e.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '(?:/.*)?$');
      return re.test(page);
    });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CV;
})(typeof window !== 'undefined' ? window : globalThis);
