import assert from "node:assert/strict";
import { ChildProcess, type spawn, type SpawnOptions } from "node:child_process";
import { existsSync, statSync, writeFileSync, type RmOptions } from "node:fs";
import { mkdir, mkdtemp, rm as remove } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import {
  kokoroExecutable,
  LocalTtsSynthesisError,
  piperExecutable,
  piperSpawnEnv,
  probeKokoroRuntime,
  probePiperRuntime,
  runKokoroWithDependencies,
  runPiperWithDependencies,
} from "./local-tts-server.ts";

type Runner = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

// The cast is only for spawn's overloads: no single function can return them all.
const spawns = (runner: Runner) => runner as typeof spawn;

test("Piper runner reports a missing local engine actionably", async () => {
  const missingRunner: Runner = () => {
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => true;
    queueMicrotask(() => child.emit("error", Object.assign(new Error("missing"), { code: "ENOENT" })));
    return child;
  };
  await assert.rejects(
    () => runPiperWithDependencies("voice.onnx", "Hello locally.", undefined, { spawnImpl: spawns(missingRunner) }),
    (error) =>
      error instanceof LocalTtsSynthesisError &&
      error.code === "local_tts_engine_unavailable",
  );
});

test("Piper runner sends text on stdin and cleans its bounded WAV output", async () => {
  let command: string | null = null;
  let argv: readonly string[] = [];
  let options!: SpawnOptions;
  let stdin = "";
  let outputDirectory = "";
  let cleanupOptions: RmOptions | undefined;
  const fakeRunner: Runner = (receivedCommand, receivedArgs, receivedOptions) => {
    command = receivedCommand;
    argv = receivedArgs;
    options = receivedOptions;
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => true;
    child.stdin.setEncoding("utf8");
    child.stdin.on("data", (chunk: string) => {
      stdin += chunk;
    });
    child.stdin.on("end", () => {
      const outputPath = receivedArgs[receivedArgs.indexOf("-f") + 1];
      outputDirectory = path.dirname(outputPath);
      assert.notEqual(outputDirectory, os.tmpdir());
      assert.match(path.basename(outputDirectory), /^coven-piper-/);
      if (process.platform !== "win32") {
        assert.equal(statSync(outputDirectory).mode & 0o777, 0o700);
      }
      writeFileSync(outputPath, Buffer.from("RIFF"));
      queueMicrotask(() => child.emit("close", 0));
    });
    return child;
  };

  const wav = await runPiperWithDependencies(
    "verified-voice.onnx",
    "Hello from Piper.",
    undefined,
    {
      spawnImpl: spawns(fakeRunner),
      removeImpl: async (target, options) => {
        cleanupOptions = options;
        return remove(target, options);
      },
    },
  );

  assert.equal(command, "piper");
  assert.deepEqual(argv.slice(0, 3), ["-m", "verified-voice.onnx", "-f"]);
  assert.deepEqual(
    argv.slice(4),
    ["--length_scale", "1.08", "--sentence_silence", "0.35"],
    "only the reading pace follows, so the utterance is not an unsupported positional argument",
  );
  assert.equal(options.stdio?.[0], "pipe");
  assert.equal(stdin, "Hello from Piper.\n");
  assert.deepEqual([...wav], [82, 73, 70, 70]);
  assert.ok(outputDirectory);
  assert.equal(existsSync(outputDirectory), false, "the private audio directory is removed");
  assert.deepEqual(cleanupOptions, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
});

test("Piper runner sends normalized multiline text as one utterance", async () => {
  let stdin = "";
  const fakeRunner: Runner = (_command, args) => {
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => true;
    child.stdin.setEncoding("utf8");
    child.stdin.on("data", (chunk: string) => { stdin += chunk; });
    child.stdin.on("end", () => {
      writeFileSync(args[args.indexOf("-f") + 1], Buffer.from("RIFF"));
      queueMicrotask(() => child.emit("close", 0));
    });
    return child;
  };
  await runPiperWithDependencies("voice.onnx", "  First line\r\nSecond\tline\nThird line  ", undefined, {
    spawnImpl: spawns(fakeRunner),
  });
  assert.equal(stdin, "First line Second line Third line\n");
});

test("Piper runner passes the managed runtime's espeak data directory", async () => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "coven-piper-runtime-"));
  await mkdir(path.join(runtimeDir, "espeak-ng-data"));
  let argv: readonly string[] = [];
  const fakeRunner: Runner = (_command, args) => {
    argv = args;
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => true;
    child.stdin.resume();
    child.stdin.on("end", () => {
      writeFileSync(args[args.indexOf("-f") + 1], Buffer.from("RIFF"));
      queueMicrotask(() => child.emit("close", 0));
    });
    return child;
  };

  try {
    await runPiperWithDependencies("voice.onnx", "Packaged voice.", undefined, {
      executable: path.join(runtimeDir, process.platform === "win32" ? "piper.exe" : "piper"),
      spawnImpl: spawns(fakeRunner),
    });
    assert.deepEqual(argv.slice(-2), ["--espeak_data", path.join(runtimeDir, "espeak-ng-data")]);
  } finally {
    await remove(runtimeDir, { recursive: true, force: true });
  }
});

test("Piper runner rejects an empty normalized utterance before spawning", async () => {
  let spawned = false;
  await assert.rejects(
    () => runPiperWithDependencies("voice.onnx", " \n\t ", undefined, {
      spawnImpl: () => { spawned = true; throw new Error("must not spawn"); },
    }),
    (error) => error instanceof LocalTtsSynthesisError && error.code === "local_tts_failed",
  );
  assert.equal(spawned, false);
});

test("Piper runner turns a broken stdin pipe into a synthesis failure", async () => {
  let killed = false;
  const brokenPipeRunner: Runner = () => {
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => {
      killed = true;
      queueMicrotask(() => child.emit("close", null));
      return true;
    };
    child.stdin.on("finish", () => {
      queueMicrotask(() => child.stdin.emit("error", new Error("EPIPE")));
    });
    return child;
  };

  await assert.rejects(
    () => runPiperWithDependencies("voice.onnx", "Hello locally.", undefined, {
      spawnImpl: spawns(brokenPipeRunner),
    }),
    (error) =>
      error instanceof LocalTtsSynthesisError &&
      error.code === "local_tts_failed" &&
      error.message.includes("EPIPE"),
  );
  assert.equal(killed, true, "a broken input pipe terminates the Piper child before cleanup");
});

test("Piper runner force-kills a process that never closes after timeout", async () => {
  const signals: (NodeJS.Signals | number | undefined)[] = [];
  const hangingRunner: Runner = () => {
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stderr: new PassThrough() });
    child.kill = (signal) => {
      signals.push(signal);
      return true;
    };
    return child;
  };

  await assert.rejects(
    () => runPiperWithDependencies("voice.onnx", "Hello locally.", undefined, {
      spawnImpl: spawns(hangingRunner),
      timing: {
        timeoutMs: 5,
        terminationGraceMs: 5,
        forceKillSettleMs: 5,
        fileCheckIntervalMs: 50,
      },
    }),
    (error) => error instanceof LocalTtsSynthesisError && error.code === "local_tts_failed",
  );
  assert.deepEqual(signals, [undefined, "SIGKILL"]);
});

test("Piper availability probe fails closed when a timed-out runtime exits cleanly", async () => {
  const gracefulAfterTimeout: Runner = () => {
    const child = new ChildProcess();
    child.kill = () => {
      queueMicrotask(() => child.emit("close", 0));
      return true;
    };
    return child;
  };

  const availability = await probePiperRuntime("piper", {
    spawnImpl: spawns(gracefulAfterTimeout),
    timeoutMs: 5,
    terminationGraceMs: 50,
  });

  assert.equal(availability.available, false);
  assert.match(availability.hint!, /did not respond/i);
});

test("Piper availability probe force-kills a runtime that ignores its timeout", async () => {
  const signals: (NodeJS.Signals | number | undefined)[] = [];
  const hangingProbe: Runner = () => {
    const child = new ChildProcess();
    child.kill = (signal) => {
      signals.push(signal);
      return true;
    };
    return child;
  };

  const availability = await probePiperRuntime("piper", {
    spawnImpl: spawns(hangingProbe),
    timeoutMs: 5,
    terminationGraceMs: 5,
  });

  assert.equal(availability.available, false);
  assert.match(availability.hint!, /did not respond/i);
  assert.deepEqual(signals, [undefined, "SIGKILL"]);
});

test("Piper inherits only required runtime variables", () => {
  const env = piperSpawnEnv({
    NODE_ENV: "test",
    PATH: "safe-path",
    OPENAI_API_KEY: "must-not-leak",
    ANTHROPIC_API_KEY: "must-not-leak",
    COVEN_CAVE_TOKEN: "must-not-leak",
  });
  assert.deepEqual(env, { PATH: "safe-path" });
});

test("packaged builds require the managed Piper resource instead of PATH", () => {
  assert.equal(
    piperExecutable({ NODE_ENV: "test", COVEN_CAVE_BUNDLE: "1", PATH: "untrusted-path" }),
    null,
  );
  assert.equal(piperExecutable({ NODE_ENV: "test", PATH: "development-path" }), "piper");
});

const kokoroAssets = {
  modelPath: "kokoro-model.onnx",
  voicesPath: "voices.bin",
  tokensPath: "tokens.txt",
  speakerId: 4,
};

test("Kokoro runner passes the utterance as argv and cleans its bounded WAV output", async () => {
  let command: string | null = null;
  let argv: readonly string[] = [];
  let options!: SpawnOptions;
  let outputDirectory = "";
  const fakeRunner: Runner = (receivedCommand, receivedArgs, receivedOptions) => {
    command = receivedCommand;
    argv = receivedArgs;
    options = receivedOptions;
    const child = Object.assign(new ChildProcess(), { stderr: new PassThrough() });
    child.kill = () => true;
    const outputPath = receivedArgs
      .find((arg) => arg.startsWith("--output-filename="))!
      .slice("--output-filename=".length);
    outputDirectory = path.dirname(outputPath);
    assert.notEqual(outputDirectory, os.tmpdir());
    assert.match(path.basename(outputDirectory), /^coven-kokoro-/);
    writeFileSync(outputPath, Buffer.from("RIFF"));
    queueMicrotask(() => child.emit("close", 0));
    return child;
  };

  const wav = await runKokoroWithDependencies(
    kokoroAssets,
    "  Hello from\r\nKokoro.  ",
    undefined,
    { spawnImpl: spawns(fakeRunner) },
  );

  assert.equal(command, "sherpa-onnx-offline-tts");
  assert.deepEqual(argv.slice(0, 3), [
    "--kokoro-model=kokoro-model.onnx",
    "--kokoro-voices=voices.bin",
    "--kokoro-tokens=tokens.txt",
  ]);
  assert.ok(argv.includes("--sid=4"));
  // sherpa-onnx ignores stdin: the normalized utterance must be the final
  // positional argument, and no stdin pipe is opened at all.
  assert.equal(argv[argv.length - 1], "Hello from Kokoro.");
  assert.equal(options.stdio?.[0], "ignore");
  assert.equal(options.windowsHide, true);
  assert.deepEqual([...wav], [82, 73, 70, 70]);
  assert.equal(existsSync(outputDirectory), false, "the private audio directory is removed");
});

test("Kokoro runner passes the managed runtime's espeak data directory", async () => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "coven-kokoro-runtime-"));
  await mkdir(path.join(runtimeDir, "espeak-ng-data"));
  let argv: readonly string[] = [];
  const fakeRunner: Runner = (_command, args) => {
    argv = args;
    const child = Object.assign(new ChildProcess(), { stderr: new PassThrough() });
    child.kill = () => true;
    const outputPath = args
      .find((arg) => arg.startsWith("--output-filename="))!
      .slice("--output-filename=".length);
    writeFileSync(outputPath, Buffer.from("RIFF"));
    queueMicrotask(() => child.emit("close", 0));
    return child;
  };

  try {
    await runKokoroWithDependencies(kokoroAssets, "Packaged voice.", undefined, {
      executable: path.join(runtimeDir, process.platform === "win32" ? "sherpa-onnx-offline-tts.exe" : "sherpa-onnx-offline-tts"),
      spawnImpl: spawns(fakeRunner),
    });
    assert.ok(
      argv.includes(`--kokoro-data-dir=${path.join(runtimeDir, "espeak-ng-data")}`),
    );
  } finally {
    await remove(runtimeDir, { recursive: true, force: true });
  }
});

test("Kokoro runner rejects invalid speaker ids and empty utterances before spawning", async () => {
  let spawned = false;
  const mustNotSpawn = () => { spawned = true; throw new Error("must not spawn"); };
  await assert.rejects(
    () => runKokoroWithDependencies({ ...kokoroAssets, speakerId: 1.5 }, "Hello.", undefined, {
      spawnImpl: mustNotSpawn,
    }),
    (error) => error instanceof LocalTtsSynthesisError && error.code === "local_tts_failed",
  );
  await assert.rejects(
    () => runKokoroWithDependencies(kokoroAssets, " \n\t ", undefined, {
      spawnImpl: mustNotSpawn,
    }),
    (error) => error instanceof LocalTtsSynthesisError && error.code === "local_tts_failed",
  );
  assert.equal(spawned, false);
});

test("Kokoro runner reports a missing runtime as engine-unavailable", async () => {
  const missingRunner: Runner = () => {
    const child = Object.assign(new ChildProcess(), { stderr: new PassThrough() });
    child.kill = () => true;
    queueMicrotask(() => child.emit("error", Object.assign(new Error("missing"), { code: "ENOENT" })));
    return child;
  };
  await assert.rejects(
    () => runKokoroWithDependencies(kokoroAssets, "Hello locally.", undefined, { spawnImpl: spawns(missingRunner) }),
    (error) =>
      error instanceof LocalTtsSynthesisError &&
      error.code === "local_tts_engine_unavailable" &&
      /sherpa-onnx/.test(error.message),
  );
});

test("Kokoro availability probe mirrors the Piper probe contract", async () => {
  const healthy: Runner = () => {
    const child = new ChildProcess();
    child.kill = () => true;
    queueMicrotask(() => child.emit("close", 0));
    return child;
  };
  assert.deepEqual(
    await probeKokoroRuntime("sherpa-onnx-offline-tts", { spawnImpl: spawns(healthy) }),
    { available: true },
  );

  const missing: Runner = () => { throw new Error("spawn ENOENT"); };
  const unavailable = await probeKokoroRuntime("sherpa-onnx-offline-tts", { spawnImpl: spawns(missing) });
  assert.equal(unavailable.available, false);
  assert.match(unavailable.hint!, /sherpa-onnx/);
});

test("packaged builds require a managed Kokoro resource instead of PATH", () => {
  assert.equal(
    kokoroExecutable({ NODE_ENV: "test", COVEN_CAVE_BUNDLE: "1", PATH: "untrusted-path" }),
    null,
  );
  assert.equal(kokoroExecutable({ NODE_ENV: "test", PATH: "development-path" }), "sherpa-onnx-offline-tts");
});
