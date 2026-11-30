# iTunes Classic Visualizer

iTunes Classic Visualizer is the original music visualizer Apple shipped with iTunes in January 2001. It generates animated shapes, trails, and colors that respond to the music. Keyboard controls select the shape, motion, and palette independently. It is still available in Music.app under **Window → Visualizer Settings → Classic Visualizer**.

Apple licensed a special build of **G-Force**, a visualizer written by Andy O’Meara. G-Force used mathematical expressions to define effects, and its early releases included source code and text configs that users could modify. iTunes 8 introduced a different default visualizer in 2008 and retained the original as Classic Visualizer.

This repository runs **Classic Visualizer extracted from Music.app 1.7.2** in the browser. Its ARM64e code executes through a WebAssembly interpreter, and its Metal shaders run through WebGPU. Web Audio supplies stereo sound from radio, an audio file, or a microphone. The repository also includes the extraction tools and an earlier G-Force source build.

![Blue trails and an Apple logo in the native Classic Visualizer](assets/classic-idle.png)

*Classic Visualizer in Music.app 1.7.2 on macOS 27.2, captured November 30, 2026 with playback stopped.*

## History

Andy O’Meara released WhiteCap in 1999 and G-Force in 2000 as free music-player plug-ins. The company behind them began as WhiteCap Technologies and adopted the name SoundSpectrum in January 2004. Its own history records a 2001 partnership with Apple to produce a special G-Force build for iTunes. [SoundSpectrum’s history][history]

In the original G-Force documentation, O’Meara writes that Ryan Geiss’s Winamp visualizer inspired him to bring something similar to the Mac. He asked Geiss about collaborating on a port; when that was unavailable, he built G-Force from scratch. It used a virtual machine to run mathematical expressions supplied by users. The documentation also points readers to a source-code archive in the release’s Extras folder. [G-Force 1.1.6 documentation][original-docs]

**January 9, 2001:** Apple introduced iTunes at Macworld in San Francisco. Visualization synchronized to the music’s beat was among its advertised features, alongside importing CDs, organizing MP3s, and burning CDs. The first release required Mac OS 9.0.4 or 9.1. [Apple’s launch announcement][itunes-launch]

O’Meara wrote G-Force in C++ on a Mac during his final year at Cornell. He liked techno and trance, and described the idea as divine inspiration. As Apple licensed his work, his Navy ROTC commitment took him to a nuclear submarine. Seal had offered him tour-visuals work: “If I wasn’t in the Navy, I’d be on tour with Seal working on visuals for him.” [Leander Kahney’s April 2001 interview][wired]

**2003:** A contemporary iTunes 4.0.1 guide counted 75 forms, 153 effects, and 64 color schemes: **734,400 combinations**, before considering their transitions or the music. The same guide documented ten saved configurations. [Susanne’s iTunes cheat sheet][classic-controls]

**2004–2005:** G-Force also reached Libvisual, a framework for using visualizer plug-ins across applications. The project announced its G-Force port in September 2004 and version 0.1.1 in October. Its February 2005 release notes record G-Force joining the main plug-in collection. The repository still contains the early engine, configs, and documentation. [Libvisual’s announcements][libvisual-news] · [Integration announcement][libvisual-integration]

**September 2008:** iTunes 8 introduced a new default visualizer based on Magnetosphere. Robert Hodgin developed its system of attractive and repulsive particle forces; Andrew Bell led the port from Processing to C++. It has its own history and controls. Classic retained the earlier G-Force lineage. [Contemporary observations][magnetosphere-2008] · [Hodgin’s project history][magnetosphere]

**November 2026:** Classic is still selectable in the Music.app examined here. SoundSpectrum’s separate G-Force product also continues to receive updates: its November 13 release, version 5.9.8, adds seven WaveShapes and compatibility fixes. [G-Force version history][versions]

## How it works

G-Force’s published design separates the image into three independently changing components:

| Component | What it contributes |
| --- | --- |
| **WaveShape** | Lines and dots arranged from a short sample of the sound. |
| **FlowField** | A mapping from each destination pixel to a location in the previous frame. |
| **ColorMap** | An RGB color for each of the offscreen image’s 256 intensity values. |

The next frame begins with the previous frame. The FlowField warps it, a WaveShape adds the current sound, and the ColorMap determines the displayed colors. Temporary WaveShapes can appear as particles. The trails are an active part of the computation: earlier geometry is repeatedly fed through the current transformation. [SoundSpectrum’s design notes][background]

Changing the FlowField changes how a shape’s trails move. Changing the ColorMap recolors the image. Each component can transition independently while the others continue running.

## Source code

The browser runs the `TForceVisualizer` implementation extracted from Music.app. The ARM64 interpreter comes from [kido-wasm](https://github.com/kido-sh/kido-wasm), with support added for the instructions used by Classic. Browser implementations of Foundation, CoreGraphics, CoreText, Core Animation, and Metal supply the services that the original code calls. Metal AIR is translated to WGSL for WebGPU. The original code creates the help, configuration, and frame-rate overlays using Music’s strings and fonts.

Three frequently called WaveShape evaluators—Critters, BigAndBanded, and RandomCorridor—also have direct implementations in `wasm/music/waveform.js`. They follow the installed Music code’s float operations and use its original system math routines. The original engine still chooses and transitions between effects.

The **G-Force 1.1.6** C++ source preserved in the Unix/Libvisual ports documents the earlier engine from which Classic developed. Its README credits O’Meara with the original and Boris Gjenero with the Unix/X11 port. The walkthrough below follows that older source. [Unix-port README][source-readme]

The early source calls its image transformations **DeltaFields**. SoundSpectrum’s later documentation calls the corresponding component a **FlowField**.

**The frame loop.** In `G-Force.cpp`, `RecordSample()` switches between `mPortA` and `mPortB`, updates the independently changing components, calls `Fade()` with the current field, draws particles and the WaveShape, and presents the frame. During a transition, it blends between the outgoing and incoming shapes. Two image buffers let one frame read its predecessor without overwriting pixels it still needs. [Frame loop][frame-loop]

**The shape.** `WaveShape.cpp` binds expressions to time, sample position, audio amplitude, and FFT data. It compiles `X` and `Y` expressions alongside pen intensity and line width. The config controls the coordinates, intensity, and width of the lines and dots. [WaveShape implementation][waveshape]

**The motion.** `DeltaField.cpp` accepts either Cartesian `srcX`/`srcY` or polar `srcR`/`srcT` expressions. The documented *Linear Spread* config samples slightly closer to the center than the destination pixel, so the previous image appears to expand outward. Each destination pixel reads from the source location returned by the expression. [DeltaField implementation][deltafield] · [Linear Spread config][linear-spread]

**The color.** `GF_Palette.cpp` evaluates hue, saturation, and value over 256 intensities, then converts those results to RGB. It avoids reevaluating expressions that do not depend on intensity. In *ColorWheel*, hue changes with time while saturation and brightness depend on intensity. The palette can change while the geometry remains fixed. [Palette implementation][palette] · [ColorWheel config][colorwheel]

**The expression interpreter.** The *Rotating Corridor* config contains a tutorial. It describes variables evaluated when a config loads, once per frame, and for each position along the shape. This lets authors reuse calculations at the appropriate frequency. `ExprVirtualMachine.cpp` supplies the arithmetic and mathematical operations that execute these expressions.  [Rotating Corridor tutorial][corridor] · [Expression virtual machine][vm]

**Text and frame rate.** The frame loop draws console text for presentation and then removes it so the next feedback pass does not turn instructions into a blur. The same source measures frame rate over intervals of at least 1.5 seconds.  [Console and frame-rate code][frame-loop]

## Keyboard controls

The browser sends these keys to Music’s Classic Visualizer:

| Keys | Action |
| --- | --- |
| `Q` / `W` | Previous / next form |
| `A` / `S` | Previous / next effect |
| `Z` / `X` | Previous / next color |
| `M` | Cycle configuration mode |
| `R` | Random configuration |
| `C` | Current configuration |
| `F` | Frame-rate display |
| `H` / `/` | Help |

In iTunes 4.0.1, `Shift` + `0`–`9` saved ten configurations and the number keys recalled them. The 2003 guide describes using these slots to keep combinations of forms, effects, and colors. [Historical controls and presets][classic-controls]

The earlier G-Force source implements help and saved configurations in `ShowHelp()`, `StoreConfigState()`, and `RestoreConfigState()`. [Configuration code][configuration]

## Inside Music.app

Music.app 1.7.2 exposes **Window → Visualizer Settings → Classic Visualizer**. **Window → Visualizer** opens it. Apple’s Music guide describes opening the visualizer and its command list. [Music user guide][music-guide]

Classic is compiled into Music.app's main executable as `TForceVisualizer`. The render path runs from `-[VisualizerMetalClientView drawInMTKView:]` through `TForceVisualizer` to `MetalRenderer`. The view creates a Metal command queue and loads the app's default shader library. The separate `VisualizerService` hosts visualizer plug-ins.

`tools/inspect_music.py` resolves the executable's C++ runtime information, virtual tables, and sampled addresses. `tools/extract_metallib.py` extracts 58 AIR shader functions from `default.metallib`; the patched AIR-to-WGSL compiler translates all 58.

The 25 extracted Classic FlowField kernels run under native wgpu. Compared with their original Metal execution, 24 produce bit-identical output. `SOLsWarp` differs by at most 0.010627747 pixels in source coordinates. The `calcDeltaField` grayscale test produces identical output across all 4,096 bytes.

## Build

Install Node.js, Python 3, and Rust with the WebAssembly target, then run:

```sh
rustup target add wasm32-unknown-unknown
npm run build
npm test
npm start
```

Open `http://localhost:8000`. The build compiles the ARM64 interpreter and packages the extracted Music code, shaders, resources, and fonts into `public/`. On macOS, rebuild the extraction from the installed Music.app with:

```sh
npm run build:extract
```

Use **Play radio**, **Open audio**, or **Microphone** to supply sound. **Full screen** fills the display. The controls below the visualizer select its WaveShape, FlowField, and ColorMap; **Config** and **FPS** show the original overlays.

[history]: https://www.soundspectrum.com/about.html
[itunes-launch]: https://www.apple.com/newsroom/2001/01/09Apple-Introduces-iTunes-Worlds-Best-and-Easiest-To-Use-Jukebox-Software/
[wired]: https://www.wired.com/2001/04/music-artist-has-sinking-feeling/
[classic-controls]: https://mally.stanford.edu/~sr/itunes/index.html
[libvisual-news]: https://sourceforge.net/p/libvisual/news/
[libvisual-integration]: https://sourceforge.net/p/libvisual/mailman/libvisual-users/
[magnetosphere-2008]: https://mally.stanford.edu/~sr/itunes/new-itunes-visualizer/
[magnetosphere]: https://roberthodgin.com/project/magnetosphere
[versions]: https://www.soundspectrum.com/g-force/Documentation/version-history.html
[background]: https://www.soundspectrum.com/g-force/Documentation/background.html
[music-guide]: https://support.apple.com/guide/music/turn-on-visual-effects-muse3aa39574/mac
[original-docs]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/docs/G-Force.txt
[source-readme]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/README
[frame-loop]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceCommon/G-Force.cpp#L902-L1014
[configuration]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceCommon/G-Force.cpp#L548-L593
[waveshape]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceCommon/WaveShape.cpp
[deltafield]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceCommon/DeltaField.cpp
[linear-spread]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceDeltaFields/Linear_Spread
[palette]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceCommon/GF_Palette.cpp
[colorwheel]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceColorMaps/ColorWheel
[corridor]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/GForceWaveShapes/Rotating_Corridor
[vm]: https://github.com/Libvisual/libvisual/blob/2aaaf043d940b77d8d78063fb5345fe025608090/libvisual-plugins/plugins/actor/gforce/Common/math/ExprVirtualMachine.cpp
