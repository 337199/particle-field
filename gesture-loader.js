const localBase = new URL('./vendor/hands/', import.meta.url).href;
const backupBase = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/';
const simdProbe = new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,9,1,7,0,65,0,253,15,26,11]);
const manifest = {
  'hands.js': [45581, 'poshyVU9YUOE9/RZYi5G4C48nP33OSkVovodYV4zhHM='],
  'hands_solution_packed_assets_loader.js': [8327, '0FwHOmKgyNLSHBi8jxWEJOzgB46gCmNulScIOxDKHhc='],
  'hands_solution_simd_wasm_bin.js': [276479, 'dyAXLgd1Y25klV+xCRlYyClOAaoQDDJytZsqVDwCjLU='],
  'hands_solution_wasm_bin.js': [276474, 'Lh+qmWWof0ljFuhXMcQb3h2bB91Ej2zTD1wiYrzTXik='],
  'hands_solution_simd_wasm_bin.wasm': [6026259, 'eO9+uG68ZCSsBrE/ibmh/AH/NeB1ION96YiHz4jAZlM=', 1809711],
  'hands_solution_wasm_bin.wasm': [5917209, 'TnDq+AY+DprBDmgtnWtVwI0HiPCo1Jkl4uSEY2Um4Vc=', 1807912],
  'hands.binarypb': [550, 'q3bEIV/KmcwtsbWIXLg5jSEOWevmhSRfcuaStLWEIeQ='],
  'hand_landmark_lite.tflite': [2071408, '1/3orBH4zgP4Zjd1v8Mj9PyfKjgGK09O+hQodO9bKkg='],
  'hands_solution_packed_assets.data': [4326731, 'vc57Zr/Fs5uoakd3XJjgsYb+c/gwjCJ5+FKvTIn/30I='],
};

const abortError = () => new DOMException('手势启动已取消', 'AbortError');

async function download(url, expectedBytes, gzip, signal, onBytes) {
  if (signal.aborted) throw abortError();
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const deadline = setTimeout(cancel, 180000);
  let idleTimer;
  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(cancel, 25000);
  };
  try {
    resetIdleTimer();
    const response = await fetch(url, { signal: request.signal, credentials: 'omit' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const chunks = [];
    let received = 0;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > expectedBytes) throw new Error('手势资源大小异常');
        chunks.push(value);
        resetIdleTimer();
        onBytes(received / expectedBytes);
      }
    } else {
      const data = await response.arrayBuffer();
      received = data.byteLength;
      chunks.push(data);
    }
    if (received !== expectedBytes) throw new Error('手势资源下载不完整');
    const blob = new Blob(chunks);
    return gzip
      ? await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      : await blob.arrayBuffer();
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(deadline);
    signal.removeEventListener('abort', cancel);
    request.abort();
  }
}

async function loadAsset(name, signal, onBytes) {
  const [size, expectedHash, compressedSize] = manifest[name];
  const compressed = compressedSize && typeof DecompressionStream === 'function';
  const attempts = [
    ...(compressed ? [[localBase + name + '.gz', compressedSize, true]] : []),
    [localBase + name, size, false],
  ];
  // If compressed bytes from the site stall, try the mirror before fetching the larger local copy.
  attempts.splice(1, 0, [backupBase + name, size, false]);
  let lastError;
  for (const [index, [url, length, gzip]] of attempts.entries()) {
    try {
      const data = await download(url, length, gzip, signal, fraction => onBytes(fraction, index > 0));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      if (data.byteLength !== size || btoa(String.fromCharCode(...digest)) !== expectedHash) {
        throw new Error('手势资源校验失败');
      }
      onBytes(1, index > 0);
      const type = name.endsWith('.wasm') ? 'application/wasm'
        : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
      return [name, new Blob([data], { type })];
    } catch (error) {
      if (signal.aborted) throw abortError();
      lastError = error;
      onBytes(0, true);
    }
  }
  throw new Error(`手势资源加载失败：${name}`, { cause: lastError });
}

function installHands(url, signal) {
  if (window.Hands) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const finish = error => {
      signal.removeEventListener('abort', cancel);
      script.remove();
      if (error) reject(error);
      else resolve();
    };
    const cancel = () => finish(abortError());
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    script.src = url;
    script.onload = () => finish(window.Hands ? null : new Error('无法启动手势引擎'));
    script.onerror = () => finish(new Error('无法启动手势引擎'));
    document.head.appendChild(script);
  });
}

export async function prepareHands(signal, onProgress) {
  if (typeof WebAssembly === 'undefined') throw new Error('浏览器不支持手势识别');
  // Match the SIMD capability check used by this version of MediaPipe.
  const engine = WebAssembly.validate(simdProbe) ? 'hands_solution_simd_wasm_bin' : 'hands_solution_wasm_bin';
  const names = [
    'hands.js', 'hands_solution_packed_assets_loader.js', engine + '.js', engine + '.wasm',
    'hands.binarypb', 'hand_landmark_lite.tflite', 'hands_solution_packed_assets.data',
  ];
  const bytesTotal = names.reduce((total, name) => total + manifest[name][0], 0);
  const progress = new Map();
  let lastPercent = -1;
  let usingBackup = false;
  const assets = await Promise.all(names.map(name => loadAsset(name, signal, (fraction, backup) => {
    progress.set(name, fraction * manifest[name][0]);
    const percent = Math.min(99, Math.floor(100 * [...progress.values()].reduce((a, b) => a + b, 0) / bytesTotal));
    if (lastPercent !== percent || (backup && !usingBackup)) {
      lastPercent = percent;
      usingBackup ||= backup;
      onProgress(percent, usingBackup);
    }
  })));
  if (signal.aborted) throw abortError();
  const urls = new Map(assets.map(([name, blob]) => [name, URL.createObjectURL(blob)]));
  const release = () => {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  };
  try {
    await installHands(urls.get('hands.js'), signal);
    return { locateFile: name => urls.get(name), release };
  } catch (error) {
    release();
    throw error;
  }
}
