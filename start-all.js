'use strict';
const { spawn } = require('child_process');
const path = require('path');

const reports = [
  { name: 'job-status',         dir: 'job-status',         port: 3000 },
  { name: 'work-order-history', dir: 'work-order-history',  port: 3002 },
  { name: 'step-activity',      dir: 'step-activity',       port: 3003 },
];

const COLORS = ['\x1b[36m', '\x1b[33m', '\x1b[32m']; // cyan, yellow, green
const RESET  = '\x1b[0m';

const procs = [];

for (const [i, r] of reports.entries()) {
  const color  = COLORS[i % COLORS.length];
  const prefix = `${color}[${r.name}]${RESET} `;

  const proc = spawn('node', ['server.js'], {
    cwd:   path.join(__dirname, r.dir),
    stdio: 'pipe',
  });
  procs.push(proc);

  const fwd = (stream, dest) =>
    stream.on('data', chunk =>
      dest.write(prefix + chunk.toString().replace(/\n(?!$)/g, '\n' + prefix))
    );
  fwd(proc.stdout, process.stdout);
  fwd(proc.stderr, process.stderr);

  proc.on('exit', code => console.log(`${prefix}exited (code ${code})`));
  console.log(`${prefix}http://localhost:${r.port}`);
}

console.log('\nAll reports started. Ctrl+C to stop all.\n');

process.on('SIGINT', () => {
  console.log('\nStopping all reports…');
  procs.forEach(p => p.kill());
  process.exit(0);
});
