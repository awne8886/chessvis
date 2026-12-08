//! AggroChess 4.7.0 for the web (WebAssembly, `wasm32-unknown-unknown`), as used by ChessVision.
//!
//! The JavaScript side (`engine/aggro-worker.js`) writes UTF-8 text into the I/O buffer (`io_ptr`, `io_size`) and
//! passes its length; functions that answer with text write it into the same buffer and return its length.
//!
//! Exports:
//!   set_position(len) -> 1/0   "<fen>|<uci moves>" or just "<uci moves>" from the standard start position
//!   think(ms), think_clock(soft, hard), think_depth(depth, ms) -> len
//!                              "<uci> <san> <score> <depth> <sacrifice 0|1> <swindle 0|1>", "<uci> <san> book 0 0 0"
//!                              or "none"; score is centipawns for the side to move, or "mate<n>" / "mate-<n>"
//!   analyze(ms) -> len         neutral analysis (personality off): "cp|mate <n> <uci> <san> <depth>", White's view
//!   legal_moves(), fen(), ponder_move() -> len; side_to_move(), in_check(), game_status() -> i32
//!   move_see(len), is_book_move(len) -> i32 for one UCI move; clear_hash(); set_tt_mb(mb) -> mb
//!
//! Reconstructed for ChessVision 2.0.2: the original web package's `lib.rs` was not available, so this file was
//! rebuilt from the shipped binaries' interface (exports, imports, the wasm name section and their behaviour) on top of
//! the unchanged AggroChess 4.6.1 sources. It reproduces the shipped engine exactly (see ../README.md for the checks).
#![cfg_attr(target_feature = "atomics", feature(thread_local, stdarch_wasm_atomic_wait))]
/// Lines the search prints (`info depth ...`); the latest one is kept for the depth in the answers.
macro_rules! out {
    ($($arg:tt)*) => { $crate::record_info(&format!($($arg)*)) };
}

pub mod book;
pub mod eval;
pub mod matesearch;
pub mod nnue;
pub mod search;
pub mod web_clock;

use book::Book;
use cozy_chess::util::{display_san_move, display_uci_move, parse_uci_move};
use cozy_chess::{Board, Color, Move, Piece, Square};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const IO_SIZE: usize = 65536;
#[cfg_attr(target_feature = "atomics", thread_local)] static mut IO: [u8; IO_SIZE] = [0; IO_SIZE];

/// The latest `info depth` line of the search.
#[cfg_attr(target_feature = "atomics", thread_local)] static LAST_INFO: Mutex<String> = Mutex::new(String::new());

pub(crate) fn record_info(s: &str) {
    if s.starts_with("info depth") {
        *LAST_INFO.lock().unwrap() = s.to_string(); #[cfg(target_feature = "atomics")] crate::mt::log_info(s);
    } #[cfg(target_feature = "atomics")] if s.starts_with("info string") { crate::mt::log_info(s); }
}

#[no_mangle]
pub extern "C" fn io_ptr() -> *mut u8 {
    core::ptr::addr_of_mut!(IO) as *mut u8
}

#[no_mangle]
pub extern "C" fn io_size() -> u32 {
    IO_SIZE as u32
}

fn read_input(len: u32) -> String {
    let len = (len as usize).min(IO_SIZE);
    // SAFETY: single-threaded; the buffer is only touched by these exports, one call at a time
    let bytes = unsafe { core::slice::from_raw_parts(core::ptr::addr_of!(IO) as *const u8, len) };
    String::from_utf8_lossy(bytes).into_owned()
}

fn write_output(s: &str) -> u32 {
    let b = s.as_bytes();
    let n = b.len().min(IO_SIZE);
    // SAFETY: as in read_input
    unsafe { core::slice::from_raw_parts_mut(core::ptr::addr_of_mut!(IO) as *mut u8, n).copy_from_slice(&b[..n]) };
    n as u32
}

struct Game {
    board: Board,
    /// position hashes from the start of the game up to and including the current position
    history: Vec<u64>,
    boards: Vec<Board>,
    mat_hist: Vec<i32>,
    movers: Vec<Color>,
    caps: Vec<Option<Square>>,
    book: Book,
    /// plies in the previous set_position (a shorter game = a new game: the remembered score is reset)
    prev_plies: usize,
}

#[cfg_attr(target_feature = "atomics", thread_local)] static GAME: Mutex<Option<Game>> = Mutex::new(None);

fn with_game<R>(f: impl FnOnce(&mut Game) -> R) -> R {
    let mut lock = GAME.lock().unwrap();
    let g = lock.get_or_insert_with(|| {
        #[cfg(not(target_feature = "atomics"))] search::TT_SIZE_MB.store(32, Ordering::Relaxed); #[cfg(target_feature = "atomics")] crate::mt::game_init();
        let board = Board::default();
        let mat = sac_material(&board);
        Game { history: vec![board.hash()], boards: vec![board.clone()], mat_hist: vec![mat], movers: Vec::new(), caps: Vec::new(), board, book: Book { book: None }, prev_plies: 0 }
    });
    f(g)
}

fn legal_moves_of(board: &Board) -> Vec<Move> {
    let mut v = Vec::new();
    board.generate_moves(|mvs| {
        v.extend(mvs);
        false
    });
    v
}

/// The depth of the latest `info depth` line ("0" when there is none).
fn last_depth() -> String {
    let info = LAST_INFO.lock().unwrap();
    let t: Vec<&str> = info.split_whitespace().collect();
    match t.iter().position(|&w| w == "depth") {
        Some(i) if i + 1 < t.len() => t[i + 1].to_string(),
        _ => "0".to_string(),
    }
}

// ---- position ----

/// Material from White's point of view (pawn 100, knight 320, bishop 330, rook 500, queen 900).
fn sac_material(board: &Board) -> i32 {
    const VAL: [i32; 6] = [100, 320, 330, 500, 900, 0];
    let mut s = 0;
    for p in Piece::ALL {
        s += VAL[p as usize] * (board.colored_pieces(Color::White, p).len() as i32 - board.colored_pieces(Color::Black, p).len() as i32);
    }
    s
}

/// Is move `k` a sacrifice by `sign`'s side? (the rule of AggroChess's uci.rs)
fn is_sacrifice(mat_hist: &[i32], caps: &[Option<Square>], k: usize, sign: i32) -> bool {
    if k + 2 >= mat_hist.len() {
        return false;
    }
    let before = mat_hist[k] * sign;
    if mat_hist[k + 2] * sign > before - 150 {
        return false;
    }
    let traded = k + 3 < mat_hist.len() && caps[k + 1].is_some() && caps[k + 2] == caps[k + 1] && mat_hist[k + 3] * sign > before - 150;
    !traded
}

/// Sacrifices per side, and for each side the ply index of its latest sacrifice (-1: none).
fn count_sacrifices_ex(mat_hist: &[i32], movers: &[Color], caps: &[Option<Square>]) -> ([i32; 2], [i64; 2]) {
    let mut sacs = [0; 2];
    let mut last = [-1i64; 2];
    for side in [Color::White, Color::Black] {
        let sign = if side == Color::White { 1 } else { -1 };
        let mut k = 0;
        while k < movers.len() {
            if movers[k] == side && is_sacrifice(mat_hist, caps, k, sign) {
                sacs[side as usize] += 1;
                last[side as usize] = k as i64;
                if k + 2 < movers.len() && is_sacrifice(mat_hist, caps, k + 2, sign) {
                    last[side as usize] = (k + 2) as i64;
                }
                k += 4;
                continue;
            }
            k += 1;
        }
    }
    (sacs, last)
}

/// "<fen>|<uci moves>" or "<uci moves>" (from the standard start). Returns 1, or 0 when the FEN or a move is bad: a bad
/// FEN gives the standard start position, and the moves before the first bad one are kept (as AggroChess's `position`).
#[no_mangle]
pub extern "C" fn set_position(len: u32) -> i32 {
    let input = read_input(len);
    let input = input.trim();
    with_game(|g| {
        let mut ok = 1;
        let (fen, moves) = match input.split_once('|') {
            Some((f, m)) => (Some(f.trim()), m),
            None => (None, input),
        };
        let mut board = match fen {
            Some(f) if !f.is_empty() => match Board::from_fen(f, false) {
                Ok(b) => b,
                Err(_) => {
                    ok = 0;
                    Board::default()
                }
            },
            _ => Board::default(),
        };
        let mut history = vec![board.hash()];
        let mut boards = vec![board.clone()];
        let mut mat_hist = vec![sac_material(&board)];
        let mut movers = Vec::new();
        let mut caps: Vec<Option<Square>> = Vec::new();
        let moves = if ok == 1 { moves } else { "" };
        for tok in moves.split_whitespace() {
            match parse_uci_move(&board, tok) {
                Ok(mv) if board.is_legal(mv) => {
                    movers.push(board.side_to_move());
                    let takes = board.color_on(mv.to) == Some(!board.side_to_move())
                        || (board.piece_on(mv.from) == Some(Piece::Pawn) && mv.from.file() != mv.to.file());
                    caps.push(if takes { Some(mv.to) } else { None });
                    board.play_unchecked(mv);
                    history.push(board.hash());
                    boards.push(board.clone());
                    mat_hist.push(sac_material(&board));
                }
                _ => {
                    ok = 0;
                    break;
                }
            }
        }
        let (sacs, last_sac) = count_sacrifices_ex(&mat_hist, &movers, &caps);
        search::GAME_SACS[0].store(sacs[0], Ordering::Relaxed);
        search::GAME_SACS[1].store(sacs[1], Ordering::Relaxed);
        for side in 0..2 {
            let ago = if last_sac[side] < 0 { 1000 } else { ((movers.len() as i64 - last_sac[side]) + 1) / 2 };
            search::LAST_SAC_AGO[side].store(ago as i32, Ordering::Relaxed);
        }
        if movers.len() < g.prev_plies || movers.len() < 2 {
            search::LAST_SCORE.store(0, Ordering::Relaxed);
            search::LAST_OBJ.store(0, Ordering::Relaxed);
        }
        g.prev_plies = movers.len();
        g.board = board;
        g.history = history;
        g.boards = boards;
        g.mat_hist = mat_hist;
        g.movers = movers;
        g.caps = caps;
        ok
    })
}

/// Incrementally push one UCI move onto the current game position (avoids replaying the full game from move 1).
#[no_mangle]
pub extern "C" fn push_move(len: u32) -> i32 {
    let input = read_input(len);
    let tok = input.trim();
    with_game(|g| match parse_uci_move(&g.board, tok) {
        Ok(mv) if g.board.is_legal(mv) => {
            g.movers.push(g.board.side_to_move());
            let takes = g.board.color_on(mv.to) == Some(!g.board.side_to_move())
                || (g.board.piece_on(mv.from) == Some(Piece::Pawn) && mv.from.file() != mv.to.file());
            g.caps.push(if takes { Some(mv.to) } else { None });
            g.board.play_unchecked(mv);
            g.history.push(g.board.hash());
            g.boards.push(g.board.clone());
            g.mat_hist.push(sac_material(&g.board));
            let (sacs, last_sac) = count_sacrifices_ex(&g.mat_hist, &g.movers, &g.caps);
            search::GAME_SACS[0].store(sacs[0], Ordering::Relaxed);
            search::GAME_SACS[1].store(sacs[1], Ordering::Relaxed);
            for side in 0..2 {
                let ago = if last_sac[side] < 0 { 1000 } else { ((g.movers.len() as i64 - last_sac[side]) + 1) / 2 };
                search::LAST_SAC_AGO[side].store(ago as i32, Ordering::Relaxed);
            }
            g.prev_plies = g.movers.len();
            1
        }
        _ => 0,
    })
}

#[no_mangle]
pub extern "C" fn fen() -> u32 {
    let s = with_game(|g| format!("{}", g.board));
    write_output(&s)
}

/// 0 = White, 1 = Black.
#[no_mangle]
pub extern "C" fn side_to_move() -> i32 {
    with_game(|g| g.board.side_to_move() as i32)
}

#[no_mangle]
pub extern "C" fn in_check() -> i32 {
    with_game(|g| !g.board.checkers().is_empty() as i32)
}

/// 0 = playing on, 1 = checkmate, 2 = stalemate, 3 = fifty-move rule, 4 = insufficient material, 5 = threefold repetition.
#[no_mangle]
pub extern "C" fn game_status() -> i32 {
    with_game(|g| {
        if legal_moves_of(&g.board).is_empty() {
            return if g.board.checkers().is_empty() { 2 } else { 1 };
        }
        if g.board.halfmove_clock() >= 100 {
            return 3;
        }
        if eval::is_insufficient_material(&g.board) {
            return 4;
        }
        let h = g.board.hash();
        if g.history.iter().filter(|&&x| x == h).count() >= 3 {
            return 5;
        }
        0
    })
}

/// "<uci>:<san> <uci>:<san> ..."
#[no_mangle]
pub extern "C" fn legal_moves() -> u32 {
    let s = with_game(|g| {
        legal_moves_of(&g.board)
            .iter()
            .map(|&m| format!("{}:{}", display_uci_move(&g.board, m), display_san_move(&g.board, m)))
            .collect::<Vec<_>>()
            .join(" ")
    });
    write_output(&s)
}

// ---- search ----

fn score_text(score: i32) -> String {
    if score >= search::MATE_BOUND {
        format!("mate{}", (search::MATE - score + 1) / 2)
    } else if score <= -search::MATE_BOUND {
        format!("mate-{}", (score + search::MATE + 1) / 2)
    } else {
        score.to_string()
    }
}

/// The shortest search `think`, `think_clock` and `think_depth` run (ms).
const THINK_FLOOR_MS: u32 = 30;
/// The shortest search `analyze` runs (ms).
const ANALYZE_FLOOR_MS: u32 = 20;

fn think_limits(soft_ms: u32, hard_ms: u32) -> u32 {
    think_limits_depth(soft_ms, hard_ms, None)
}

fn think_limits_depth(soft_ms: u32, hard_ms: u32, depth: Option<i32>) -> u32 {
    think_limits_floor(soft_ms, hard_ms, depth, THINK_FLOOR_MS)
}

fn think_limits_floor(soft_ms: u32, hard_ms: u32, depth: Option<i32>, floor_ms: u32) -> u32 {
    let s = with_game(|g| {
        let board = g.board.clone();
        if legal_moves_of(&board).is_empty() {
            return "none".to_string();
        }
        if let Some(bm) = g.book.get_move(&board) {
            if let Ok(mv) = parse_uci_move(&board, &bm) {
                if board.is_legal(mv) {
                    return format!("{} {} book 0 0 0", display_uci_move(&board, mv), display_san_move(&board, mv));
                }
            }
        }
        LAST_INFO.lock().unwrap().clear(); #[cfg(target_feature = "atomics")] crate::mt::reset_first_depth();
        let soft = Duration::from_millis(soft_ms.max(floor_ms) as u64);
        let hard = Duration::from_millis(hard_ms.max(floor_ms) as u64);
        let limits = search::Limits { depth, soft: Some(soft), hard: Some(hard), nodes: None, asked: None };
        let stop = Arc::new(AtomicBool::new(false));
        let (best, score) = search::search_position(&board, &g.history, limits, stop, true);
        let depth = last_depth();
        match best {
            None => "none".to_string(),
            Some(mv) => {
                let sc = score_text(score);
                let sacrifice = !search::see_ge(&board, mv, -90);
                let swindle = search::LAST_SWINDLE.load(Ordering::Relaxed);
                format!(
                    "{} {} {} {} {} {}",
                    display_uci_move(&board, mv),
                    display_san_move(&board, mv),
                    sc,
                    depth,
                    sacrifice as u8,
                    swindle as u8
                )
            }
        }
    });
    write_output(&s)
}

/// Search the current position for `ms` milliseconds (at least 30).
#[no_mangle]
pub extern "C" fn think(ms: u32) -> u32 {
    think_limits(ms, ms)
}

/// Search with a soft and a hard limit in milliseconds (from the game clock).
#[no_mangle]
pub extern "C" fn think_clock(soft_ms: u32, hard_ms: u32) -> u32 {
    think_limits(soft_ms, hard_ms.max(soft_ms))
}

/// ChessVision 2.0.2: `think_clock` with its own time floor (1-30 ms instead of 30), for short searches the page wants
/// to stay short.
#[no_mangle]
pub extern "C" fn think_floor(soft_ms: u32, hard_ms: u32, floor_ms: u32) -> u32 {
    think_limits_floor(soft_ms, hard_ms.max(soft_ms), None, floor_ms.clamp(1, THINK_FLOOR_MS))
}

/// One step of a search that can be cancelled between steps (for pondering): search to `depth` plies, at most `hard_ms`
/// milliseconds, and answer like `think`. The hash table is kept between calls, so calling it with depth 1, 2, 3 ...
/// resumes where the last call ended. The page decides when to stop; nothing here runs between two calls.
#[no_mangle]
pub extern "C" fn think_depth(depth: u32, hard_ms: u32) -> u32 {
    think_limits_depth(hard_ms, hard_ms, Some((depth as i32).clamp(1, 64)))
}

/// Set the size of the hash table in MB (1-256, default 32). Takes effect at the next search (the table is then re-made
/// empty). Returns the size in use. Call it before the first search.
#[no_mangle]
pub extern "C" fn set_tt_mb(mb: u32) -> u32 {
    with_game(|_| ()); #[cfg(target_feature = "atomics")] if !crate::mt::is_owner() { return search::TT_SIZE_MB.load(Ordering::Relaxed) as u32; }
    let mb = (mb as usize).clamp(1, 256);
    search::TT_SIZE_MB.store(mb, Ordering::Relaxed);
    mb as u32
}

/// Neutral analysis of the current position for the game review: the Tal personality
/// (aggression, sacrifice appetite, contempt) is switched off so the evaluation is objective, and so are the
/// swindles and the "finish beautifully" mates (search.rs: "Analysis turns it off").
/// Output: "cp <n> <best-uci> <best-san> <depth>" or "mate <n> <best-uci> <best-san> <depth>",
/// from White's point of view, or "none" when there is no legal move.
#[no_mangle]
pub extern "C" fn analyze(ms: u32) -> u32 {
    analyze_ms(ms.max(ANALYZE_FLOOR_MS))
}

/// ChessVision 2.0.2: `analyze` with its own time floor (1-20 ms instead of 20). The ponder job ranks the opponent's
/// moves with one very short analysis after each (5-12 ms); with the 20 ms floor every one of them took 20 ms.
#[no_mangle]
pub extern "C" fn analyze_floor(ms: u32, floor_ms: u32) -> u32 {
    analyze_ms(ms.max(floor_ms.clamp(1, ANALYZE_FLOOR_MS)))
}

fn analyze_ms(ms: u32) -> u32 {
    let s = with_game(|g| {
        let board = g.board.clone();
        if legal_moves_of(&board).is_empty() {
            return "none".to_string();
        }
        let aggression = eval::AGGRESSION.load(Ordering::Relaxed);
        eval::AGGRESSION.store(100, Ordering::Relaxed);
        let sac_bonus = search::SACRIFICE_BONUS.load(Ordering::Relaxed);
        search::SACRIFICE_BONUS.store(0, Ordering::Relaxed);
        let contempt = search::CONTEMPT.load(Ordering::Relaxed);
        search::CONTEMPT.store(0, Ordering::Relaxed);
        let beautiful = search::BEAUTIFUL_MATES.load(Ordering::Relaxed);
        search::BEAUTIFUL_MATES.store(false, Ordering::Relaxed);
        let swindle = search::SWINDLE.load(Ordering::Relaxed);
        search::SWINDLE.store(false, Ordering::Relaxed);
        let last_score = search::LAST_SCORE.load(Ordering::Relaxed);
        let last_obj = search::LAST_OBJ.load(Ordering::Relaxed);
        LAST_INFO.lock().unwrap().clear();
        let t = Duration::from_millis(ms as u64);
        let limits = search::Limits { depth: None, soft: Some(t), hard: Some(t), nodes: None, asked: None };
        let stop = Arc::new(AtomicBool::new(false));
        let (best, score) = search::search_position(&board, &g.history, limits, stop, true);
        eval::AGGRESSION.store(aggression, Ordering::Relaxed);
        search::SACRIFICE_BONUS.store(sac_bonus, Ordering::Relaxed);
        search::CONTEMPT.store(contempt, Ordering::Relaxed);
        search::BEAUTIFUL_MATES.store(beautiful, Ordering::Relaxed);
        search::SWINDLE.store(swindle, Ordering::Relaxed);
        search::LAST_SCORE.store(last_score, Ordering::Relaxed);
        search::LAST_OBJ.store(last_obj, Ordering::Relaxed);
        let depth = last_depth();
        let Some(mv) = best else { return "none".to_string() };
        let sign = if board.side_to_move() == Color::White { 1 } else { -1 };
        let kind_value = if score.abs() < search::MATE_BOUND {
            format!("cp {}", sign * score)
        } else {
            let n = (search::MATE - score.abs() + 1) / 2 * sign;
            format!("mate {}", if score > 0 { n } else { -n })
        };
        format!("{} {} {} {}", kind_value, display_uci_move(&board, mv), display_san_move(&board, mv), depth)
    });
    write_output(&s)
}

/// The move the hash table holds for the current position (after a search that went through it), or "none".
#[no_mangle]
pub extern "C" fn ponder_move() -> u32 {
    let s = with_game(|g| {
        let tt = search::get_global_tt(search::TT_SIZE_MB.load(Ordering::Relaxed));
        match tt.probe(g.board.hash()).and_then(|d| d.mv) {
            Some(mv) if g.board.is_legal(mv) => format!("{}", display_uci_move(&g.board, mv)),
            _ => "none".to_string(),
        }
    });
    write_output(&s)
}

/// Static exchange value (centipawns) of one UCI move in the current position; 0 when it is not legal.
#[no_mangle]
pub extern "C" fn move_see(len: u32) -> i32 {
    let input = read_input(len);
    with_game(|g| match parse_uci_move(&g.board, input.trim()) {
        Ok(mv) if g.board.is_legal(mv) => search::see(&g.board, mv),
        _ => 0,
    })
}

/// 1 when the UCI move is a theory move of the curated book in the current position (either side), else 0.
#[no_mangle]
pub extern "C" fn is_book_move(len: u32) -> i32 {
    let input = read_input(len);
    with_game(|g| g.book.is_curated_move(&g.board, input.trim()) as i32)
}

/// Empty the hash table (new game).
#[no_mangle]
pub extern "C" fn clear_hash() {
    search::clear_global_tt();
}

/// Benchmarks and tests only (ChessVision 2.0.2): the latest `info depth ...` line of the last search, "" when there is
/// none. A book move does not search, so the line is then still the one of the search before.
#[no_mangle]
pub extern "C" fn last_info() -> u32 {
    let s = LAST_INFO.lock().unwrap().clone();
    write_output(&s)
}

/// ChessVision 2.0.7: the threaded build (shared memory, Lazy SMP helpers, shared-hash pondering), see src/mt.rs.
#[cfg(target_feature = "atomics")]
pub mod mt;

// ---- ChessVision 2.0.8: engine options at run time ----
//
// `set_option(len)` reads "<name> <value>" from the I/O buffer; `get_option(len)` reads "<name>"; `reset_options()`
// restores every value below to the one the build started with (the compiled-in defaults, which never change).
//
// * The five ChessVision options: deep_min_ms, tal_look_min_ms, pressure_start, after_sac_bonus, rescue_tt_mb.
// * `aggro_dev 1|0` opens / closes the developer knobs: the `x_*` names of upstream AggroChess's `setoption` (uci.rs),
//   with upstream's meaning and clamps, plus `swindle`. Upstream answers them only when the environment variable
//   AGGRO_DEV is set; the web build has neither uci.rs nor an environment (`std::env` is empty on
//   wasm32-unknown-unknown), so this run-time switch takes the variable's place. Experimental: off unless asked for.
// * `get_option("deep")`: 1 when the last search of this instance ran in deep mode (read only).
//
// Threaded build: one memory for every instance, so most values are shared. Only the owner (the main instance) changes
// a shared value; another instance accepts it (answers 1) and leaves it to the owner. The four values that live in the
// per-search context (x_sacbonus, x_contempt, x_aggression, swindle) are per instance: each instance sets its own.
// Options are only changed between searches (the workers run one request at a time).

/// One run-time value: get / raw store (the store does no clamping; `clamp` is applied to what the caller sent).
struct Knob {
    name: &'static str,
    /// a developer knob (needs `aggro_dev 1`)
    dev: bool,
    /// true / false value ("true", "false", "1", "0")
    boolean: bool,
    /// per instance in the threaded build (the per-search context)
    own: bool,
    lo: i32,
    hi: i32,
    get: fn() -> i32,
    put: fn(i32),
}

macro_rules! knob_i {
    ($name:expr, $dev:expr, $own:expr, $lo:expr, $hi:expr, $s:path) => {
        Knob { name: $name, dev: $dev, boolean: false, own: $own, lo: $lo, hi: $hi, get: || $s.load(Ordering::Relaxed), put: |v| $s.store(v, Ordering::Relaxed) }
    };
}
macro_rules! knob_b {
    ($name:expr, $own:expr, $s:path) => {
        Knob { name: $name, dev: true, boolean: true, own: $own, lo: 0, hi: 1, get: || $s.load(Ordering::Relaxed) as i32, put: |v| $s.store(v != 0, Ordering::Relaxed) }
    };
}

const I_MAX: i32 = i32::MAX;
const I_MIN: i32 = i32::MIN + 1;

static KNOBS: &[Knob] = &[
    // the five ChessVision options (2.0.8)
    knob_i!("deep_min_ms", false, false, 0, 60000, search::DEEP_MIN_MS),
    knob_i!("tal_look_min_ms", false, false, 0, 60000, search::TAL_LOOK_MIN_MS),
    knob_i!("pressure_start", false, false, 1, 200, search::PRESSURE_START),
    knob_i!("after_sac_bonus", false, false, -1, 1000, search::AFTER_SAC_BONUS),
    knob_i!("rescue_tt_mb", false, false, 1, 256, search::RESCUE_TT_MB),
    // upstream's hidden knobs (uci.rs, AGGRO_DEV), same names, same clamps; x_looktt is capped at 64 MB here (upstream
    // 1024): the threaded build's memory plan counts 80 MiB of look / rescue tables per searching instance
    knob_i!("x_nnuescale", true, false, I_MIN, I_MAX, crate::nnue::OUT_SCALE),
    knob_i!("x_sacbonus", true, true, I_MIN, I_MAX, search::SACRIFICE_BONUS),
    knob_i!("x_aftersac", true, false, I_MIN, I_MAX, search::AFTER_SAC_BONUS),
    knob_i!("x_deadbishop", true, false, I_MIN, I_MAX, search::DEAD_BISHOP),
    knob_i!("x_quiettries", true, false, I_MIN, I_MAX, search::QUIET_TRIES),
    knob_b!("x_hangsacs", false, search::HANG_SACS),
    knob_i!("x_rootbelow", true, false, I_MIN, I_MAX, search::ROOT_FULL_BELOW),
    knob_i!("x_rootdraw", true, false, I_MIN, I_MAX, search::ROOT_DRAW_ESCAPE),
    knob_b!("x_stalebox", false, search::STALEMATE_BOX),
    knob_b!("x_rescue", false, search::RESCUE),
    knob_i!("x_rescuebelow", true, false, I_MIN, I_MAX, search::RESCUE_BELOW),
    knob_i!("x_rescuepct", true, false, I_MIN, I_MAX, search::RESCUE_PCT),
    knob_i!("x_rescuemax", true, false, I_MIN, I_MAX, search::RESCUE_MAX),
    knob_i!("x_stalescale", true, false, 0, 64, crate::eval::STALEMATE_BOX_SCALE),
    knob_i!("x_rescuequick", true, false, I_MIN, I_MAX, search::RESCUE_QUICK_PCT),
    knob_i!("x_rescuedrop", true, false, I_MIN, I_MAX, search::RESCUE_DROP),
    knob_i!("x_resmax", true, false, I_MIN, I_MAX, search::ROOT_RESEARCH_MAX),
    knob_i!("x_winsac", true, false, I_MIN, I_MAX, search::WIN_SAC_AT),
    knob_i!("x_winsacfloor", true, false, I_MIN, I_MAX, search::WIN_SAC_FLOOR),
    knob_b!("x_winsacnow", false, search::WIN_SAC_NOW),
    knob_i!("x_nullverify", true, false, I_MIN, I_MAX, search::NULL_VERIFY),
    knob_i!("x_nullvdepth", true, false, I_MIN, I_MAX, search::NULL_VERIFY_DEPTH),
    knob_b!("x_zugz", false, search::ZUGZWANG_GUARD),
    knob_b!("x_sealed", false, search::SEALED),
    knob_i!("x_clamp", true, false, I_MIN, I_MAX, crate::eval::KING_CLAMP),
    knob_i!("x_chain", true, false, I_MIN, I_MAX, search::CHAIN_BONUS),
    knob_i!("x_chainmin", true, false, I_MIN, I_MAX, search::CHAIN_MIN),
    knob_i!("x_chainmoves", true, false, I_MIN, I_MAX, search::CHAIN_MOVES),
    knob_i!("x_sacfloor", true, false, I_MIN, I_MAX, search::SAC_FLOOR),
    knob_i!("x_aggression", true, true, I_MIN, I_MAX, crate::eval::AGGRESSION),
    knob_i!("x_contempt", true, true, I_MIN, I_MAX, search::CONTEMPT),
    knob_b!("x_sacattack", false, search::SAC_NEEDS_ATTACK),
    knob_b!("x_talsacs", false, search::TAL_SACS),
    knob_b!("x_fortress", false, search::FORTRESS),
    knob_i!("x_talbelow", true, false, I_MIN, I_MAX, search::TAL_MODE_BELOW),
    knob_i!("x_egblend", true, false, 0, 100, search::EG_BLEND),
    knob_i!("x_eglmr", true, false, I_MIN, I_MAX, search::EG_LMR),
    knob_i!("x_drawesc", true, false, I_MIN, I_MAX, search::DRAW_ESCAPE),
    knob_b!("x_ocbnet", false, crate::nnue::OCB_NET_ON),
    knob_i!("x_disagree", true, false, I_MIN, I_MAX, search::DISAGREE_MARGIN),
    knob_i!("x_collapse", true, false, I_MIN, I_MAX, search::COLLAPSE_LOOK),
    knob_b!("x_ocb", false, search::OCB_SCALE),
    knob_b!("x_eglook", false, search::ENDGAME_LOOK),
    knob_b!("x_lookquiet", false, search::TAL_LOOK_QUIET),
    knob_i!("x_lookmin", true, false, 0, I_MAX, search::TAL_LOOK_MIN_MS),
    knob_i!("x_deepms", true, false, 0, I_MAX, search::DEEP_MIN_MS),
    knob_i!("x_looktt", true, false, 1, 64, search::LOOK_TT_MB),
    knob_i!("x_mateprobe", true, false, 0, I_MAX, search::MATE_PROBE),
    knob_i!("x_mpdepth", true, false, I_MIN, I_MAX, search::MATE_PROBE_DEPTH),
    knob_b!("x_looktal", false, search::LOOK_TAL),
    knob_i!("x_mpshare", true, false, 0, I_MAX, search::MATE_PROBE_SHARE),
    knob_i!("x_sacpvply", true, false, I_MIN, I_MAX, search::SAC_PV_PLY),
    // x_prime / x_tallook: upstream sets the switch (> 0) and the share (at least 1) from one number; read back as the
    // share when on, 0 when off
    Knob { name: "x_prime", dev: true, boolean: false, own: false, lo: I_MIN, hi: I_MAX,
        get: || if search::PRIME.load(Ordering::Relaxed) { search::PRIME_PCT.load(Ordering::Relaxed) } else { 0 },
        put: |v| { search::PRIME.store(v > 0, Ordering::Relaxed); search::PRIME_PCT.store(v.max(1), Ordering::Relaxed) } },
    knob_b!("x_lookprime", false, search::LOOK_PRIME),
    knob_i!("x_lookpromising", true, false, I_MIN, I_MAX, search::TAL_LOOK_PCT_PROMISING),
    knob_i!("x_lookprimepct", true, false, I_MIN, I_MAX, search::LOOK_PRIME_PCT),
    knob_i!("x_mpdeficit", true, false, I_MIN, I_MAX, search::MATE_PROBE_DEFICIT),
    knob_b!("x_egwide", false, search::EG_BLEND_WIDE),
    knob_b!("x_netalways", false, search::NET_ALWAYS),
    knob_b!("x_zonelmr", false, search::ZONE_SAC_LMR),
    knob_b!("x_zoneorder", false, search::ZONE_SAC_ORDER),
    Knob { name: "x_tallook", dev: true, boolean: false, own: false, lo: I_MIN, hi: I_MAX,
        get: || if search::TAL_LOOK.load(Ordering::Relaxed) { search::TAL_LOOK_PCT.load(Ordering::Relaxed) } else { 0 },
        put: |v| { search::TAL_LOOK.store(v > 0, Ordering::Relaxed); search::TAL_LOOK_PCT.store(v.max(1), Ordering::Relaxed) } },
    knob_b!("x_sacpv", false, search::SAC_PV),
    knob_b!("x_matenet", false, search::MATE_NET),
    knob_b!("x_sacfull", false, search::SAC_FULL_DEPTH),
    knob_b!("x_sacverify", false, search::SAC_VERIFY),
    knob_i!("x_sacunits", true, false, I_MIN, I_MAX, search::SAC_FULL_UNITS),
    knob_b!("x_pressure", false, search::SAC_PRESSURE),
    knob_i!("x_pstart", true, false, I_MIN, I_MAX, search::PRESSURE_START),
    knob_i!("x_pstep", true, false, I_MIN, I_MAX, search::PRESSURE_STEP),
    knob_b!("x_nnue", false, search::USE_NNUE),
    // upstream's "swindle" (also behind AGGRO_DEV there)
    knob_b!("swindle", true, search::SWINDLE),
];

/// The developer knobs are open (`aggro_dev 1`): the web build's stand-in for upstream's AGGRO_DEV variable.
#[cfg_attr(target_feature = "atomics", thread_local)]
static DEV_OPEN: AtomicBool = AtomicBool::new(false);

/// Every knob's value when the build started, taken before the first change (shared; the per-instance values start
/// equal in every instance).
static START: std::sync::OnceLock<Vec<i32>> = std::sync::OnceLock::new();
fn start_values() -> &'static [i32] {
    START.get_or_init(|| KNOBS.iter().map(|k| (k.get)()).collect())
}

/// May this instance store knob `k`? (threaded build: shared values only on the owner)
fn may_store(k: &Knob) -> bool {
    let _ = k;
    #[cfg(target_feature = "atomics")]
    if !k.own && !crate::mt::is_owner() {
        return false;
    }
    true
}

fn parse_value(k: &Knob, v: &str) -> Option<i32> {
    if k.boolean {
        return match v.to_ascii_lowercase().as_str() {
            "true" | "1" | "on" => Some(1),
            "false" | "0" | "off" => Some(0),
            _ => None,
        };
    }
    v.parse::<i64>().ok().map(|n| n.clamp(k.lo as i64, k.hi as i64) as i32)
}

/// "<name> <value>": 1 when applied (threaded build, a shared value on a non-owner instance: accepted, left to the
/// owner), 0 for an unknown name, a closed developer knob or a value that does not parse (nothing changes then).
#[no_mangle]
pub extern "C" fn set_option(len: u32) -> i32 {
    let input = read_input(len);
    let mut it = input.split_whitespace();
    let (Some(name), Some(value), None) = (it.next(), it.next(), it.next()) else { return 0 };
    let name = name.to_ascii_lowercase();
    start_values();
    if name == "aggro_dev" {
        return match value {
            "1" | "true" | "on" => { DEV_OPEN.store(true, Ordering::Relaxed); 1 }
            "0" | "false" | "off" => { DEV_OPEN.store(false, Ordering::Relaxed); 1 }
            _ => 0,
        };
    }
    let Some(k) = KNOBS.iter().find(|k| k.name == name) else { return 0 };
    if k.dev && !DEV_OPEN.load(Ordering::Relaxed) {
        return 0;
    }
    let Some(v) = parse_value(k, value) else { return 0 };
    if may_store(k) {
        (k.put)(v);
    }
    1
}

/// "<name>": the current value, `i32::MIN` for an unknown name. Also "deep" (the last search of this instance ran in
/// deep mode: 1, else 0) and "aggro_dev" (the developer knobs are open: 1).
#[no_mangle]
pub extern "C" fn get_option(len: u32) -> i32 {
    let input = read_input(len);
    let name = input.trim().to_ascii_lowercase();
    match name.as_str() {
        "deep" => search::DEEP.load(Ordering::Relaxed) as i32,
        "aggro_dev" => DEV_OPEN.load(Ordering::Relaxed) as i32,
        _ => KNOBS.iter().find(|k| k.name == name).map_or(i32::MIN, |k| (k.get)()),
    }
}

/// Every value back to the compiled-in default (4000, 4000, 20, 60, 64 for the five options; the developer knobs too),
/// and the developer knobs closed. Threaded build: shared values only on the owner.
#[no_mangle]
pub extern "C" fn reset_options() {
    let start = start_values();
    for (k, &v) in KNOBS.iter().zip(start) {
        if may_store(k) && (k.get)() != v {
            (k.put)(v);
        }
    }
    DEV_OPEN.store(false, Ordering::Relaxed);
}

/// Debug: "name=value ..." of the five options and every developer knob that differs from its default ("" = none).
#[no_mangle]
pub extern "C" fn list_options() -> u32 {
    let start = start_values();
    let s = KNOBS
        .iter()
        .zip(start)
        .filter(|(k, &v)| !k.dev || (k.get)() != v)
        .map(|(k, _)| format!("{}={}", k.name, (k.get)()))
        .collect::<Vec<_>>()
        .join(" ");
    write_output(&s)
}
