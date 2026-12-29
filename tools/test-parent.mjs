// Preloaded only for test subprocesses. No hook in the installed sidecar.
if (process.send) process.once('disconnect', () => process.exit(1));
