// Spike harness (not shipped): N wasm instances on one shared memory in Node worker_threads.
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const WASM = process.argv[2] || __dirname + '/target/wasm32-unknown-unknown/release/spike.wasm';
const imports = (memory) => ({ env: { memory } });

if (isMainThread) {
  (async () => {
    const module = new WebAssembly.Module(fs.readFileSync(WASM));
    const memory = new WebAssembly.Memory({ initial: 17, maximum: 1024, shared: true });
    // instance 0 lives on this thread: it bootstraps (data + its own TLS by the start function) and allocates the slots
    const i0 = new WebAssembly.Instance(module, imports(memory)).exports;
    const out = { tlsBase0: i0.__tls_base.value, sp0: i0.__stack_pointer.value, tlsSize: i0.__tls_size.value, tlsAlign: i0.__tls_align.value };
    const STACK = 256 * 1024, slots = [];
    for (let k = 1; k <= 4; k++) {
      const stack = i0.alloc_block(STACK, 16);
      const tls = i0.alloc_block(Math.max(out.tlsSize, 16), Math.max(out.tlsAlign, 16));
      slots.push({ k, stackTop: stack + STACK, tls });
    }
    out.slots = slots;
    out.bump0 = i0.bump(1); out.tlv0 = i0.tlv_bump(1); out.tlvAddr0 = i0.tlv_addr(); out.stack0 = i0.stack_addr();
    const ask = (w, msg) => new Promise((res, rej) => { w.once('message', res); w.once('error', rej); w.postMessage(msg); });
    const ws = slots.map((s) => new Worker(__filename, { workerData: { module, memory, slot: s } }));
    // 1) own stack + TLS: each instance bumps its thread_local counter by its slot number
    out.perInstance = [];
    for (let i = 0; i < ws.length; i++) out.perInstance.push(await ask(ws[i], { cmd: 'ident', n: slots[i].k * 10 }));
    // 2) parked helpers wake on memory.atomic.notify: workers 1 and 2 park, main wakes them
    const parked = [ask(ws[0], { cmd: 'park', seen: 0 }), ask(ws[1], { cmd: 'park', seen: 0 })];
    await new Promise((r) => setTimeout(r, 200));
    out.wokenBefore = i0.woken();
    const t0 = process.hrtime.bigint();
    i0.wake_all();
    out.parkResults = await Promise.all(parked);
    out.wakeMs = Number(process.hrtime.bigint() - t0) / 1e6;
    out.wokenAfter = i0.woken();
    // 3) allocation + Mutex stress: 4 instances x 1e5 rounds at the same time
    const t1 = Date.now();
    out.stress = await Promise.all(ws.map((w, i) => ask(w, { cmd: 'stress', iters: 100000, seed: i + 1 })));
    out.stressMs = Date.now() - t1;
    out.sharedLen = i0.shared_len();
    out.expectedSharedLen = 4 * Math.ceil(100000 / 64);
    out.memoryMb = memory.buffer.byteLength / 1048576;
    for (const w of ws) await w.terminate();
    console.log(JSON.stringify(out, null, 1));
  })().catch((e) => { console.error(e); process.exit(1); });
} else {
  const { module, memory, slot } = workerData;
  const ex = new WebAssembly.Instance(module, imports(memory)).exports;
  const before = { sp: ex.__stack_pointer.value, tlsBase: ex.__tls_base.value };
  // the order: (1) __stack_pointer = top of the slot's stack (no call before this), (2) __wasm_init_tls(zeroed block), (3) exports
  ex.__stack_pointer.value = slot.stackTop;
  ex.__wasm_init_tls(slot.tls);
  parentPort.on('message', (m) => {
    if (m.cmd === 'ident') parentPort.postMessage({ slot: slot.k, before, bump: ex.bump(m.n), bump2: ex.bump(m.n), tlv: ex.tlv_bump(m.n), tlvAddr: ex.tlv_addr(), stackAddr: ex.stack_addr(), stackTop: slot.stackTop, tls: slot.tls });
    else if (m.cmd === 'park') parentPort.postMessage({ slot: slot.k, gen: ex.park(m.seen) });
    else if (m.cmd === 'stress') { const t = Date.now(); parentPort.postMessage({ slot: slot.k, bad: ex.stress(m.iters, m.seed), ms: Date.now() - t }); }
  });
}
