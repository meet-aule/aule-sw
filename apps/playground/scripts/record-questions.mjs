// Run from the repository root with Node 24. Only the agent container sees its key.
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { CLIPS, SESSION_CLIPS } from "../web/src/contracts/voice.ts";

const [language, question] = process.argv.slice(2);
const lines = [...Object.entries(CLIPS), ...Object.entries(SESSION_CLIPS)].flatMap(([key, clip]) =>
  ["es", "en", "fr"].filter(lang => clip[lang]).map(lang => ({ key, lang, ...clip[lang] })),
);

if (language === "--mp3") {
  for await (const line of createInterface({ input: process.stdin })) {
    const { lang, key, text, pcm } = JSON.parse(line);
    const match = lines.find(take => take.lang === lang && take.key === key && take.text === text);
    if (!match || !pcm) throw new Error("Missing audio or the recorded line has changed");
    const file = fileURLToPath(new URL(`../web/public/${match.file}`, import.meta.url));
    execFileSync("ffmpeg", [
      "-v", "error", "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0",
      "-af", "silenceremove=start_periods=1:start_threshold=-50dB", "-codec:a", "libmp3lame", "-b:a", "64k", file,
    ], { input: Buffer.from(pcm, "base64") });
  }
} else {
  const takes = lines.filter(({ lang, key }) => (!language || language === lang) && (!question || question === key));
  if (!takes.length) throw new Error("Choose es, en or fr and optionally thanks");
  execFileSync("docker", ["compose", "exec", "-T", "agent", "/app/.venv/bin/python", "-", JSON.stringify(takes)], {
    stdio: ["pipe", "inherit", "inherit"],
    input: `
import asyncio, base64, json, os, sys
from livekit.agents.utils import http_context
from livekit.plugins import assemblyai

async def record(lang: str, text: str) -> str:
    voice = os.getenv("AULE_TTS_VOICE")
    if lang == "es":
        voice = os.getenv("AULE_ASSEMBLYAI_VOICE_ES") or voice or "aai-dalma"
    tts = assemblyai.TTS(api_key=os.environ["ASSEMBLYAI_API_KEY"], model="assemblyai-tts-1-1",
                         language=lang, sample_rate=24000, **({"voice": voice} if voice else {}))
    try:
        try:
            async with tts.synthesize(text) as stream:
                pcm = b"".join([bytes(event.frame.data) async for event in stream])
        except NotImplementedError:
            async with tts.stream() as stream:
                stream.push_text(text)
                stream.flush()
                stream.end_input()
                pcm = b"".join([bytes(event.frame.data) async for event in stream])
        if not pcm:
            raise RuntimeError("Empty recording")
        return base64.b64encode(pcm).decode()
    finally:
        await tts.aclose()

async def main() -> None:
    http_context._new_session_ctx()
    try:
        for take in json.loads(sys.argv[1]):
            take["pcm"] = await record(take["lang"], take["text"])
            print(json.dumps(take), flush=True)
    finally:
        await http_context._close_http_ctx()

asyncio.run(main())
`,
  });
}
