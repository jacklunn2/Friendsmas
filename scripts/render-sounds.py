#!/usr/bin/env python3
"""Records every TV sound effect into public/sounds/*.mp3.

The TV plays these files rather than generating sound itself, because some TV
browsers (BrowseHere on TCL, for one) play only the noise in generated Web
Audio, never the tones. Run this after changing any sound in client/src/audio.ts:

    npm run dev            # in another terminal (http://localhost:5173)
    python3 scripts/render-sounds.py [http://localhost:5173]

Needs Playwright for Python (with Chromium) and ffmpeg.
"""
import asyncio, base64, os, subprocess, sys, tempfile
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "sounds")



# Sounds that are too loud next to the rest, turned down (in dB) when they're saved.
GAIN_DB = {"closed": -8}

async def main():
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page()
        await page.goto(BASE + "/")
        keys = await page.evaluate("async () => (await import('/client/src/audio.ts')).allSounds().map((s) => s.key)")
        with tempfile.TemporaryDirectory() as tmp:
            for key in keys:
                b64 = await page.evaluate(
                    """async (key) => {
                        const blob = await (await import('/client/src/audio.ts')).recordSound(key);
                        const bytes = new Uint8Array(await blob.arrayBuffer());
                        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                        return btoa(s);
                    }""",
                    key,
                )
                name = key.replace(":", "-")
                wav = os.path.join(tmp, name + ".wav")
                with open(wav, "wb") as f:
                    f.write(base64.b64decode(b64))
                mp3 = os.path.join(OUT, name + ".mp3")
                gain = ["-af", f"volume={GAIN_DB[name]}dB"] if name in GAIN_DB else []
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, *gain, "-codec:a", "libmp3lame", "-b:a", "96k", mp3], check=True)
                print(f"{name}.mp3  {os.path.getsize(mp3) // 1024} KB")
        await browser.close()


asyncio.run(main())
