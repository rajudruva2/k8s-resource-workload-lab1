const { parentPort, workerData } = require('node:worker_threads');

const endAt = Date.now() + workerData.seconds * 1000;
let iterations = 0;
let value = 0.123456789;

// Deliberately CPU-intensive numerical work, bounded by the requested duration.
while (Date.now() < endAt) {
  for (let i = 0; i < 100000; i++) {
    value = Math.sin(value + i) * Math.cos(value - i) + Math.sqrt(i + 1);
    iterations++;
  }
}

parentPort.postMessage({ iterations, checksum: value });
