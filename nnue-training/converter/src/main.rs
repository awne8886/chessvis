//! Leela V6 training chunks -> AggroChess 32-byte records.
//!
//! leela2agg verify <tar> <max_games> <rev> <flip>   one line per position (orientation test)
//! leela2agg convert <out.bin> <skip_plies> <tar>...  filtered conversion, prints stats
//! leela2agg scorestats <file.bin>...                 |score| distribution of 32-byte records
//!
//! V6 record (8356 bytes, little endian): version u32, input_format u32, probs f32[1858],
//! planes u64[104], castling us_ooo us_oo them_ooo them_oo u8, stm u8, rule50 u8,
//! invariance u8, dummy u8, root_q best_q root_d best_d root_m best_m plies_left
//! result_q result_d played_q played_d played_m orig_q orig_d orig_m f32, visits u32,
//! played_idx u16, best_idx u16, policy_kld f32, reserved u32.
//! Planes are from the side to move's view ("us" = side to move, rank 1 = its back rank).

use cozy_chess::{Board, Move, Piece, Square};
use rayon::prelude::*;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::Mutex;

const REC: usize = 8356;
const OFF_PLANES: usize = 7440;
const OFF_CASTLE: usize = 8272;
const OFF_F: usize = 8280;

fn f32_at(r: &[u8], o: usize) -> f32 {
    f32::from_le_bytes(r[o..o + 4].try_into().unwrap())
}
fn u16_at(r: &[u8], o: usize) -> u16 {
    u16::from_le_bytes(r[o..o + 2].try_into().unwrap())
}
fn plane(r: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(r[OFF_PLANES + 8 * i..OFF_PLANES + 8 * i + 8].try_into().unwrap())
}

/// lc0's 1858-entry policy move table: (from, to, promo) in the side to move's frame.
/// promo: 0 = none (incl. knight promotion), 1 = q, 2 = r, 3 = b.
fn move_table() -> Vec<(u8, u8, u8)> {
    let mut t = Vec::new();
    for from in 0..64i32 {
        let (fr, ff) = (from / 8, from % 8);
        for to in 0..64i32 {
            if to == from {
                continue;
            }
            let (tr, tf) = (to / 8, to % 8);
            let (dr, df) = ((tr - fr).abs(), (tf - ff).abs());
            let queen = dr == 0 || df == 0 || dr == df;
            let knight = (dr == 1 && df == 2) || (dr == 2 && df == 1);
            if queen || knight {
                t.push((from as u8, to as u8, 0));
            }
        }
    }
    for ff in 0..8i32 {
        for df in [-1i32, 0, 1] {
            let tf = ff + df;
            if !(0..8).contains(&tf) {
                continue;
            }
            for p in 1..=3u8 {
                t.push(((48 + ff) as u8, (56 + tf) as u8, p));
            }
        }
    }
    assert_eq!(t.len(), 1858);
    t
}

#[derive(Clone, Copy)]
struct Orient {
    rev: bool,  // bits within each byte reversed (file mirror)
    flip: bool, // board flipped vertically when Black is to move
}

/// bit index of a plane -> square in the side to move's frame -> absolute square
fn abs_sq(bit: usize, o: Orient, black: bool) -> usize {
    let s = if o.rev { (bit & !7) | (7 - (bit & 7)) } else { bit };
    if o.flip && black { s ^ 56 } else { s }
}

struct Decoded {
    board: Option<Board>,
    fen: String,
    black: bool,
    castle_mask: u8, // K Q k q = 1 2 4 8
}

/// Decode the current position (planes 0..12). Previous-position planes give en passant.
fn decode(r: &[u8], o: Orient) -> Decoded {
    let black = r[OFF_CASTLE + 4] != 0;
    let mut grid: [Option<(bool, usize)>; 64] = [None; 64]; // (is_white, piece)
    let mut clash = false;
    for p in 0..12 {
        let mut bb = plane(r, p);
        let ours = p < 6;
        let white = ours != black;
        while bb != 0 {
            let bit = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let s = abs_sq(bit, o, black);
            if grid[s].is_some() {
                clash = true;
            }
            grid[s] = Some((white, p % 6));
        }
    }
    let c = &r[OFF_CASTLE..OFF_CASTLE + 4]; // us_ooo us_oo them_ooo them_oo
    let (w_ooo, w_oo, b_ooo, b_oo) = if black { (c[2], c[3], c[0], c[1]) } else { (c[0], c[1], c[2], c[3]) };
    let mut cm = 0u8;
    let mut cs = String::new();
    if w_oo != 0 { cs.push('K'); cm |= 1; }
    if w_ooo != 0 { cs.push('Q'); cm |= 2; }
    if b_oo != 0 { cs.push('k'); cm |= 4; }
    if b_ooo != 0 { cs.push('q'); cm |= 8; }
    if cs.is_empty() { cs.push('-'); }
    // en passant: one of their pawns now on stm-frame rank 5 that was on stm-frame rank 7 in
    // the previous position (planes 13.., same frame), same file
    let mut ep = String::from("-");
    let their_now = plane(r, 6);
    let their_prev = plane(r, 13 + 6);
    let bit = |s: usize| if o.rev { (s & !7) | (7 - (s & 7)) } else { s };
    for f in 0..8usize {
        let now = 32 + f;
        let was = 48 + f;
        if their_now >> bit(now) & 1 == 1 && their_prev >> bit(was) & 1 == 1 && their_now >> bit(was) & 1 == 0 && their_prev >> bit(now) & 1 == 0 {
            let target = 40 + f;
            let a = if o.flip && black { target ^ 56 } else { target };
            ep = format!("{}{}", (b'a' + (a % 8) as u8) as char, a / 8 + 1);
        }
    }
    let mut fen = String::new();
    for rk in (0..8).rev() {
        let mut e = 0;
        for fl in 0..8 {
            match grid[rk * 8 + fl] {
                None => e += 1,
                Some((w, p)) => {
                    if e > 0 { fen.push_str(&e.to_string()); e = 0; }
                    let ch = b"pnbrqk"[p] as char;
                    fen.push(if w { ch.to_ascii_uppercase() } else { ch });
                }
            }
        }
        if e > 0 { fen.push_str(&e.to_string()); }
        if rk > 0 { fen.push('/'); }
    }
    let rule50 = r[OFF_CASTLE + 5];
    fen = format!("{} {} {} {} {} 1", fen, if black { 'b' } else { 'w' }, cs, ep, rule50);
    let mut board = if clash { None } else { Board::from_fen(&fen, false).ok() };
    if board.is_none() && ep != "-" {
        // cozy rejects an en passant square that is not capturable; retry without it
        let f2: Vec<&str> = fen.split(' ').collect();
        let fen2 = format!("{} {} {} - {} 1", f2[0], f2[1], f2[2], f2[4]);
        board = if clash { None } else { Board::from_fen(&fen2, false).ok() };
    }
    Decoded { board, fen, black, castle_mask: cm }
}

fn rel(sq: Square, black: bool) -> u8 {
    let s = sq as u8;
    if black { s ^ 56 } else { s }
}

fn legal_moves(b: &Board) -> Vec<Move> {
    let mut v = Vec::new();
    b.generate_moves(|m| { v.extend(m); false });
    v
}

/// Policy indices a legal move may have (castling: king->g/c file and king->rook).
fn move_indices(b: &Board, m: Move, black: bool, idx: &HashMap<(u8, u8, u8), u16>) -> Vec<u16> {
    let promo = match m.promotion { Some(Piece::Queen) => 1, Some(Piece::Rook) => 2, Some(Piece::Bishop) => 3, _ => 0 };
    let from = rel(m.from, black);
    let to = rel(m.to, black);
    let mut out = Vec::new();
    if let Some(&i) = idx.get(&(from, to, promo)) { out.push(i); }
    let castle = b.piece_on(m.from) == Some(Piece::King) && b.color_on(m.to) == Some(b.side_to_move());
    if castle {
        let kto = if (m.to as u8 % 8) > (m.from as u8 % 8) { (from & !7) | 6 } else { (from & !7) | 2 };
        if let Some(&i) = idx.get(&(from, kto, 0)) { out.push(i); }
    }
    out
}

/// Is the move with policy index `i` a capture in this position? (incl. en passant)
fn is_capture(b: &Board, i: u16, black: bool, table: &[(u8, u8, u8)]) -> bool {
    let (f, t, _) = table[i as usize];
    let (f, t) = if black { (f ^ 56, t ^ 56) } else { (f, t) };
    let (fs, ts) = (Square::index(f as usize), Square::index(t as usize));
    if b.color_on(ts) == Some(!b.side_to_move()) {
        return true;
    }
    b.piece_on(fs) == Some(Piece::Pawn) && (f % 8) != (t % 8) && b.piece_on(ts).is_none()
}

/// q (side to move's W-L) -> centipawns on the trainer's scale:
/// sigmoid(cp / 400) == (1 + q) / 2  <=>  cp = 800 * atanh(q)
fn q_to_cp(q: f32, k: f64) -> i16 {
    let q = q.clamp(-0.995, 0.995) as f64;
    (k * q.atanh()).round() as i16
}

fn pack(board: &Board, score_white: i16, result: u8, castle: u8) -> [u8; 32] {
    let mut out = [0u8; 32];
    let occ = board.occupied().0;
    out[0..8].copy_from_slice(&occ.to_le_bytes());
    let mut it = occ;
    let mut i = 0;
    while it != 0 {
        let s = it.trailing_zeros() as usize;
        it &= it - 1;
        let sq = Square::index(s);
        let nib = ((board.color_on(sq).unwrap() as u8) << 3) | board.piece_on(sq).unwrap() as u8;
        out[8 + i / 2] |= if i % 2 == 0 { nib } else { nib << 4 };
        i += 1;
    }
    out[24..26].copy_from_slice(&score_white.to_le_bytes());
    out[26] = result;
    out[27] = board.side_to_move() as u8;
    out[28] = castle; // informational only (KQkq bits); trainer and engine ignore bytes 28..32
    out
}

/// Iterate the games (.gz members) of a tar file: (name, decompressed bytes).
fn for_each_game(tar_path: &str, mut f: impl FnMut(&str, &[u8])) -> u64 {
    let file = std::fs::File::open(tar_path).expect("tar");
    let mut ar = tar::Archive::new(std::io::BufReader::with_capacity(1 << 20, file));
    let mut buf = Vec::new();
    let mut raw = Vec::new();
    let mut bad = 0;
    let entries = match ar.entries() { Ok(e) => e, Err(_) => return 1 };
    for e in entries {
        let mut e = match e { Ok(e) => e, Err(_) => { bad += 1; break } };
        let name = e.path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        if !name.ends_with(".gz") {
            continue;
        }
        raw.clear();
        if e.read_to_end(&mut raw).is_err() { bad += 1; continue; }
        buf.clear();
        if flate2::read::GzDecoder::new(&raw[..]).read_to_end(&mut buf).is_err() { bad += 1; continue; }
        if buf.len() % REC != 0 || buf.is_empty() { bad += 1; continue; }
        if u32::from_le_bytes(buf[0..4].try_into().unwrap()) != 6 || u32::from_le_bytes(buf[4..8].try_into().unwrap()) != 1 { bad += 1; continue; }
        f(&name, &buf);
    }
    bad
}

fn kscale() -> f64 {
    std::env::var("QK").ok().and_then(|v| v.parse().ok()).unwrap_or(800.0)
}

fn verify(args: &[String]) {
    let tar_path = &args[0];
    let max_games: usize = args[1].parse().unwrap();
    let o = Orient { rev: args[2] == "1", flip: args[3] == "1" };
    let table = move_table();
    let idx: HashMap<(u8, u8, u8), u16> = table.iter().enumerate().map(|(i, &m)| (m, i as u16)).collect();
    let k = kscale();
    let mut games = 0;
    let out = std::io::stdout();
    let mut out = out.lock();
    for_each_game(tar_path, |name, buf| {
        if games >= max_games { return; }
        games += 1;
        for (ply, r) in buf.chunks_exact(REC).enumerate() {
            let d = decode(r, o);
            let inv = r[OFF_CASTLE + 6];
            let best_q = f32_at(r, OFF_F + 4);
            let result_q = f32_at(r, OFF_F + 28);
            let best_idx = u16_at(r, 8346);
            let (valid, legal_ok, nlegal, npol, best_legal, cap, chk) = match &d.board {
                None => (0, 0, 0, 0, 0, 0, 0),
                Some(b) => {
                    let mut want = 0usize;
                    let mut best_legal = 0;
                    let mut all_found = true;
                    let moves = legal_moves(b);
                    for &m in &moves {
                        let ids = move_indices(b, m, d.black, &idx);
                        match ids.iter().copied().find(|&i| f32_at(r, 8 + 4 * i as usize) >= 0.0) { Some(_) => want += 1, None => all_found = false }
                        if ids.contains(&best_idx) { best_legal = 1; }
                    }
                    let npol = (0..1858).filter(|&i| f32_at(r, 8 + 4 * i) >= 0.0).count();
                    let ok = all_found && npol == want;
                    (1, ok as u8, moves.len(), npol, best_legal, is_capture(b, best_idx, d.black, &table) as u8, (!b.checkers().is_empty()) as u8)
                }
            };
            writeln!(out, "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{:.4}\t{:.1}\t{}\t{}\t{}\t{}",
                name.rsplit('/').next().unwrap(), ply, inv, valid, legal_ok, nlegal, npol, best_legal, cap,
                best_q, result_q, q_to_cp(best_q, k), chk, d.castle_mask, d.fen).unwrap();
        }
    });
}

fn convert(args: &[String]) {
    let out_path = &args[0];
    let skip: usize = args[1].parse().unwrap();
    let tars = &args[2..];
    // verified orientation: bits reversed within bytes, board flipped when Black is to move
    let o = Orient { rev: true, flip: true };
    let k = kscale();
    let table = move_table();
    let names = ["records", "games", "early", "invalid", "in_check", "best_capture", "nan_q", "written", "bad_members", "frc_games"];
    let st: Vec<AtomicU64> = (0..names.len()).map(|_| AtomicU64::new(0)).collect();
    let out = Mutex::new(std::io::BufWriter::with_capacity(8 << 20, std::fs::OpenOptions::new().create(true).append(true).open(out_path).expect("out")));
    tars.par_iter().for_each(|t| {
        let mut local: Vec<u8> = Vec::with_capacity(64 << 20);
        let mut c = [0u64; 10];
        c[8] = for_each_game(t, |_, buf| {
            c[1] += 1;
            // Chess960 games (start position not the standard one) are dropped whole
            if !decode(&buf[..REC], o).fen.starts_with("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w") {
                c[9] += 1;
                c[0] += (buf.len() / REC) as u64;
                return;
            }
            for (ply, r) in buf.chunks_exact(REC).enumerate() {
                c[0] += 1;
                if ply < skip { c[2] += 1; continue; }
                let d = decode(r, o);
                let b = match &d.board { Some(b) => b, None => { c[3] += 1; continue } };
                if !b.checkers().is_empty() { c[4] += 1; continue; }
                let best_idx = u16_at(r, 8346);
                if best_idx as usize >= 1858 || is_capture(b, best_idx, d.black, &table) { c[5] += 1; continue; }
                let q = f32_at(r, OFF_F + 4);
                let rq = f32_at(r, OFF_F + 28);
                if !q.is_finite() || !rq.is_finite() { c[6] += 1; continue; }
                let cp = q_to_cp(q, k);
                let (cpw, rw) = if d.black { (-cp, -rq) } else { (cp, rq) };
                let res = if rw > 0.5 { 2 } else if rw < -0.5 { 0 } else { 1 };
                local.extend_from_slice(&pack(b, cpw, res, d.castle_mask));
                c[7] += 1;
            }
        });
        out.lock().unwrap().write_all(&local).unwrap();
        for i in 0..10 { st[i].fetch_add(c[i], Relaxed); }
    });
    out.lock().unwrap().flush().unwrap();
    let s: Vec<String> = names.iter().zip(&st).map(|(n, v)| format!("{}={}", n, v.load(Relaxed))).collect();
    println!("{}", s.join(" "));
}

fn scorestats(args: &[String]) {
    let mut h = [0u64; 8];
    let edges = [100, 300, 600, 1000, 2000, 3000, 10000];
    let (mut n, mut maxv, mut res) = (0u64, 0i32, [0u64; 3]);
    for p in args {
        let v = std::fs::read(p).unwrap();
        for r in v.chunks_exact(32) {
            let s = (i16::from_le_bytes([r[24], r[25]]) as i32).abs();
            maxv = maxv.max(s);
            let k = edges.iter().position(|&e| s < e).unwrap_or(7);
            h[k] += 1;
            res[(r[26] as usize).min(2)] += 1;
            n += 1;
        }
    }
    println!("n={} max|score|={} results(B/D/W)={:.1}%/{:.1}%/{:.1}%", n, maxv, 100.0 * res[0] as f64 / n as f64, 100.0 * res[1] as f64 / n as f64, 100.0 * res[2] as f64 / n as f64);
    let lab = ["<100", "<300", "<600", "<1000", "<2000", "<3000", "<10000", ">=10000"];
    for i in 0..8 { println!("  |score| {:>8} {:6.2}%", lab[i], 100.0 * h[i] as f64 / n as f64); }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1).map(|s| s.as_str()) {
        Some("verify") => verify(&a[2..]),
        Some("convert") => convert(&a[2..]),
        Some("scorestats") => scorestats(&a[2..]),
        _ => eprintln!("usage: verify <tar> <games> <rev> <flip> | convert <out> <skip> <tars..> | scorestats <bins..>"),
    }
}
