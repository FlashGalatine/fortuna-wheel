// Streamer.bot "Fortuna Sidecar Start" action (OPTIONAL) — launches the Fortuna
// sidecar hidden, so SB can auto-start it. Without this you just double-click
// start-fortuna.bat (or run `npm run sidecar`) once per session — but if the
// sidecar isn't running, nothing on the control page works. This action removes
// that footgun.
//
// HOW TO USE (README.md has the full walkthrough):
//   1. EDIT THE `BUNDLE` CONST BELOW to your Fortuna repo folder.
//   2. Streamer.bot -> Actions -> add an action named "Fortuna Sidecar Start";
//      sub-action Core -> C# -> Execute C# Code; paste everything below.
//   3. THE REFERENCES STEP (required): compiling as-is fails with
//        CS0246 'ProcessStartInfo' could not be found / CS0103 'Process' does not exist
//      because Streamer.bot 1.0.4 does not reference System.dll by default. Fix: in
//      the C# editor open the References tab (next to the Compiling Log) and add
//      System.dll (browse to C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.dll
//      if it wants a full path). Choose Save and Compile and check the result.
//   4. Optional: in the action's Triggers box search "start" and add your SB
//      version's application-started trigger — SB then launches the sidecar on
//      every start. No trigger? Run the action manually once per session.
//
// UseShellExecute = true is LOAD-BEARING: launching via the shell does NOT pass
// SB's open listening sockets (WS :8080 / HTTP :7474) to the node child. With
// false, an orphaned sidecar after an unclean SB exit keeps those ports bound
// and SB cannot restart its servers until the child is killed.
//
// Running it twice is harmless: the sidecar binds a single-instance guard port
// (:7493) — a second instance logs and exits. Requires node.exe on PATH (Node >= 18).

using System;
using System.Diagnostics;
using System.IO;

public class CPHInline
{
    // EDIT ME — absolute path to the Fortuna repo folder (holds fortuna-sidecar.mjs).
    const string BUNDLE = @"EDIT_ME";

    internal static string CheckBundle(string folder)
    {
        if (!Path.IsPathRooted(folder) || !Directory.Exists(folder))
            return "Set BUNDLE to the full path of an existing Fortuna folder: " + folder;
        if (!File.Exists(Path.Combine(folder, "fortuna-sidecar.mjs")))
            return "Missing fortuna-sidecar.mjs in " + folder;
        string ws = Path.Combine(folder, "node_modules", "ws");
        const string prefix = @"Missing or incomplete node_modules\ws. Run npm ci --omit=dev in ";
        if (!File.Exists(Path.Combine(ws, "package.json")) || !File.Exists(Path.Combine(ws, "index.js"))
            || !File.Exists(Path.Combine(ws, "wrapper.mjs")))
            return prefix + folder;

        // Load the same ES module as the sidecar, including its transitive files.
        // A successful Process.Start alone can hide an immediate import failure.
        var probe = new ProcessStartInfo();
        probe.FileName = "node";
        probe.Arguments = "--input-type=module --eval \"import WebSocket from 'ws'; if (typeof WebSocket !== 'function') process.exitCode = 1;\"";
        probe.WorkingDirectory = folder;
        probe.UseShellExecute = true; // retain the same socket isolation as the launcher
        probe.WindowStyle = ProcessWindowStyle.Hidden;
        using (Process child = Process.Start(probe))
        {
            if (child == null) return "Cannot start Node to check ws. Check node on PATH.";
            if (!child.WaitForExit(5000))
            {
                try { child.Kill(); } catch (InvalidOperationException) { } // exited just before Kill
                return "Node timed out checking ws. Check node on PATH and run npm ci --omit=dev in " + folder;
            }
            if (child.ExitCode != 0) return prefix + folder;
        }
        return null;
    }

    public bool Execute()
    {
        try
        {
            string problem = CheckBundle(BUNDLE);
            if (problem != null)
            {
                CPH.LogWarn("[Fortuna Sidecar Start] " + problem);
                return false;
            }
            var psi = new ProcessStartInfo();
            psi.FileName = "node";
            psi.Arguments = "fortuna-sidecar.mjs";
            psi.WorkingDirectory = BUNDLE;
            psi.UseShellExecute = true; // do NOT inherit SB's listen sockets (see header)
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
            CPH.LogInfo("[Fortuna Sidecar Start] launched node fortuna-sidecar.mjs in " + BUNDLE);
            return true;
        }
        catch (Exception ex)
        {
            CPH.LogWarn("[Fortuna Sidecar Start] ERROR: " + ex.Message +
                " — is node on PATH, and is BUNDLE set to the Fortuna folder?");
            return false;
        }
    }
}
