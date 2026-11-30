// Main-thread helpers for the Compose app (loaded before the app bundle).
// - Captures the Skia (skiko) wasm memory so rendered pixels can be copied out with one memcpy.
// - Talks to the encoder worker, keeps finished images as Blobs (they never enter Kotlin memory),
//   and implements save / share / copy / zip.
(function () {
  "use strict";
  var XPS = (window.XPS = window.XPS || {});

  // --- skiko memory -----------------------------------------------------------------------
  function remember(result) {
    try {
      var inst = result && (result.instance || result);
      var ex = inst && inst.exports;
      if (ex && ex.org_jetbrains_skia_Surface__1nMakeRaster && ex.memory) XPS.skiaMemory = ex.memory;
    } catch (e) {}
    return result;
  }
  ["instantiate", "instantiateStreaming"].forEach(function (name) {
    var orig = WebAssembly[name];
    if (!orig) return;
    WebAssembly[name] = function () { return orig.apply(this, arguments).then(remember); };
  });

  // --- GPU backdrop renderer (export) -----------------------------------------------------
  // The wallpaper programs are SkSL; WebGL2 runs them after a mechanical translation to GLSL ES 3.
  var gl = null, glCanvas = null, programs = {}, glBroken = false;
  function toGlsl(src) {
    var body = src.replace(/\bhalf([234])\b/g, "vec$1").replace(/\bfloat([234])\b/g, "vec$1").replace(/\bhalf\b/g, "float")
      .replace(/vec4\s+main\s*\(\s*vec2\s+(\w+)\s*\)/, "vec4 sk_main(vec2 $1)");
    return "#version 300 es\nprecision highp float;\nprecision highp int;\n" + body +
      "\nuniform vec2 uOff;\nout vec4 outColor;\nvoid main() { outColor = sk_main(uOff + gl_FragCoord.xy); }\n";
  }
  function glInit() {
    if (gl || glBroken) return gl;
    try {
      glCanvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
      gl = glCanvas.getContext("webgl2", { antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
      if (!gl) glBroken = true;
    } catch (e) { glBroken = true; gl = null; }
    return gl;
  }
  function glProgram(key, src) {
    if (programs[key]) return programs[key];
    var vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, "#version 300 es\nin vec2 a;\nvoid main(){ gl_Position = vec4(a, 0.0, 1.0); }");
    gl.compileShader(vs);
    var fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, toGlsl(src));
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) { console.error("XPS glsl", key, gl.getShaderInfoLog(fs)); return (programs[key] = null); }
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error("XPS gl link", gl.getProgramInfoLog(p)); return (programs[key] = null); }
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(p, "a");
    var vao = gl.createVertexArray();
    gl.bindVertexArray(vao); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return (programs[key] = { p: p, vao: vao, loc: {} });
  }
  /** Renders region (x, y, w, h) of the program into Skia memory at ptr (RGBA, rowBytes). */
  XPS.glRender = function (key, src, uniformsJson, x, y, w, h, ptr, rowBytes) {
    try {
      if (!glInit() || !XPS.skiaMemory) return false;
      var prog = glProgram(key, src);
      if (!prog) return false;
      var max = Math.min(gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0], gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 4096);
      var uniforms = JSON.parse(uniformsJson);
      gl.useProgram(prog.p); gl.bindVertexArray(prog.vao);
      for (var i = 0; i < uniforms.length; i++) {
        var name = uniforms[i][0], v = uniforms[i][1];
        var l = prog.loc[name] || (prog.loc[name] = gl.getUniformLocation(prog.p, name));
        if (!l) continue;
        if (v.length === 1) gl.uniform1f(l, v[0]); else if (v.length === 2) gl.uniform2f(l, v[0], v[1]); else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
      }
      var offLoc = prog.loc.uOff || (prog.loc.uOff = gl.getUniformLocation(prog.p, "uOff"));
      for (var ty = 0; ty < h; ty += max) {
        for (var tx = 0; tx < w; tx += max) {
          var tw = Math.min(max, w - tx), th = Math.min(max, h - ty);
          if (glCanvas.width !== tw || glCanvas.height !== th) { glCanvas.width = tw; glCanvas.height = th; }
          gl.viewport(0, 0, tw, th);
          gl.uniform2f(offLoc, x + tx, y + ty);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          var px = new Uint8Array(tw * th * 4);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, px);
          var mem = new Uint8Array(XPS.skiaMemory.buffer);
          for (var r = 0; r < th; r++) mem.set(px.subarray(r * tw * 4, (r + 1) * tw * 4), ptr + (ty + r) * rowBytes + tx * 4);
        }
      }
      return true;
    } catch (e) { console.error("XPS glRender", e); return false; }
  };

  // --- encoder worker ---------------------------------------------------------------------
  var worker = null, nextJob = 1, jobs = {}, inks = {};
  function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL("encoder-worker.js", document.baseURI), { type: "module" });
    worker.onmessage = function (e) {
      var m = e.data, j = jobs[m.id];
      if (!j) return;
      if (m.ev === "ready") { j.watermark = m.watermark; j.onReady && j.onReady(m.watermark); }
      else if (m.ev === "ack") { j.inflight--; if (j.waiter && j.inflight < 2) { var w = j.waiter; j.waiter = null; w(); } }
      else if (m.ev === "held") { delete jobs[m.id]; if (m.ink) inks[m.id] = m.ink; j.onDone(0, false, ""); }
      else if (m.ev === "done") { delete jobs[m.id]; if (m.ink) inks[m.id] = m.ink; j.onDone(XPS.keep(m.blob, j.name), m.watermarked, m.wmError || ""); }
      else if (m.ev === "error") { delete jobs[m.id]; (j.onError || function () {})(m.message); if (j.waiter) j.waiter(); }
    };
    worker.onerror = function (e) {
      Object.keys(jobs).forEach(function (k) { var j = jobs[k]; delete jobs[k]; (j.onError || function () {})("Encoder failed: " + (e.message || "worker error")); });
    };
    return worker;
  }

  /** Starts an encode job. spec = JSON string. Returns the job id; onReady(watermarkAvailable). */
  XPS.encBegin = function (specJson, name, onReady, onDone, onError) {
    var spec = JSON.parse(specJson), id = nextJob++;
    jobs[id] = { inflight: 0, name: name, onReady: onReady, onDone: onDone, onError: onError, waiter: null };
    spec.cmd = "begin"; spec.id = id;
    getWorker().postMessage(spec);
    return id;
  };

  /**
   * Copies a rendered strip out of Skia memory (RGBA or BGRA, opaque) and sends it to the worker.
   * Calls cb() when the caller may render the next strip (at most 2 strips in flight).
   */
  XPS.encStripFromSkia = function (id, ptr, rowBytes, width, height, y, bgra, cb) {
    var j = jobs[id];
    if (!j) { cb(); return; }
    var mem = XPS.skiaMemory;
    var rgba = new Uint8Array(width * height * 4);
    var src = new Uint8Array(mem.buffer, ptr, rowBytes * height);
    if (rowBytes === width * 4) rgba.set(src);
    else for (var r = 0; r < height; r++) rgba.set(src.subarray(r * rowBytes, r * rowBytes + width * 4), r * width * 4);
    if (bgra) for (var i = 0; i < rgba.length; i += 4) { var t = rgba[i]; rgba[i] = rgba[i + 2]; rgba[i + 2] = t; }
    j.inflight++;
    getWorker().postMessage({ cmd: "strip", id: id, y: y, height: height, rgba: rgba.buffer }, [rgba.buffer]);
    if (j.inflight < 2) cb(); else j.waiter = cb;
  };

  /** Same, from a JS Int8Array copied by Kotlin (fallback when Skia memory is not reachable). */
  XPS.encStripFromBytes = function (id, bytes, width, height, y, bgra, cb) {
    var j = jobs[id];
    if (!j) { cb(); return; }
    var rgba = new Uint8Array(bytes.buffer, bytes.byteOffset, width * height * 4).slice();
    if (bgra) for (var i = 0; i < rgba.length; i += 4) { var t = rgba[i]; rgba[i] = rgba[i + 2]; rgba[i + 2] = t; }
    j.inflight++;
    getWorker().postMessage({ cmd: "strip", id: id, y: y, height: height, rgba: rgba.buffer }, [rgba.buffer]);
    if (j.inflight < 2) cb(); else j.waiter = cb;
  };

  XPS.encEnd = function (id) { getWorker().postMessage({ cmd: "end", id: id }); };
  /** Text line boxes ("l,t,r,b;..." picture px) the worker checks for ink before encoding (sent before the first strip). */
  XPS.encExpect = function (id, lines) {
    var a = lines ? lines.split(";").map(function (r) { return r.split(",").map(Number); }) : [];
    var flat = new Int32Array(a.length * 4);
    for (var i = 0; i < a.length; i++) flat.set(a[i], i * 4);
    getWorker().postMessage({ cmd: "expect", id: id, lines: flat.buffer }, [flat.buffer]);
  };
  /** Ink check result of a finished job: "checked/missing/firstMissingY", or "" if none was made. */
  XPS.encInk = function (id) { var r = inks[id] || ""; delete inks[id]; return r; };

  /** Starts a held render (raw pixels kept in the worker, see encoder-worker.js). Strips/end as for encBegin; onDone fires once all strips are in. */
  XPS.encHold = function (width, height, onReady, onDone, onError) {
    var id = nextJob++;
    jobs[id] = { inflight: 0, name: "", onReady: onReady, onDone: onDone, onError: onError, waiter: null };
    getWorker().postMessage({ cmd: "hold", id: id, width: width, height: height });
    return id;
  };
  /** Watermarks + encodes held render [src] with spec (as for encBegin); onDone(blobHandle, watermarked, wmError). */
  XPS.encFinalize = function (src, specJson, name, onDone, onError) {
    var spec = JSON.parse(specJson), id = nextJob++;
    jobs[id] = { inflight: 0, name: name, onDone: onDone, onError: onError, waiter: null };
    spec.cmd = "finalize"; spec.id = id; spec.src = src;
    getWorker().postMessage(spec);
    return id;
  };
  XPS.encDrop = function (id) { delete jobs[id]; if (worker) worker.postMessage({ cmd: "drop", id: id }); };
  XPS.hasSkiaMemory = function () { return !!XPS.skiaMemory; };

  // --- blobs ------------------------------------------------------------------------------
  var blobs = {}, nextBlob = 1;
  XPS.keep = function (blob, name) { var h = nextBlob++; blobs[h] = { blob: blob, name: name }; return h; };
  XPS.blobSize = function (h) { return blobs[h] ? blobs[h].blob.size : 0; };
  XPS.blobName = function (h) { return blobs[h] ? blobs[h].name : ""; };
  XPS.drop = function (h) { delete blobs[h]; };
  XPS.blob = function (h) { return blobs[h] && blobs[h].blob; };

  XPS.download = function (h) {
    var b = blobs[h]; if (!b) return;
    var url = URL.createObjectURL(b.blob), a = document.createElement("a");
    a.href = url; a.download = b.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  };

  function files(handles) {
    return handles.map(function (h) { var b = blobs[h]; return new File([b.blob], b.name, { type: b.blob.type }); });
  }
  XPS.canShareFiles = function () {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], "x.png", { type: "image/png" })] })); } catch (e) { return false; }
  };
  /** cb("ok" | "cancel" | "denied" | "unsupported" | "error:<msg>") */
  XPS.share = function (handlesCsv, title, cb) {
    var hs = handlesCsv.split(",").map(Number).filter(function (h) { return blobs[h]; });
    var data = { files: files(hs) };
    if (!navigator.share || !navigator.canShare || !navigator.canShare(data)) { cb("unsupported"); return; }
    navigator.share(data).then(function () { cb("ok"); }, function (e) { cb(shareError(e)); });
  };

  function shareError(e) { return e && e.name === "AbortError" ? "cancel" : e && e.name === "NotAllowedError" ? "denied" : "error:" + (e && e.message || e); }
  /**
   * Shares the image(s) with a caption. Some targets drop `text` when files are attached, so the
   * caption also goes to the clipboard, in the same task as the share call (both need the tap).
   * cb("ok" | "ok-copied" | "cancel" | "denied" | "unsupported" | "error:<msg>")
   */
  XPS.shareFiles = function (handlesCsv, title, text, cb) {
    var hs = handlesCsv.split(",").map(Number).filter(function (h) { return blobs[h]; });
    var fs = files(hs);
    if (!fs.length || !navigator.share || !navigator.canShare || !navigator.canShare({ files: fs })) { cb("unsupported"); return; }
    var copied;
    try { copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; }) : Promise.resolve(false); }
    catch (e) { copied = Promise.resolve(false); }
    var shared;
    try { shared = navigator.share({ files: fs, title: title, text: text }); } catch (e) { shared = Promise.reject(e); }
    shared.then(function () { copied.then(function (c) { cb(c ? "ok-copied" : "ok"); }); }, function (e) { cb(shareError(e)); });
  };
  XPS.hasShare = function () { return typeof navigator.share === "function"; };
  /** Text-only share (browsers that can't share files). cb as above. */
  XPS.shareText = function (title, text, url, cb) {
    if (typeof navigator.share !== "function") { cb("unsupported"); return; }
    var d = { title: title, text: text };
    if (url) d.url = url;
    try { navigator.share(d).then(function () { cb("ok"); }, function (e) { cb(shareError(e)); }); } catch (e) { cb(shareError(e)); }
  };

  // Copy: ClipboardItem accepts a promise, so the write can start inside the tap and finish later.
  var pendingCopy = null;
  XPS.copyBegin = function (cb) {
    try {
      if (!navigator.clipboard || !window.ClipboardItem) { cb("unsupported"); return; }
      var resolve, reject;
      var p = new Promise(function (res, rej) { resolve = res; reject = rej; });
      pendingCopy = { resolve: resolve, reject: reject };
      navigator.clipboard.write([new ClipboardItem({ "image/png": p })]).then(function () { cb("ok"); }, function (e) { cb("error:" + (e && e.message || e)); });
    } catch (e) { cb("error:" + (e && e.message || e)); }
  };
  XPS.copyResolve = function (h) {
    if (!pendingCopy) return;
    var b = blobs[h];
    if (b && b.blob.type === "image/png") pendingCopy.resolve(b.blob); else pendingCopy.reject(new Error("no image"));
    pendingCopy = null;
  };
  XPS.copyCancel = function () { if (pendingCopy) { pendingCopy.reject(new Error("cancelled")); pendingCopy = null; } };

  // --- zip (stored; images are already compressed) -----------------------------------------
  var CRC = null;
  function crc32(buf) {
    if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    var crc = 0xffffffff; for (var i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0;
  }
  XPS.zip = function (handlesCsv, name, cb) {
    var hs = handlesCsv.split(",").map(Number);
    Promise.all(hs.map(function (h) { return blobs[h].blob.arrayBuffer(); })).then(function (bufs) {
      var enc = new TextEncoder(), parts = [], central = [], offset = 0;
      bufs.forEach(function (ab, i) {
        var data = new Uint8Array(ab), fname = enc.encode(blobs[hs[i]].name), crc = crc32(data);
        var lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true);
        lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, fname.length, true);
        parts.push(new Uint8Array(lh.buffer), fname, data);
        var ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
        ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, fname.length, true);
        ch.setUint32(42, offset, true);
        central.push(new Uint8Array(ch.buffer), fname);
        offset += 30 + fname.length + data.length;
      });
      var csize = central.reduce(function (a, b) { return a + b.length; }, 0);
      var end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, hs.length, true); end.setUint16(10, hs.length, true);
      end.setUint32(12, csize, true); end.setUint32(16, offset, true);
      cb(XPS.keep(new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/zip" }), name));
    }, function () { cb(0); });
  };

  // --- images for the preview ---------------------------------------------------------------
  /** Reads back metadata of a finished PNG (for tests): returns JSON of tEXt/iTXt pairs. */
  XPS.pngText = function (h, cb) {
    blobs[h].blob.arrayBuffer().then(function (ab) {
      var b = new Uint8Array(ab), dv = new DataView(ab), p = 8, out = {}, dec = new TextDecoder();
      while (p + 8 <= b.length) {
        var len = dv.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
        if (type === "tEXt" || type === "iTXt") {
          var d = b.subarray(p + 8, p + 8 + len), z = d.indexOf(0), k = dec.decode(d.subarray(0, z));
          out[k] = type === "tEXt" ? dec.decode(d.subarray(z + 1)) : dec.decode(d.subarray(z + 5));
        }
        p += 12 + len;
      }
      cb(JSON.stringify(out));
    });
  };
})();
