//! ChessVision 2.0.7 (Layout v2 since 2.0.9): the threaded build (`wasm32-unknown-unknown` + atomics, one shared
//! `WebAssembly.Memory`). Compiled only with `target_feature = "atomics"`; every crate change for it is behind that cfg.
//!
//! Every JavaScript worker that runs AggroChess code is one wasm instance of the same module on the same memory, on a
//! slot `k` of its own (0 = the main search, then Lazy SMP helpers and ponder instances; JavaScript picks the numbers):
//!
//! * **stack**: slot 0 runs on the linker's stack (2 MiB since 2.0.9, `build.rs`); slot k > 0 first runs on a small
//!   bootstrap stack (`BOOT_STACKS[k]`) and moves to a heap stack of its own that `mt_slot_init` allocates;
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
//! helper reported done. The hand-off is lock-free (2.0.9): one 64-byte `JobSlot` per slot, owned by whoever the
//! slot's state word says (main from claimed to ready, the helper from ready to done). 2.0.9 also hands helpers the
//! rescue look, Tal's look and the swindle reply checks (search.rs); a helper running a job reads the stop word of the
//! slot that gave it the job (`OWNER`), so a stop reaches those sub-searches without waiting for the main search.
//! 2.0.11 (AggroChess 4.7.0): the side-by-side looks go through `search::mt_par::run_par` (no job is ever lost: the
//! calling slot takes whatever no helper took) and each keeps its own Tal mode (`set_own_tal`).
//!
//! Clock (2.0.11): every instance's `js_now` is on the main instance's clock (`engine/aggro-mt-worker.js`: slot 0
//! writes its `performance.timeOrigin` into rows 10-11 of its control line, `CTL_EPOCH`; the others add the
//! difference of the origins), so an `Instant` the main search took means the same moment on a helper.
//!
//! Control words (`CTL`, static, in the initial memory, so a JavaScript view made at start stays valid when the memory
//! grows). Layout v2 (2.0.9): slot-major, `CTL_STRIDE` = 16 i32 words = one 64-byte cache line per slot, word
//! `k * CTL_STRIDE + row` (v1 was row-major, `row * MAX_SLOTS + k`, and put several slots' words on one line). Rows:
//! stop, run, helper state, stack base / size / high-water mark, and for slot 0's zero-restart ponder: ponder flag,
//! ponderhit soft and hard limits. Stop: JavaScript writes the request id into `run[k]` before a search and the id to
//! stop into `stop[k]`; the search ends when `stop[k] >= run[k] > 0` (one relaxed atomic load per clock check).

use crate::search::{self, TranspositionTable};
use std::cell::{Cell, RefCell, UnsafeCell};
use std::ops::Deref;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;

/// Slots: 1 main + up to 6 helpers + up to 7 ponder instances = 14 used.
pub const MAX_SLOTS: usize = 16;
/// Bootstrap stack of a slot k > 0 (only `mt_slot_init` runs on it).
pub const BOOT_STACK: usize = 64 * 1024;
/// TLS block per slot (the crate needs ~70 KiB: the 64 KiB I/O buffer and the game). Checked against `__tls_size`.
pub const TLS_MAX: usize = 128 * 1024;
/// Fill pattern of the slot stacks (for the high-water mark).
const PATTERN: u8 = 0xA5;

#[repr(C, align(64))]
struct Area<const N: usize>([u8; N]);
static mut BOOT_STACKS: Area<{ MAX_SLOTS * BOOT_STACK }> = Area([0; MAX_SLOTS * BOOT_STACK]);
static mut TLS_AREA: Area<{ MAX_SLOTS * TLS_MAX }> = Area([0; MAX_SLOTS * TLS_MAX]);

/// Layout v2 control words per slot (slot-major, 16 i32 words = 64 bytes per slot, cache-line isolated):
///   0 stop, 1 run, 2 helper state, 3 stack base, 4 stack size, 5 stack high-water mark,
///   6 ponder flag (1 = pondering on slot 0, cleared to 0 on ponderhit),
///   7 ponderhit soft limit (ms), 8 ponderhit hard limit (ms), 10-11 (slot 0, 2.0.11) the main clock's origin (f64).
pub const CTL_STOP: usize = 0;
pub const CTL_RUN: usize = 1;
pub const CTL_STATE: usize = 2;
pub const CTL_STACK_BASE: usize = 3;
pub const CTL_STACK_SIZE: usize = 4;
pub const CTL_STACK_HIGH: usize = 5;
pub const CTL_PONDER: usize = 6;
pub const CTL_SOFT_MS: usize = 7;
pub const CTL_HARD_MS: usize = 8;
/// 2.0.11, slot 0 only: rows 10-11 (bytes 40-47 of its line, 8-aligned) hold the main instance's `performance.timeOrigin`
/// as an f64, written by its worker at start; Rust never reads or writes them.
pub const CTL_EPOCH: usize = 10;
pub const CTL_STRIDE: usize = 16;

#[repr(C, align(64))]
struct SlotCtl([AtomicI32; CTL_STRIDE]);

static CTL: [SlotCtl; MAX_SLOTS] = [const { SlotCtl([const { AtomicI32::new(0) }; CTL_STRIDE]) }; MAX_SLOTS];

#[inline(always)]
pub fn ctl(row: usize, k: usize) -> &'static AtomicI32 {
    &CTL[k].0[row]
}

// helper states (CTL_STATE; 0 = no helper on that slot)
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
/// While a helper runs a job: the slot that handed it the job (its stop word is the one that counts). `usize::MAX` =
/// none (the instance's own slot).
#[thread_local]
static OWNER: Cell<usize> = Cell::new(usize::MAX);

/// The slot whose stop and run words this instance obeys right now: its own, or, inside a helper job, the giver's.
#[inline(always)]
fn stop_slot() -> usize {
    let o = OWNER.get();
    if o == usize::MAX {
        SLOT.get()
    } else {
        o
    }
}

// ---------------------------------------------------------------------------
// Per-search context
// ---------------------------------------------------------------------------

/// The per-search values the search reads from globals. Initial values = the statics' initial values in the
/// single-threaded build (eval.rs, search.rs). 64-byte aligned to avoid false sharing with hot TLS state.
#[repr(C, align(64))]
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

/// Addresses JavaScript needs (u32 each): [layout version (=2), MAX_SLOTS, CTL address, CTL_STRIDE, BOOT_STACKS,
/// BOOT_STACK, TLS_AREA, TLS_MAX]. Called on slot 0 only (it runs on the linker stack).
static mut LAYOUT: [u32; 8] = [0; 8];

#[no_mangle]
pub extern "C" fn mt_layout() -> *const u32 {
    // SAFETY: written once by the main instance before any other instance exists
    unsafe {
        LAYOUT = [
            2,
            MAX_SLOTS as u32,
            CTL.as_ptr() as u32,
            CTL_STRIDE as u32,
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
        let here = std::hint::black_box(&k) as *const usize as usize;
        let low = 1024usize;
        let high = here.saturating_sub(4096);
        if high > low {
            // SAFETY: memory below the current frame of the linker stack is unused (nothing else runs on this stack)
            unsafe { std::ptr::write_bytes(low as *mut u8, PATTERN, high - low) };
        }
        ctl(CTL_STACK_BASE, 0).store(low as i32, Ordering::Release);
        ctl(CTL_STACK_SIZE, 0).store((here - low) as i32, Ordering::Release);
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
    ctl(CTL_STACK_BASE, k).store(p as i32, Ordering::Release);
    ctl(CTL_STACK_SIZE, k).store(size as i32, Ordering::Release);
    (p as usize + size) as u32
}

/// The role of this instance (ROLE_*). A ponder instance never resizes, clears or ages the shared table.
#[no_mangle]
pub extern "C" fn mt_set_role(role: i32) {
    ROLE.set(role);
}

#[inline(always)]
pub fn is_owner() -> bool {
    ROLE.get() == ROLE_MAIN
}

#[inline(always)]
pub fn is_helper() -> bool {
    ROLE.get() == ROLE_HELPER
}

#[inline(always)]
pub fn is_ponder_role() -> bool {
    ROLE.get() == ROLE_PONDER
}

/// Bytes of slot k's stack ever used (scan for the first byte that is not the pattern), also stored in CTL_STACK_HIGH.
#[no_mangle]
pub extern "C" fn mt_stack_scan(k: u32) -> u32 {
    let k = (k as usize).min(MAX_SLOTS - 1);
    let base = ctl(CTL_STACK_BASE, k).load(Ordering::Acquire) as u32 as usize;
    let size = ctl(CTL_STACK_SIZE, k).load(Ordering::Acquire) as u32 as usize;
    if size == 0 {
        return 0;
    }
    let mut i = 0;
    // SAFETY: reads inside the slot's stack block (a racing write by that slot only makes the mark a little stale)
    while i < size && unsafe { std::ptr::read_volatile((base + i) as *const u8) } == PATTERN {
        i += 1;
    }
    let used = (size - i) as u32;
    ctl(CTL_STACK_HIGH, k).store(used as i32, Ordering::Release);
    used
}

/// 1 while the lowest 256 bytes of this instance's stack still hold the pattern (no overflow into the block below).
#[no_mangle]
pub extern "C" fn mt_stack_ok() -> i32 {
    let k = SLOT.get();
    let base = ctl(CTL_STACK_BASE, k).load(Ordering::Acquire) as u32 as usize;
    let size = ctl(CTL_STACK_SIZE, k).load(Ordering::Acquire) as u32 as usize;
    if size < 256 {
        return 1;
    }
    (0..256).all(|i| unsafe { std::ptr::read_volatile((base + i) as *const u8) } == PATTERN) as i32
}

/// Cacheable stop word reference and current run id (hot-path check = 1 relaxed load): this slot's, or inside a
/// helper job the giver's, so a rescue / Tal's look / swindle sub-search on a helper stops when the page stops the search.
#[inline(always)]
pub fn stop_word_and_run() -> (&'static AtomicI32, i32) {
    let k = stop_slot();
    (ctl(CTL_STOP, k), ctl(CTL_RUN, k).load(Ordering::Relaxed))
}

/// The page asked this instance's search (inside a helper job: the giver's search) to stop.
#[inline(always)]
pub fn stop_requested() -> bool {
    let k = stop_slot();
    let run = ctl(CTL_RUN, k).load(Ordering::Relaxed);
    run > 0 && ctl(CTL_STOP, k).load(Ordering::Relaxed) >= run
}

/// Zero-restart ponder promotion on slot 0: true while JS holds `CTL_PONDER[slot] == 1`.
#[inline(always)]
pub fn is_slot_pondering() -> bool {
    ctl(CTL_PONDER, SLOT.get()).load(Ordering::Acquire) != 0
}

/// Wait briefly (up to 5 ms) on `CTL_PONDER[slot]` if a ponder search reached max depth / mate before ponderhit or stop.
#[inline]
pub fn wait_ponder_tick() {
    let a = ctl(CTL_PONDER, SLOT.get());
    unsafe {
        core::arch::wasm32::memory_atomic_wait32(a.as_ptr(), 1, 5_000_000);
    }
}

/// Read the soft/hard time budget (ms) JS wrote before clearing `CTL_PONDER[slot] = 0` on a ponder hit.
#[inline(always)]
pub fn read_ponderhit_limits() -> (i32, i32) {
    let k = SLOT.get();
    (
        ctl(CTL_SOFT_MS, k).load(Ordering::Acquire),
        ctl(CTL_HARD_MS, k).load(Ordering::Acquire),
    )
}

// ---------------------------------------------------------------------------
// Lazy SMP helpers (lock-free 64-byte aligned job slots, Acquire/Release, notify(1))
// ---------------------------------------------------------------------------

struct Job {
    f: Box<dyn FnOnce() + Send>,
    ctx: *const SearchCtx,
    /// the slot that gave the job (see `OWNER`)
    owner: usize,
}
// SAFETY: ctx points into the main instance's TLS block in the shared memory, valid until the job is joined
unsafe impl Send for Job {}

#[repr(C, align(64))]
struct JobSlot(UnsafeCell<Option<Job>>);
// SAFETY: exclusive ownership of slot k is enforced by CTL_STATE transitions:
//   main owns JOBS[k] during H_CLAIMED -> H_READY (Release)
//   helper owns JOBS[k] during H_READY (Acquire) -> H_DONE (Release)
unsafe impl Sync for JobSlot {}

static JOBS: [JobSlot; MAX_SLOTS] = [const { JobSlot(UnsafeCell::new(None)) }; MAX_SLOTS];

#[inline(always)]
fn wait_while(a: &AtomicI32, v: i32) {
    // SAFETY: a valid, aligned i32 in the shared memory; never called on a browser's main thread (workers only)
    unsafe {
        core::arch::wasm32::memory_atomic_wait32(a.as_ptr(), v, -1);
    }
}

#[inline(always)]
fn notify(a: &AtomicI32) {
    // At most 1 waiter per slot (helper waiting on H_READY/H_PARKED, or main waiting on H_DONE)
    unsafe {
        core::arch::wasm32::memory_atomic_notify(a.as_ptr(), 1);
    }
}

/// The helper instance's whole life: park, run a job, report done, park again. Never returns.
#[no_mangle]
pub extern "C" fn helper_main(slot: u32) -> u32 {
    let k = (slot as usize).clamp(1, MAX_SLOTS - 1);
    SLOT.set(k);
    ROLE.set(ROLE_HELPER);
    let st = ctl(CTL_STATE, k);
    st.store(H_PARKED, Ordering::Release);
    notify(st);
    loop {
        loop {
            let s = st.load(Ordering::Acquire);
            if s == H_READY {
                break;
            }
            wait_while(st, s);
        }
        st.store(H_RUNNING, Ordering::Relaxed);
        // SAFETY: H_READY (Acquire) synchronizes with main's store into JOBS[k] before Release
        let job = unsafe { (*JOBS[k].0.get()).take() };
        if let Some(job) = job {
            CUR.set(job.ctx);
            OWNER.set(job.owner);
            (job.f)();
            OWNER.set(usize::MAX);
            CUR.set(std::ptr::null());
        }
        st.store(H_DONE, Ordering::Release);
        notify(st);
        // the main instance sets the state back to parked in `join`
        loop {
            let s = st.load(Ordering::Acquire);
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
    (1..MAX_SLOTS)
        .filter(|&k| ctl(CTL_STATE, k).load(Ordering::Acquire) == H_PARKED)
        .count() as u32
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
            if st
                .compare_exchange(H_PARKED, H_CLAIMED, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
            {
                // SAFETY: exclusive ownership granted by H_PARKED -> H_CLAIMED transition
                unsafe {
                    *JOBS[k].0.get() = Some(Job {
                        f: Box::new(f),
                        ctx: self.ctx,
                        owner: stop_slot(),
                    });
                }
                st.store(H_READY, Ordering::Release);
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
    /// 2.0.11: a parked helper took the job (false: none was parked, the job was dropped and `join` returns at once).
    pub fn taken(&self) -> bool {
        self.0.is_some()
    }

    /// Waits until the helper has finished its job (it returns when the search's stop flag is set), then parks it.
    pub fn join(self) -> Result<(), ()> {
        if let Some(k) = self.0 {
            let st = ctl(CTL_STATE, k);
            loop {
                let s = st.load(Ordering::Acquire);
                if s == H_DONE {
                    break;
                }
                wait_while(st, s);
            }
            st.store(H_PARKED, Ordering::Release);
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

/// 2.0.11: helpers parked right now, i.e. how many a search of this instance could hand work to (only the owner's
/// search hands out work, and every helper it used is parked again by its `join`, so the count holds until it spawns).
pub fn helpers_free() -> usize {
    mt_helpers_parked() as usize
}

// ---------------------------------------------------------------------------
// 2.0.11 (AggroChess 4.7.0's `Searcher::own_tal` / `tal_mode()`): a search's own Tal mode
// ---------------------------------------------------------------------------

/// While a single-move look that runs side by side with others (rescue look, Tal's look's quick filter, the quiet-try
/// scan) searches on this instance: its own Tal mode (0 off, 1 on); 2 = none, the search context's `TAL_MODE` counts.
/// Upstream keeps it in the `Searcher` (`own_tal: Option<bool>`); one instance runs one search at a time, so a
/// thread-local is the same thing and leaves the single-threaded builds' `Searcher` untouched. Without it the looks a
/// search hands to helpers all write the context of the search they work for (`CUR`), switching it for each other.
#[thread_local]
static OWN_TAL: Cell<u8> = Cell::new(2);

/// `search.rs`'s `tal_mode()` in the threaded build: the look's own Tal mode while one is set, else the context's.
#[inline(always)]
pub fn tal_mode() -> bool {
    match OWN_TAL.get() {
        2 => ctx().tal_mode.load(Ordering::Relaxed),
        v => v == 1,
    }
}

/// Sets this instance's own Tal mode (`None`: back to the context's); returns the previous setting.
#[inline]
pub fn set_own_tal(v: Option<bool>) -> Option<bool> {
    let old = OWN_TAL.replace(match v {
        None => 2,
        Some(t) => t as u8,
    });
    match old {
        2 => None,
        t => Some(t == 1),
    }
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
// Info logging & zero-allocation firstDepth tracking
// ---------------------------------------------------------------------------

#[thread_local]
static INFO_LOG: RefCell<String> = RefCell::new(String::new());
#[thread_local]
static FIRST_DEPTH: Cell<i32> = Cell::new(0);
#[thread_local]
static KEEP_LOG: Cell<bool> = Cell::new(true);

#[inline]
pub fn reset_first_depth() {
    FIRST_DEPTH.set(0);
}

#[no_mangle]
pub extern "C" fn mt_set_keep_log(on: i32) {
    KEEP_LOG.set(on != 0);
    FIRST_DEPTH.set(0);
    if on == 0 {
        INFO_LOG.borrow_mut().clear();
    }
}

/// First completed iteration depth of the latest search (0 if none), replacing INFO_LOG parsing on normal moves.
#[no_mangle]
pub extern "C" fn mt_first_depth() -> i32 {
    FIRST_DEPTH.get()
}

pub fn log_info(s: &str) {
    if FIRST_DEPTH.get() == 0 {
        if let Some(rest) = s.strip_prefix("info depth ") {
            let mut d: i32 = 0;
            for &b in rest.as_bytes() {
                if b.is_ascii_digit() {
                    d = d.saturating_mul(10).saturating_add((b - b'0') as i32);
                } else {
                    break;
                }
            }
            if d > 0 {
                FIRST_DEPTH.set(d);
            }
        }
    }
    if KEEP_LOG.get() {
        let mut l = INFO_LOG.borrow_mut();
        if l.len() < 60_000 {
            l.push_str(s);
            l.push('\n');
        }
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
