// Runs the moono engine (WebAssembly) on the browser's audio thread.
function instantiate(bytes) {
  const mod = new WebAssembly.Module(bytes);
  // Any import the C library asked for (there should be none) gets a stub, so it still loads.
  const imports = {};
  for (const imp of WebAssembly.Module.imports(mod)) {
    imports[imp.module] ??= {};
    if (imp.kind === 'function') imports[imp.module][imp.name] = () => 0;
  }
  const inst = new WebAssembly.Instance(mod, imports).exports;
  if (inst._initialize) inst._initialize();
  return inst;
}

class MoonoProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.w = instantiate(options.processorOptions.bytes);
    this.w.init(sampleRate);
    for (const [id, v] of options.processorOptions.values) this.w.set(id, v);
    this.port.onmessage = (e) => {
      const m = e.data;
      switch (m.t) {
        case 'set': this.w.set(m.id, m.v); break;
        case 'on': this.w.note_on(m.n, m.v); break;
        case 'off': this.w.note_off(m.n); break;
        case 'bend': this.w.bend(m.v); break;
        case 'press': this.w.press(m.v); break;
        case 'wheel': this.w.wheel(m.v); break;
        case 'panic': this.w.all_off(); break;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const n = out[0].length;
    const ptr = this.w.render(n);
    const buf = new Float32Array(this.w.memory.buffer, ptr, n);
    for (const ch of out) ch.set(buf);
    return true;
  }
}

registerProcessor('moono', MoonoProcessor);
