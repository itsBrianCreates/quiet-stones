# Quiet Stones

A calm little game about balancing stones, inside a living watercolor painting. A companion to [Quiet Pines](https://github.com/itsBrianCreates/quiet-pines), [Quiet Reef](https://github.com/itsBrianCreates/quiet-reef) and [Quiet Wings](https://github.com/itsBrianCreates/quiet-wings).

**[Play it here](https://itsbriancreates.github.io/quiet-stones/)**

![Three small watercolor islands, each with a tall cairn of stones, and a red dragonfly beside the title](preview.jpg)

Pick a scene: a creek, a mountainside or the seaside. The old cairn comes apart, and then the stones are yours. Lift one, lower it slowly onto another, and watch it. If it leans, move it a little. When it lies still, let go.

Take your time and it will stand. Rush it, or drop a stone from too high, and it all comes down. Five stones make a cairn, and you can keep going after that. There is no score and no timer. Sound on is nicer.

## Controls

| | Mouse or touch | Keyboard |
|---|---|---|
| Pick up a stone | Press and drag, or click | Enter |
| Move it | Drag, or move the mouse after a click | Arrow keys (Shift for slower) |
| Turn it | Scroll, or drag a second finger | Q and E |
| Let go | Let go, or click again | Enter |
| Look around | Drag the background | Arrow keys, with no stone in your hand |
| Back to the three scenes | Arrow in the corner | Escape |
| Mute | Speaker in the corner | M |

Tap the water, too.

## Put it on your home screen

It gets its own icon, opens full screen, and works without a connection after the first visit.

- **iPad or iPhone:** open the game in Safari, tap **Share**, then **Add to Home Screen**.
- **Android or a computer:** open it in Chrome and choose **Install** or **Add to Home screen** from the menu.

## How it's made

Plain JavaScript modules and [three.js](https://threejs.org), with nothing to build. The stones and how they balance, the land, water, brush strokes and sounds are all made in code. It needs a browser with WebGL 2.

`sw.js` keeps the copy that plays without a connection. A new file in `js/` needs adding to its list.

To run it on your own computer, serve this folder with any web server, for example `python3 -m http.server`, and open the address it prints.
