const { spawn } = require('child_process');

const electronBinaryPath = require('electron');

const nextEnv = { ...process.env };
delete nextEnv.ELECTRON_RUN_AS_NODE;

const childProcess = spawn(
  electronBinaryPath,
  ['-r', 'ts-node/register/transpile-only', '.'],
  {
    stdio: 'inherit',
    env: nextEnv,
    shell: false,
  },
);

childProcess.on('error', (error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});

childProcess.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
