const express = require('express');
const os = require('node:os');
const { Worker } = require('node:worker_threads');
const crypto = require('node:crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const MAX_CPU_SECONDS = 60;
const MAX_MEMORY_MIB_PER_REQUEST = 600;
const MAX_RETAINED_MIB = 600;
const MIN_CPU_REQUEST_M = 500;
const MIN_MEMORY_REQUEST_MI = 512;

// Validate Kubernetes resource requests before opening the HTTP port.
// Downward API values are numeric because the Deployment uses divisors 1m and 1Mi.
const configuredCpuRequest = Number(process.env.CPU_REQUEST);
const configuredMemoryRequest = Number(process.env.MEMORY_REQUEST);
if (!Number.isFinite(configuredCpuRequest) || configuredCpuRequest < MIN_CPU_REQUEST_M) {
  console.error(`[STARTUP FAILED] CPU request is ${process.env.CPU_REQUEST || 'missing'}m; minimum required is ${MIN_CPU_REQUEST_M}m.`);
  process.exit(1);
}
if (!Number.isFinite(configuredMemoryRequest) || configuredMemoryRequest < MIN_MEMORY_REQUEST_MI) {
  console.error(`[STARTUP FAILED] Memory request is ${process.env.MEMORY_REQUEST || 'missing'}Mi; minimum required is ${MIN_MEMORY_REQUEST_MI}Mi.`);
  process.exit(1);
}
const retained = new Map();
let retainedBytes = 0;
let activeCpuJobs = 0;

function numberParam(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function memorySnapshot() {
  const m = process.memoryUsage();
  return {
    rssMiB: +(m.rss / 1024 / 1024).toFixed(1),
    heapUsedMiB: +(m.heapUsed / 1024 / 1024).toFixed(1),
    externalMiB: +(m.external / 1024 / 1024).toFixed(1),
    arrayBuffersMiB: +(m.arrayBuffers / 1024 / 1024).toFixed(1),
    retainedWorkloadMiB: +(retainedBytes / 1024 / 1024).toFixed(1)
  };
}

app.get('/', (_req, res) => {
  res.type('html').send(`<!doctype html><html><head><title>Kubernetes Workload Lab</title></head><body style="font-family:Arial;max-width:850px;margin:40px auto;line-height:1.5"><h1>Kubernetes CPU & Memory Workload Lab</h1><p>This service creates bounded CPU and memory workloads so you can observe Kubernetes requests, limits, throttling and OOM behavior.</p><ul><li><a href="/health">/health</a> - health check</li><li><a href="/status">/status</a> - runtime and memory metrics</li><li><code>GET /work/cpu?seconds=20</code> - consume one CPU worker for up to 60 seconds</li><li><code>POST /work/memory?mib=256&amp;holdSeconds=30</code> - allocate and retain memory for up to 120 seconds</li><li><code>POST /work/release</code> - release retained memory allocations</li></ul><p><b>Safety:</b> workload endpoints are intended for a private training cluster. Keep the configured limits and do not expose this service publicly.</p></body></html>`);
});

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.get('/status', (_req, res) => {
  res.json({
    status: 'running',
    hostname: os.hostname(),
    cpuCountVisibleToNode: os.cpus().length,
    configuredCpuRequest: process.env.CPU_REQUEST || 'not supplied',
    configuredMemoryRequest: process.env.MEMORY_REQUEST || 'not supplied',
    activeCpuJobs,
    retainedAllocations: retained.size,
    memory: memorySnapshot()
  });
});

app.get('/work/cpu', (req, res) => {
  const seconds = Math.floor(numberParam(req.query.seconds, 20));
  if (seconds < 1 || seconds > MAX_CPU_SECONDS) {
    return res.status(400).json({ error: `seconds must be between 1 and ${MAX_CPU_SECONDS}` });
  }
  if (activeCpuJobs >= 2) {
    return res.status(429).json({ error: 'Maximum of 2 concurrent CPU jobs reached' });
  }

  activeCpuJobs++;
  const started = Date.now();
  const worker = new Worker(require.resolve('./cpu-worker.js'), { workerData: { seconds } });
  worker.once('message', (result) => {
    activeCpuJobs--;
    res.json({ message: 'CPU workload completed', requestedSeconds: seconds, elapsedSeconds: +((Date.now() - started) / 1000).toFixed(2), ...result });
  });
  worker.once('error', (err) => {
    activeCpuJobs--;
    if (!res.headersSent) res.status(500).json({ error: err.message });
  });
  worker.once('exit', (code) => {
    if (code !== 0 && activeCpuJobs > 0) activeCpuJobs--;
  });
});

app.post('/work/memory', (req, res) => {
  const mib = Math.floor(numberParam(req.query.mib, 256));
  const holdSeconds = Math.floor(numberParam(req.query.holdSeconds, 30));
  if (mib < 1 || mib > MAX_MEMORY_MIB_PER_REQUEST) {
    return res.status(400).json({ error: `mib must be between 1 and ${MAX_MEMORY_MIB_PER_REQUEST}` });
  }
  if (holdSeconds < 1 || holdSeconds > 120) {
    return res.status(400).json({ error: 'holdSeconds must be between 1 and 120' });
  }
  const bytes = mib * 1024 * 1024;
  if (retainedBytes + bytes > MAX_RETAINED_MIB * 1024 * 1024) {
    return res.status(409).json({ error: `Memory workload cap reached (${MAX_RETAINED_MIB} MiB retained). Call /work/release or wait for expiry.` });
  }

  // Touch each page so the allocation is backed by real memory, not just virtual address space.
  const buffer = Buffer.alloc(bytes, 0x5a);
  const id = crypto.randomUUID();
  retained.set(id, buffer);
  retainedBytes += bytes;
  const timer = setTimeout(() => {
    const existing = retained.get(id);
    if (existing) {
      retainedBytes -= existing.length;
      retained.delete(id);
    }
  }, holdSeconds * 1000);
  timer.unref();

  res.status(201).json({ message: 'Memory allocated and retained', allocationId: id, allocatedMiB: mib, holdSeconds, memory: memorySnapshot() });
});

app.post('/work/release', (_req, res) => {
  const releasedMiB = +(retainedBytes / 1024 / 1024).toFixed(1);
  retained.clear();
  retainedBytes = 0;
  if (global.gc) global.gc();
  res.json({ message: 'Retained workload buffers released', releasedMiB, memory: memorySnapshot() });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Workload lab listening on port ${PORT}`);
  console.log(`CPU request: ${configuredCpuRequest}m (minimum ${MIN_CPU_REQUEST_M}m)`);
  console.log(`Memory request: ${configuredMemoryRequest}Mi (minimum ${MIN_MEMORY_REQUEST_MI}Mi)`);
});
