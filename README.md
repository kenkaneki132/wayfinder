# 🧭 WayFinder: a phone-camera navigation aid

WayFinder points your phone's camera at the path ahead and **speaks** where it's clear to walk: *"Person close ahead. Step left."*. It runs two vision models **entirely on the device**: monocular depth estimation plus object detection. The scene becomes left, center and right corridors, and you get short spoken instructions and vibration patterns that only fire when something changes.

**Live demo:** https://kenkaneki132.github.io/wayfinder/ (camera mode on phones; "Analyze a photo" works anywhere)

> **Why I built this:** Walking across campus during a semester of construction detours, I watched a student with a white cane get stuck at a fenced-off sidewalk that had not been there the day before. A cane finds what is underfoot, but not the barrier, the parked scooter or the person a few steps ahead. Most of us already carry a phone with a good camera, so I wanted to see whether that phone alone, with no extra hardware and no internet connection, could describe the path ahead in a few spoken words.

## Features

- 📷 **Live camera mode:** the rear camera is analyzed continuously, on-device.
- 🌊 **Depth:** `Xenova/depth-anything-small-hf` gives relative depth for every pixel.
- 🎯 **Obstacles:** `Xenova/yolos-tiny` finds people, vehicles, bikes, furniture, pets and more, so messages can name what's ahead.
- 🧠 **Guidance engine:** per-corridor closeness (90th percentile, scene-relative so a uniformly lit wall doesn't panic it) plus object geometry produce one of *Path clear* / *Bear left/right* / *Step left/right* / *Stop*.
- 🔊 **Throttled speech:** announces only on change or escalation, with reminders for persistent stops, so it never chatters.
- 📳 **Vibration:** distinct patterns for caution and stop.
- ♿ **Accessible UI:** huge high-contrast text, `aria-live="assertive"` announcements, large touch targets, adjustable sensitivity and an optional depth heat-map overlay.

## Architecture

```
src/guidance.js   pure decision logic: corridorCloseness(), decide(), Announcer, VIBRATION
src/app.js        camera/photo input, model loading (transformers.js), rendering, speech, vibration
test/             13 node:test tests for the guidance engine
```

## Run it on a new machine

**Requirements:** a recent Chrome or Edge (the browsers it was tested in; camera mode is meant for a phone), any static web server, and **Node.js 20+** for the tests. There is no `npm install`, no API key and no build step: the app is plain HTML and JavaScript, and it loads [transformers.js](https://github.com/huggingface/transformers.js) 3.8.1 from the jsDelivr CDN.

```bash
git clone https://github.com/kenkaneki132/wayfinder.git
cd wayfinder
npx serve .                 # or: python -m http.server 8080
# open the address it prints
npm test                    # 13 tests (node:test), zero dependencies
```

The first run downloads a depth model and a detection model and caches them. The camera only works on `localhost` or HTTPS, so to try camera mode on a phone, deploy it to GitHub Pages or use an HTTPS tunnel; **Analyze a photo** works anywhere.

**What the tests cover:** Percentile/corridor math on synthetic depth maps, ignoring the top of the frame (sky and ceilings), left/right choice, stop when fully blocked, scene-relative normalization, obstacle naming from detections, filtering of non-obstacles and low confidence, and the speech throttle's timing rules.

**Deploy:** push to GitHub and set *Settings → Pages → Source: GitHub Actions*. `.github/workflows/pages.yml` runs the tests on every push and pull request and publishes the folder when they pass.

## Verified (2026-11-26)

On the sample photo (cats on a couch, shot close-up) the full pipeline ran on-device: depth plus detection gave *"Stop. Bed ahead, no clear side."* with all three corridors marked near, which is correct for a frame filled by furniture. Live-camera mode could not be tested in my headless environment; test it on a phone.

## Safety

This is a **prototype assistive tool, not a replacement** for a cane, guide dog or orientation and mobility training. Monocular depth is relative, not metric, and it does not reliably detect curbs, stairs, drop-offs or glass.

## License

MIT
