#![cfg_attr(feature_tl, feature(thread_local, stdarch_wasm_atomic_wait))]
//! Toolchain spike for ChessVision 2.0.7 (not shipped): several wasm instances on one shared memory.
use std::cell::Cell;
use std::sync::atomic::{AtomicI32, AtomicU32, Ordering};
use std::sync::Mutex;

thread_local! { static COUNTER: Cell<u32> = const { Cell::new(0) }; }
#[cfg_attr(feature_tl, thread_local)]
static TLV: AtomicU32 = AtomicU32::new(7);

static SHARED: Mutex<Vec<u64>> = Mutex::new(Vec::new());
static GEN: AtomicI32 = AtomicI32::new(0);
static WOKEN: AtomicI32 = AtomicI32::new(0);

#[no_mangle] pub extern "C" fn bump(n: u32) -> u32 { COUNTER.with(|c| { c.set(c.get() + n); c.get() }) }
#[no_mangle] pub extern "C" fn tlv_bump(n: u32) -> u32 { TLV.fetch_add(n, Ordering::Relaxed) + n }
#[no_mangle] pub extern "C" fn tlv_addr() -> usize { core::ptr::addr_of!(TLV) as usize }
#[no_mangle] pub extern "C" fn stack_addr() -> usize { let x = [0u8; 64]; core::hint::black_box(&x) as *const _ as usize }
#[no_mangle] pub extern "C" fn alloc_block(size: usize, align: usize) -> usize {
    unsafe { std::alloc::alloc_zeroed(std::alloc::Layout::from_size_align(size, align).unwrap()) as usize }
}
#[cfg(feature_tl)]
/// A parked helper: waits until GEN differs from `seen`, then counts the wake-up.
#[no_mangle] pub extern "C" fn park(seen: i32) -> i32 {
    loop {
        let g = GEN.load(Ordering::SeqCst);
        if g != seen { WOKEN.fetch_add(1, Ordering::SeqCst); return g; }
        unsafe { core::arch::wasm32::memory_atomic_wait32(GEN.as_ptr(), seen, -1); }
    }
}
#[cfg(feature_tl)]
#[no_mangle] pub extern "C" fn wake_all() -> u32 { GEN.fetch_add(1, Ordering::SeqCst); unsafe { core::arch::wasm32::memory_atomic_notify(GEN.as_ptr() as *mut i32, u32::MAX) } }
#[no_mangle] pub extern "C" fn woken() -> i32 { WOKEN.load(Ordering::SeqCst) }
/// Allocation stress: `iters` rounds of Vec alloc/fill/check/free, every 64th result pushed under the Mutex.
#[no_mangle] pub extern "C" fn stress(iters: u32, seed: u32) -> u32 {
    let mut bad = 0u32;
    let mut x = seed as u64 | 1;
    for i in 0..iters {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        let n = 1 + (x % 512) as usize;
        let v: Vec<u64> = (0..n as u64).map(|k| k ^ x).collect();
        let b = vec![seed as u8; (x % 4096) as usize];
        if v.iter().enumerate().any(|(k, &e)| e != k as u64 ^ x) || b.iter().any(|&e| e != seed as u8) { bad += 1; }
        if i % 64 == 0 { SHARED.lock().unwrap().push(x); }
    }
    bad
}
#[no_mangle] pub extern "C" fn shared_len() -> u32 { SHARED.lock().unwrap().len() as u32 }

// stable variant of park / wake (std Condvar = futex on wasm atomics)
#[cfg(not(feature_tl))] static CV: std::sync::Condvar = std::sync::Condvar::new();
#[cfg(not(feature_tl))] static CVM: Mutex<i32> = Mutex::new(0);
#[cfg(not(feature_tl))] #[no_mangle] pub extern "C" fn park(seen: i32) -> i32 {
    let mut g = CVM.lock().unwrap();
    while *g == seen { g = CV.wait(g).unwrap(); }
    WOKEN.fetch_add(1, Ordering::SeqCst); *g
}
#[cfg(not(feature_tl))] #[no_mangle] pub extern "C" fn wake_all() -> u32 { *CVM.lock().unwrap() += 1; GEN.fetch_add(1, Ordering::SeqCst); CV.notify_all(); 0 }
