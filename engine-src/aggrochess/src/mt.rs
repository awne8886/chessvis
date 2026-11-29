//! ChessVision 2.0.7: the threaded build (`wasm32-unknown-unknown` + atomics, one shared `WebAssembly.Memory`).
//! Compiled only with `target_feature = "atomics"`, so the single-threaded builds are unchanged byte for byte.
//!
//! Every JavaScript worker that runs AggroChess code is one wasm instance of the same module on the same memory, on a
//! slot `k` of its own (0 = the main search, then Lazy SMP helpers and ponder instances; JavaScript picks the numbers):
//!
//! * **stack**: slot 0 runs on the linker's stack (16 MiB, `build.rs`); slot k > 0 first runs on a small bootstrap stack
//!   (`BOOT_STACKS[k]`) and moves to a heap stack of its own that `mt_slot_init` allocates;
//! * **thread-local storage**: slot 0 gets the static TLS block from the start function (the instance that initialises
//!   the memory); slot k > 0 uses `TLS_AREA[k]` (zero memory, never reused: an instance of a shared memory is never
//!   restarted alone);
//! * the order for slot k > 0, before any other export: (1) `__stack_pointer = boot stack top`, (2)
//!   `__wasm_init_tls(TLS_AREA + k * TLS_MAX)`, (3) `mt_slot_init(k, stack_bytes)`, (4) `__stack_pointer = its result`.
//!   Slot 0: `mt_layout()` then `mt_slot_init(0, 0)` (both on the linker stack).
//!
//! Per-instance state (the game, the I/O buffer, results of the last search) is `#[thread_local]` in the files it
//! belongs to. Per-search state that Lazy SMP helpers read while the main search runs (Tal mode, deep mode, the noise,
//! the engine's colour, the personality values analyze() switches off) lives in a `SearchCtx`: every instance has its
//! own, and a helper uses the one of the search it works for, so it sees exactly what a native helper thread sees in
//! the globals (`Ctx<T>` gives the statics their old names and methods).
//!
//! Lazy SMP helpers: `std::thread::spawn` is not available on this target, so helper instances are started by
//! JavaScript before any search and park in `helper_main`. The upstream helper loop body in `search_position_inner` is
//! unchanged; only `std::thread::Builder` is replaced there by `HelperBuilder`, which hands the closure to a parked
//! helper (or drops it when none is parked: the search never waits for a helper to start), and `join` waits until the
//! helper reported done.
//!
//! Stop: each slot has a stop word and a run word in `CTL` (static, in the initial memory, so a JavaScript view made at
//! start stays valid when the memory grows). JavaScript writes the request id into `run[k]` before a search and the id
//! to stop into `stop[k]`; `web_clock::poll_stop` ends the search when `stop[k] >= run[k] > 0` (an atomic load per
//! clock check, no import call).

use crate::search::{self, TranspositionTable};
use std::cell::{Cell, RefCell};
use std::ops::Deref;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};

/// Slots: 1 main + up to 6 helpers + up to 7 ponder instances = 14 used.
pub const MAX_SLOTS: usize = 16;
/// Bootstrap stack of a slot k > 0 (only `mt_slot_init` runs on it).
pub const BOOT_STACK: usize = 64 * 1024;
/// TLS block per slot (the crate needs ~70 KiB: the 64 KiB I/O buffer and the game). Checked against `__tls_size`.
pub const TLS_MAX: usize = 128 * 1024;
/// Fill pattern of the slot stacks (for the high-water mark).
const PATTERN: u8 = 0xA5;

#[repr(C, align(16))]
struct Area<const N: usize>([u8; N]);
static mut BOOT_STACKS: Area<{ MAX_SLOTS * BOOT_STACK }> = Area([0; MAX_SLOTS * BOOT_STACK]);
static mut TLS_AREA: Area<{ MAX_SLOTS * TLS_MAX }> = Area([0; MAX_SLOTS * TLS_MAX]);

/// The shared control words, `CTL[i * MAX_SLOTS + k]`: i = 0 stop, 1 run, 2 helper state, 3 stack base, 4 stack size,
/// 5 stack high-water mark (bytes, written by `mt_stack_scan`).
pub const CTL_STOP: usize = 0;
pub const CTL_RUN: usize = 1;
pub const CTL_STATE: usize = 2;
pub const CTL_STACK_BASE: usize = 3;
pub const CTL_STACK_SIZE: usize = 4;
pub const CTL_STACK_HIGH: usize = 5;
const CTL_ROWS: usize = 6;
#[allow(clippy::declare_interior_mutable_const)]
const Z: AtomicI32 = AtomicI32::new(0);
static CTL: [AtomicI32; CTL_ROWS * MAX_SLOTS] = [Z; CTL_ROWS * MAX_SLOTS];
#[inline]
fn ctl(row: usize, k: usize) -> &'static AtomicI32 {
    &CTL[row * MAX_SLOTS + k]
}

// helper states (CTL row 2; 0 = no helper on that slot)
const H_PARKED: i32 = 1;
const H_CLAIMED: i32 = 2;
const H_READY: i32 = 3;
const H_RUNNING: i32 = 4;
const H_DONE: i32 = 5;

/// What this instance is: 0 = main (owns the shared table), 1 = helper, 2 = ponder.
pub const ROLE_MAIN: i32 = 0;
pub const ROLE_HELPER: i32 = 1;
pub const ROLE_PONDER: i32 = 2;

#[thread_local]
static SLOT: Cell<usize> = Cell::new(0);
#[thread_local]
static ROLE: Cell<i32> = Cell::new(ROLE_MAIN);

// ---------------------------------------------------------------------------
// Per-search context
// ---------------------------------------------------------------------------

/// The per-search values the search reads from globals. Initial values = the statics' initial values in the
/// single-threaded build (eval.rs, search.rs).
pub struct SearchCtx {
    pub tal_mode: AtomicBool,
    pub deep: AtomicBool,
    pub noise: AtomicI32,
    pub noise_seed: AtomicU64,
    pub engine_color: AtomicU8,
    pub aggression: AtomicI32,
    pub contempt: AtomicI32,
    pub sacrifice_bonus: AtomicI32,
    pub swindle: AtomicBool,
    pub beautiful_mates: AtomicBool,
}

impl SearchCtx {
    const fn new() -> Self {
        SearchCtx {
            tal_mode: AtomicBool::new(false),
            deep: AtomicBool::new(false),
            noise: AtomicI32::new(0),
            noise_seed: AtomicU64::new(0),
            engine_color: AtomicU8::new(2),
            aggression: AtomicI32::new(220),
            contempt: AtomicI32::new(50),
            sacrifice_bonus: AtomicI32::new(300),
            swindle: AtomicBool::new(true),
            beautiful_mates: AtomicBool::new(true),
        }
    }
}

#[thread_local]
static OWN: SearchCtx = SearchCtx::new();
/// The context a helper works with while it runs a job (null = its own).
#[thread_local]
static CUR: Cell<*const SearchCtx> = Cell::new(std::ptr::null());

#[inline(always)]
pub fn ctx() -> &'static SearchCtx {
    let p = CUR.get();
    // SAFETY: OWN lives as long as this instance (instances never end alone); a helper's CUR points at the context of
    // the main instance whose search it works for, which waits in `HelperHandle::join` until the helper is done.
    unsafe {
        if p.is_null() {
            &*std::ptr::addr_of!(OWN)
        } else {
            &*p
        }
    }
}

/// A "static" that is a field of the current search context: `TAL_MODE.load(..)` etc. work as with the atomic itself.
pub struct Ctx<T: 'static>(pub fn(&'static SearchCtx) -> &'static T);

impl<T> Deref for Ctx<T> {
    type Target = T;
    #[inline(always)]
    fn deref(&self) -> &T {
        (self.0)(ctx())
    }
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/// Addresses JavaScript needs (u32 each): [layout version, MAX_SLOTS, CTL address, CTL rows, BOOT_STACKS, BOOT_STACK,
/// TLS_AREA, TLS_MAX]. Called on slot 0 only (it runs on the linker stack).
static mut LAYOUT: [u32; 8] = [0; 8];

#[no_mangle]
pub extern "C" fn mt_layout() -> *const u32 {
    // SAFETY: written once by the main instance before any other instance exists
    unsafe {
        LAYOUT = [
            1,
            MAX_SLOTS as u32,
            CTL.as_ptr() as u32,
            CTL_ROWS as u32,
            std::ptr::addr_of!(BOOT_STACKS) as u32,
            BOOT_STACK as u32,
            std::ptr::addr_of!(TLS_AREA) as u32,
            TLS_MAX as u32,
        ];
        std::ptr::addr_of!(LAYOUT) as *const u32
    }
}

/// Set this instance up on slot `k`. k > 0: allocates its stack (`stack_bytes`, filled with the pattern) and returns its
/// top, which JavaScript then puts into `__stack_pointer`. k = 0: fills the free part of the linker stack below the
/// current frame with the pattern and returns 0. Returns 0 for k > 0 when the stack cannot be allocated.
#[no_mangle]
pub extern "C" fn mt_slot_init(k: u32, stack_bytes: u32) -> u32 {
    let k = (k as usize).min(MAX_SLOTS - 1);
    SLOT.set(k);
    if k == 0 {
        // the linker stack: [__stack_low? .. top). With --stack-first it starts at address 0; fill from 1 KiB up to
        // 4 KiB below this frame
        let here = std::hint::black_box(&k) as *const usize as usize;
        let low = 1024usize;
        let high = here.saturating_sub(4096);
        if high > low {
            // SAFETY: memory below the current frame of the linker stack is unused (nothing else runs on this stack)
            unsafe { std::ptr::write_bytes(low as *mut u8, PATTERN, high - low) };
        }
        ctl(CTL_STACK_BASE, 0).store(low as i32, Ordering::SeqCst);
        ctl(CTL_STACK_SIZE, 0).store((here - low) as i32, Ordering::SeqCst);
        return 0;
    }
    let size = (stack_bytes as usize).max(256 * 1024) & !15;
    let layout = match std::alloc::Layout::from_size_align(size, 16) {
        Ok(l) => l,
        Err(_) => return 0,
    };
    // SAFETY: a fresh block of `size` bytes; it is this instance's stack for good (never freed)
    let p = unsafe { std::alloc::alloc(layout) };
    if p.is_null() {
        return 0;
    }
    unsafe { std::ptr::write_bytes(p, PATTERN, size) };
    ctl(CTL_STACK_BASE, k).store(p as i32, Ordering::SeqCst);
    ctl(CTL_STACK_SIZE, k).store(size as i32, Ordering::SeqCst);
    (p as usize + size) as u32
}

/// The role of this instance (ROLE_*). A ponder instance never resizes, clears or ages the shared table.
#[no_mangle]
pub extern "C" fn mt_set_role(role: i32) {
    ROLE.set(role);
}

#[inline]
pub fn is_owner() -> bool {
    ROLE.get() == ROLE_MAIN
}

/// Bytes of slot k's stack ever used (scan for the first byte that is not the pattern), also stored in CTL row 5.
#[no_mangle]
pub extern "C" fn mt_stack_scan(k: u32) -> u32 {
    let k = (k as usize).min(MAX_SLOTS - 1);
    let base = ctl(CTL_STACK_BASE, k).load(Ordering::SeqCst) as u32 as usize;
    let size = ctl(CTL_STACK_SIZE, k).load(Ordering::SeqCst) as u32 as usize;
    if size == 0 {
        return 0;
    }
    let mut i = 0;
    // SAFETY: reads inside the slot's stack block (a racing write by that slot only makes the mark a little stale)
    while i < size && unsafe { std::ptr::read_volatile((base + i) as *const u8) } == PATTERN {
        i += 1;
    }
    let used = (size - i) as u32;
    ctl(CTL_STACK_HIGH, k).store(used as i32, Ordering::SeqCst);
    used
}

/// 1 while the lowest 256 bytes of this instance's stack still hold the pattern (no overflow into the block below).
#[no_mangle]
pub extern "C" fn mt_stack_ok() -> i32 {
    let k = SLOT.get();
    let base = ctl(CTL_STACK_BASE, k).load(Ordering::SeqCst) as u32 as usize;
    let size = ctl(CTL_STACK_SIZE, k).load(Ordering::SeqCst) as u32 as usize;
    if size < 256 {
        return 1;
    }
    (0..256).all(|i| unsafe { std::ptr::read_volatile((base + i) as *const u8) } == PATTERN) as i32
}

/// The page asked this instance's search to stop (see the module comment).
#[inline]
pub fn stop_requested() -> bool {
    let k = SLOT.get();
    let run = ctl(CTL_RUN, k).load(Ordering::Relaxed);
    run > 0 && ctl(CTL_STOP, k).load(Ordering::Relaxed) >= run
}

// ---------------------------------------------------------------------------
// Lazy SMP helpers
// ---------------------------------------------------------------------------

struct Job {
    f: Box<dyn FnOnce() + Send>,
    ctx: *const SearchCtx,
}
// SAFETY: ctx points into the main instance's TLS block in the shared memory, valid until the job is joined
unsafe impl Send for Job {}

#[allow(clippy::declare_interior_mutable_const)]
const NO_JOB: Mutex<Option<Job>> = Mutex::new(None);
static JOBS: [Mutex<Option<Job>>; MAX_SLOTS] = [NO_JOB; MAX_SLOTS];

#[inline]
fn wait_while(a: &AtomicI32, v: i32) {
    // SAFETY: a valid, aligned i32 in the shared memory; never called on a browser's main thread (workers only)
    unsafe {
        core::arch::wasm32::memory_atomic_wait32(a.as_ptr(), v, -1);
    }
}

#[inline]
fn notify(a: &AtomicI32) {
    unsafe {
        core::arch::wasm32::memory_atomic_notify(a.as_ptr(), u32::MAX);
    }
}

/// The helper instance's whole life: park, run a job, report done, park again. Never returns.
#[no_mangle]
pub extern "C" fn helper_main(slot: u32) -> u32 {
    let k = (slot as usize).clamp(1, MAX_SLOTS - 1);
    SLOT.set(k);
    ROLE.set(ROLE_HELPER);
    let st = ctl(CTL_STATE, k);
    st.store(H_PARKED, Ordering::SeqCst);
    notify(st);
    loop {
        loop {
            let s = st.load(Ordering::SeqCst);
            if s == H_READY {
                break;
            }
            wait_while(st, s);
        }
        st.store(H_RUNNING, Ordering::SeqCst);
        let job = JOBS[k].lock().unwrap().take();
        if let Some(job) = job {
            CUR.set(job.ctx);
            (job.f)();
            CUR.set(std::ptr::null());
        }
        st.store(H_DONE, Ordering::SeqCst);
        notify(st);
        // the main instance sets the state back to parked in `join`
        loop {
            let s = st.load(Ordering::SeqCst);
            if s != H_DONE {
                break;
            }
            wait_while(st, s);
        }
    }
}

/// Parked helpers right now (debug info).
#[no_mangle]
pub extern "C" fn mt_helpers_parked() -> u32 {
    (1..MAX_SLOTS).filter(|&k| ctl(CTL_STATE, k).load(Ordering::SeqCst) == H_PARKED).count() as u32
}

/// Replaces `std::thread::Builder` in `search_position_inner` (threaded build only).
pub struct HelperBuilder {
    ctx: *const SearchCtx,
}

impl HelperBuilder {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        HelperBuilder { ctx: ctx() as *const SearchCtx }
    }

    /// Hands `f` to a parked helper. With none parked, `f` is dropped and the handle joins at once.
    pub fn spawn<F: FnOnce() + Send + 'static>(self, f: F) -> std::io::Result<HelperHandle> {
        for k in 1..MAX_SLOTS {
            let st = ctl(CTL_STATE, k);
            if st.compare_exchange(H_PARKED, H_CLAIMED, Ordering::SeqCst, Ordering::SeqCst).is_ok() {
                *JOBS[k].lock().unwrap() = Some(Job { f: Box::new(f), ctx: self.ctx });
                st.store(H_READY, Ordering::SeqCst);
                notify(st);
                HELPERS_USED.set(HELPERS_USED.get() + 1);
                return Ok(HelperHandle(Some(k)));
            }
        }
        Ok(HelperHandle(None))
    }
}

pub struct HelperHandle(Option<usize>);

impl HelperHandle {
    /// Waits until the helper has finished its job (it returns when the search's stop flag is set), then parks it.
    pub fn join(self) -> Result<(), ()> {
        if let Some(k) = self.0 {
            let st = ctl(CTL_STATE, k);
            loop {
                let s = st.load(Ordering::SeqCst);
                if s == H_DONE {
                    break;
                }
                wait_while(st, s);
            }
            st.store(H_PARKED, Ordering::SeqCst);
            notify(st);
        }
        Ok(())
    }
}

#[thread_local]
static HELPERS_USED: Cell<u32> = Cell::new(0);

/// Helpers the searches of this instance handed work to since the last call (debug / tests); resets the count.
#[no_mangle]
pub extern "C" fn mt_helpers_used() -> u32 {
    HELPERS_USED.replace(0)
}

/// Lazy SMP threads of this instance's searches (1-7; helpers = threads - 1, as far as parked helpers exist). Only the
/// main instance may use helpers.
#[no_mangle]
pub extern "C" fn set_threads(n: u32) -> u32 {
    let n = if is_owner() { (n as usize).clamp(1, 7) } else { 1 };
    search::NUM_THREADS.store(n, Ordering::Relaxed);
    n as u32
}

// ---------------------------------------------------------------------------
// The shared transposition table: one owner, and a private table for warm-ups, tests and (optionally) ranking scans
// ---------------------------------------------------------------------------

#[thread_local]
static PRIVATE_TT: RefCell<Option<Arc<TranspositionTable>>> = RefCell::new(None);
#[thread_local]
static PRIVATE_ON: Cell<bool> = Cell::new(false);

/// mb > 0: this instance's searches use a private table of mb MB (made once, kept while the size stays); 0: the shared
/// table again (the private one is kept for the next use); -1: free the private table. Returns the size in use (0 =
/// shared).
#[no_mangle]
pub extern "C" fn mt_private_tt(mb: i32) -> i32 {
    if mb < 0 {
        PRIVATE_ON.set(false);
        *PRIVATE_TT.borrow_mut() = None;
        return 0;
    }
    if mb == 0 {
        PRIVATE_ON.set(false);
        return 0;
    }
    let mb = (mb as usize).clamp(1, 256);
    let mut p = PRIVATE_TT.borrow_mut();
    if p.as_ref().map_or(true, |t| t.mb() != mb) {
        *p = Some(Arc::new(TranspositionTable::new(mb)));
    }
    PRIVATE_ON.set(true);
    mb as i32
}

/// `get_global_tt`: the private table when one is switched on.
#[inline]
pub fn tt_override(_mb: usize) -> Option<Arc<TranspositionTable>> {
    if PRIVATE_ON.get() {
        PRIVATE_TT.borrow().as_ref().map(Arc::clone)
    } else {
        None
    }
}

/// `clear_global_tt`: true when handled here (the private table was cleared, or a non-owner must not clear the shared
/// table: its `clear` only resets its own per-game state).
#[inline]
pub fn clear_tt_override() -> bool {
    if PRIVATE_ON.get() {
        if let Some(t) = PRIVATE_TT.borrow().as_ref() {
            t.clear();
        }
        return true;
    }
    !is_owner()
}

/// The table age goes up at the start of the owner's searches only (or on a private table): ponder searches store with
/// the current age and never bump it, so dozens of ponder slices per move cannot age the main tree out.
#[inline]
pub fn new_search(tt: &TranspositionTable) {
    if is_owner() || PRIVATE_ON.get() {
        tt.new_search();
    }
}

/// `with_game`'s first call: only the owner sets the table size (to the engine's 32 MB default, as before).
#[inline]
pub fn game_init() {
    if is_owner() {
        search::TT_SIZE_MB.store(32, Ordering::Relaxed);
    }
}

/// Bytes of the shared memory in use by the allocator's view: the current memory size (pages * 64 KiB).
#[no_mangle]
pub extern "C" fn mt_memory_bytes() -> u32 {
    (core::arch::wasm32::memory_size(0) * 65536) as u32
}

// ---------------------------------------------------------------------------
// Benchmarks: every `info depth` line of this instance's searches (time to depth), not only the last one
// ---------------------------------------------------------------------------

#[thread_local]
static INFO_LOG: RefCell<String> = RefCell::new(String::new());

pub fn log_info(s: &str) {
    let mut l = INFO_LOG.borrow_mut();
    if l.len() < 60_000 {
        l.push_str(s);
        l.push('\n');
    }
}

/// The `info depth` lines since the last call, one per line (written to the I/O buffer; returns the length).
#[no_mangle]
pub extern "C" fn mt_info_log() -> u32 {
    let s = std::mem::take(&mut *INFO_LOG.borrow_mut());
    let b = s.as_bytes();
    let n = b.len().min(crate::io_size() as usize);
    // SAFETY: the I/O buffer of this instance, as lib.rs's write_output
    unsafe { core::slice::from_raw_parts_mut(crate::io_ptr(), n).copy_from_slice(&b[..n]) };
    n as u32
}
