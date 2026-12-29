// Test harness for Fortuna actions. tools/action-checks.mjs compiles each action
// together with the .NET Framework's csc (C# 5), so the action must stay C# 5.
//
// Reads a JSON array of argument objects on stdin, runs Execute() once per row, and
// prints the return value, broadcasts and logs for each call. CPH stubs only the
// members the action calls, so this proves the action's logic and syntax, NOT how
// real Streamer.bot behaves.

using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

// Real triggers pass __source as this enum, and commandId as a Guid (seen on
// Streamer.bot 1.0.7). JSON can't carry either, so Main converts them per row.
public enum EventType { CommandCooldown, CommandTriggered, SomethingElse, TwitchRewardRedemption, TwitchRewardRedemptionUpdated }

public static class CPH
{
    public static Dictionary<string, object> Args;
    public static List<string> Broadcasts;
    public static List<string> Info;
    public static List<string> Warnings;
    private static readonly Dictionary<string, object> Globals = new Dictionary<string, object>();

    public static void SetGlobalVar<T>(string name, T value, bool persisted)
    {
        if (!persisted) throw new Exception("expected persisted global");
        Globals[name] = value;
    }

    public static T GetGlobalVar<T>(string name, bool persisted)
    {
        if (!persisted) throw new Exception("expected persisted global");
        object value;
        return Globals.TryGetValue(name, out value) ? (T)value : default(T);
    }

    private static bool Read(string name, out object value)
    {
        if (Args.Remove("___throw")) throw new Exception("stub \"failure\"\nline two");
        return Args.TryGetValue(name, out value);
    }

    public static bool TryGetArg(string name, out object value) { return Read(name, out value); }

    public static bool TryGetArg<T>(string name, out T value)
    {
        object o;
        if (!Read(name, out o)) { value = default(T); return false; }
        // A string read of a Guid works on real Streamer.bot; ChangeType would throw.
        value = typeof(T) == typeof(string) ? (T)(object)(o == null ? null : o.ToString()) : (T)Convert.ChangeType(o, typeof(T));
        return true;
    }

    public static void LogInfo(string s) { Info.Add(s); }
    public static void LogWarn(string s) { Warnings.Add(s); }
    public static void WebsocketBroadcastJson(string s) { Broadcasts.Add(s); }
}

public static class Harness
{
    public static void Main()
    {
        var utf8 = new UTF8Encoding(false);
        var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        var rows = json.Deserialize<List<Dictionary<string, object>>>(
            new StreamReader(Console.OpenStandardInput(), utf8).ReadToEnd());

        var results = new List<object>();
        foreach (var args in rows)
        {
            object o;
            Guid id;
            if (args.TryGetValue("__source", out o) && o is string) args["__source"] = Enum.Parse(typeof(EventType), (string)o);
            if (args.TryGetValue("commandId", out o) && o is string && Guid.TryParse((string)o, out id)) args["commandId"] = id;

            CPH.Args = args;
#if LAUNCHER_PREFLIGHT
            // Only the bundle and bounded Node import check. Never start a sidecar.
            results.Add(new { problem = CPHInline.CheckBundle((string)args["folder"]) });
#else
            CPH.Broadcasts = new List<string>();
            CPH.Info = new List<string>();
            CPH.Warnings = new List<string>();
            bool returned = new CPHInline().Execute();
            results.Add(new { returned = returned, broadcasts = CPH.Broadcasts, info = CPH.Info, warnings = CPH.Warnings });
#endif
        }

        byte[] output = utf8.GetBytes(json.Serialize(results));
        Console.OpenStandardOutput().Write(output, 0, output.Length);
    }
}
