// Preloaded only for test subprocesses. No hook in the installed sidecar.
if (process.send) process.once('disconnect', () => process.exit(1));
if (process.send) process.on('message', (m) => {
  if (m?.type === 'interrupt') process.emit('SIGINT');
});
