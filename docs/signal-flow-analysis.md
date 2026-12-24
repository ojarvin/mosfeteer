# Signal-flow analysis

The analysis window's second mode (`Shift+S`, then **Signal flow** at its
top; the third, **Switched-cap**, is
[`switched-cap-analysis.md`](switched-cap-analysis.md)): transfer functions
of a block diagram rather than a circuit. A drawing
with signal-flow parts and no devices opens in it. Code:
`src/core/analysis/signal-flow.js` (the analysis), `src/web/signal-flow-ui.js`
(the mode); tests: `test/signal-flow-analysis.test.js`.

## The diagram

Each wire is one signal. The parts are:

- **Transfer-function blocks** `tf_s` and `tf_z` (`src/core/transfer-function.js`):
  `y = H x`, from the block's MATLAB-style definition. Symbolic coefficients
  stay symbols in the result. An `s` block also takes a delay: an
  expression in `s` (`(1 - exp(-s*T))/s` for a hold DAC, `k/s`,
  `exp(-s*T_d)*k/(s + p)`), or `tf(num, den, 'InputDelay', T)`. `exp()`
  takes only a delay, `-s` times something free of `s`, and powers are
  whole, so a block stays a ratio of polynomials in `s` and its delays.
- **Presets**: `tf_dac` (a DAC's NRZ pulse, `(1 - exp(-s*T))/s`),
  `tf_dac_rz` (its RZ pulse, held half a period: `(1 - exp(-s*T/2))/s`),
  `tf_delay` (`exp(-s*T_d)`), and `tf_zdelay` (`z^-1`) are transfer-function
  blocks that start with that definition, editable like any other.
- **Gains** `gain`: `y = k x`, the triangle pointing the way the signal
  goes (its tip on the output pin, its centroid on the part's origin), its
  one coefficient (`k`, `0.5`, `a_1`, `2*g_m`) placed by one rule: a short
  one -- a name of up to two letters with a short subscript, signed or not,
  a positive number of up to three characters, or a negative digit -- inside
  the triangle, a label size smaller; any other (a product, a quotient, a longer number) beside it, above a
  triangle the signal crosses horizontally and to the right of a vertical
  one, kept so through rotations (`gainFitsInside`).
- **Sum junctions** `signal_sum`: `e = ± n ± s ± w` over the connected
  inputs, the signs from the junction's negative inputs (`-` with the
  cursor on a wired input flips its sign; the command is `polarity S1 s -`; or right-click → **Input
  polarity → w input → Positive/Negative**).
- **Multiply junctions** `signal_multiply`: a gain. All inputs but one must
  be constants (a constant part, or a source set to *zero* or *constant*,
  wired straight to the junction); two signals multiplied have no transfer function and are
  refused. The simulations multiply two sampled signals (see *Dither*).
- **Sources** are the signals nothing in the diagram drives: an input
  port's, or any wire that is read (a named stub, say). Any signal can be
  the output. Names are shown as written (`OUT`, `V_{OUT}`).
- **Constants** `constant`: a signal that holds its value, one number or
  coefficient as a gain's (`0.5`, `c_r`, `-v_{ref}`), drawn beside it. The
  analyses take it as a source always set to *constant* at that value
  (`sourceSetting`): on a multiply junction a gain, on a sum an offset that
  superposition removes from the transfer functions and the simulations
  add. It is not in the sources list nor offered as the simulations'
  input (`isSignalInput`), and its coefficient is free for the optimizer.

- **Samplers** `sampler`: the switch that reads a continuous signal at
  `t = nT`, its value the period `T`. Ideal: it passes on the numbers, with
  no hold -- it is not a ZOH; the hold is a DAC's pulse on the way back.
  See *Sampled loops*.
- **Quantizers** `quantizer`: round to `N` levels (the value, default 2),
  by Schreier's convention as the delta-sigma toolbox does: the odd
  integers `±1, ±3, ... ±(N-1)` for even `N`, `0, ±2, ...` for odd `N`,
  saturating beyond; full scale is `N - 1`. In the transfer functions a
  quantizer is a gain of 1 plus its own error source, listed with the
  sources as `E_{QZ1}`, so a modulator's NTF needs no separate `q` port; in
  the swing simulation it rounds.

A signal has at most one driver: a block's `out`, a junction's `e`, or a
sampler's `out`. Two drivers, a part on a signal wire that is none of the
above, or `s` and `z` meeting anywhere but a sampler return a diagnostic,
never a guessed answer. Where `s` and `z` meet, the diagnostic names a
signal of each and what made it so (`H2.out is continuous (H2, an H(s)
block, drives it), but SMP1.out is sampled (SMP1, a sampler, drives it)`).

## Sources and results

Pick the output and set each source to **input**, **zero**, or a
**constant**; every source starts as an input. The output list puts the
likeliest first (`outputChoices`): with a sampler, sampled signals before
continuous ones; then an output port's signal, another port's, a
quantizer's output; an unnamed wire is shown with the pin driving it
(`N1 (K1.out)`). Each input gets its transfer
function to the output from one exact solve (one right-hand side per input),
so an SDM's STF and NTF come out together. A constant matters only where it
multiplies a signal: elsewhere superposition removes it, as for zero.

The solve reduces the graph the way it is done by hand
(`eliminateSignals`): each signal is a weighted sum of others, so the
cheapest node (fewest inputs times readers) is removed next, a self-loop
folding into `1/(1 - L)`, with common factors canceled as the coefficients
grow. A fourth-order modulator with a dozen symbolic coefficients solves in a
fraction of a second this way, where a generic matrix elimination runs out
of its work limit.

Results are exact rational functions with the common factors canceled
(`polynomial-gcd.js`), shown in `s` as descending powers with a monic
denominator, and in `z` over the denominator's highest power: the
denominator runs `1, z^-1, z^-2 ...` and the numerator keeps the powers it
has (`1 - z`, not `(-1 + z^-1)/z^-1`). Numeric ones also list their zeros
and poles.

A delay `e^{-sT}` is one more symbol in the exact solve, named by its TeX
(`delaySymbol`), so a loop with excess delay comes out as
`k / (s + k e^{-s T_d})` and draws its delays after the other factors. Its
Every coefficient the diagram names has a slider from the start, derived
or not. `T`'s symbols get coefficient sliders; the graph evaluates the result
directly at `s = jω` with `e^{-jωT}` (`delayedCurve`), on **ω** from a
decade under the longest delay to two over the shortest, and on **f/fs**
with `T` counted in sample periods (`T = 1` is one sample). A delay has
infinitely many poles and zeros, so none are listed.

A wire ending on a sum's, a multiplier's, a transfer function's, a
quantizer's, or a rate changer's input draws an arrowhead into it without being asked (render.js
`withSignalArrows`), merged with any it has; a gain's triangle already
shows the way, so its input takes none. In the editor, a signal-flow part
hovered, selected, carried, or held as a placement ghost shows arrows out
of its outputs and into its inputs (`signalDirectionSvg`, overlay only).
A two-pin part (a gain, a block, a sampler, a quantizer), or a sum or a
multiplier by its w input and e output, dropped unturned on a wire is
spliced into it lying along the wire, its input toward what drives the
signal (gestures.js `signalSpliceRotation`).

Symbols in the results (`a_1`, `k`) each get a row under **Coefficients**: a
slider through the E24 values from 0.001 to 1000 and a field for any value
(negative too), starting at 1 -- and a symbol never set is 1 in the
simulations and the optimizer too, as its slider shows. The graph and the poles and zeros use these
numbers -- symbolic results show their roots "at the coefficients below" --
while the equations stay symbolic; moving one redraws as it moves. A value
is typed as a number or an expression of numbers (`5/32`, `1/3.5`, `2^-5`;
`parseCoefficientNumber`), kept as typed for the field and the
coefficients table (`analysisValues.fractions`); one that does not read
marks the field and changes nothing. Typing
`= b_1` (or any expression of other coefficients: `= 2*b_1`, `= T/2`) in a
coefficient's field links it: it follows those others through any chain,
its slider only showing the number, until a number is typed again
(`coefficient-links.js`; a link that would make a coefficient follow
itself is refused). Links are saved with the numbers
(`analysisValues.links`), and an annotated graph lists a linked
coefficient as `c_1 = b_1 = 0.05`; in the coefficients table a link to
one coefficient is written as that one is (`b_1` following `c_1 = 86/128`
reads `86/128`). The
numbers are saved with the document (`analysisValues.coefficients`), as the
Bode sketch's ratios are (`analysisValues.bode`): a slider move edits the
document (it shows as unsaved) without marking the derived equations stale
(main.js `markSettingsChanged`), and each finished adjustment -- a slider
let go, a value typed, the optimizer's Apply -- is one undo step; undoing
it shows the numbers again and keeps the equations current.

The plots are in a window of their own, **Plots** (`Shift+W`;
`src/web/plots-window.js`), which belongs to the analysis window and has
no toolbar button of its own, a tab per view:
Magnitude, Phase, Step, Locus, Swing, Loop, Time, Spectrum, and Sweep. Derive opens it,
unless it was closed since it was last shown; **Plots**, first in the
analysis window's footer in every mode, opens it too. A
circuit's Bode plots share the window, shown in the analysis window's
circuit mode (symbolic-analysis.md, Bode plots).
The Loop tab is offered only for a diagram with feedback
(`feedbackSignals`), and only signals on a loop are offered to break it;
the simulated output spectrum (on the Magnitude tab) only for a diagram
with a quantizer. The swing's and the time view's nets are picked in one
picker (`src/web/net-picker.js`), every net in view.

Every plot -- the graph, the step, swing, locus, loop, and time views, the
optimizer's run, a circuit's Bode plots -- is one interactive plot
(`src/web/plot-view.js`, its specs in `src/core/plot-spec.js`), and on the
drawing the same spec, fitted the same way (`specView`), is laid out as a
figure (`plotFigure`, `src/core/plot-figure.js`): drag pans,
right-drag zooms to a box (a flat stroke along x only, a tall one along y
only), a right-click steps back out, Ctrl+wheel or a pinch zooms, a
double-click (or **Fit**) shows it all, and hovering reads every curve at
the pointer. A log frequency axis has faint lines at 2 to 9 of each decade,
without numbers (`logMinorGrid`), in the window and on the drawing, unless
zoomed in under most of a decade or the decades are too narrow to fit
them. When both axes have a number at the plot's corner, the y axis's
lowest is left out (`cornerPruned`). A frequency response is sampled densely across the signal
band, and again across whatever range a zoom shows (`responsePlot`'s
`detail`), so a narrow band's ripple is drawn from its own points. A plot
annotation keeps the whole-range figure the window had before zooming.

The **Time** tab (`src/web/time-plot.js`) shows the diagram's nets in time: a
sine of the amplitude (dBFS) and frequency (f/fs, blank for the band's
middle) set there drives one source (**Input**: `Test sine into U`), or, with **Input** set to None, no sine at all
(`prepareSimulation(..., { sine: false })`): the tone, dither, and
constant sources drive it alone. A tone source can be the input too
(`isSineSource`, named `Tone source TONE1`): its own A, f/fs, and
phase are the sine (`prepareSimulation` reads them, and gives
`toneInput.amplitudeDb`), and the view's amplitude and frequency fields
are off. The Swing view (and the spectrum, which runs on its source), the
Sweep, and the optimizer's swing test take one the same way; the Swing
still sweeps the amplitude, and the swing test runs at the tone's one
frequency. The start is the first signal input, else the diagram's one tone
source, else None (`defaultSineSource`); beside an input a tone is the input
only where it is set. The status line says what drives the diagram and where it
is set, and names the tone sources that add their sines beside it; a tone's
own numbers show in the fields, off. The diagram runs as the swing does
(simulate.js, dither included) for 256 to 16384 samples after up to 1024
to settle, and each checked net is a waveform -- a sampled one held
through each period, a continuous one traced between samples too
(`run(a, { waves })`). Full scale is marked. It runs again as the
coefficients or its settings change; its nets and stimulus are saved with
the design (`Circuit#windows.scope`). Its plot zooms with the plain wheel
as well. **Annotate** puts the waveforms on the drawing over the time in
view (`plot.kind: 'wave'`, laid out as a step plot), the nets named beside
them; Update plots runs the diagram again for it, its nets by name and its
time span kept.

The **Spectrum** view is the Time view in frequency: the same section
(`time-plot.js`, `api.spectral()`), nets, stimulus, and colors, for any
diagram that simulates, with no quantizer and no Derive needed. Each net's
spectrum in dBFS on f/fs, and under the plot its SNDR, ENOB, and noise in
the signal band, or up to half its own rate with no band; "no noise" for
a net with nothing but the sine (`spectrum-run.js` `simulatedSpectra`, one
run in a worker thread, `worker-thread.js` `latestRunner`). A slower net is
read at its own samples, a continuous one at the sampler's. Its **Samples**
are those of a segment, a setting of its own (`scope.segment`). With **None**
as the input there is no SNDR. Its frequency axis is linear
from 0, or log for four decades or more (`spectrumScale`); **Scale** picks
either (`scope.scale`, the plot's `xScale: 'linear'`), and an annotated one
keeps its own. **Annotate** puts it on the
drawing as a response plot of `role: 'spectrum'`, apart from the Magnitude
graph's; Update plots runs it again, its nets by name.

A test sine for a spectrum (this view's, the Magnitude graph's, the
sweep's) is moved to an odd number of cycles a segment (`sineOnBin`), so a
quantizer's error fills the bins as a noise floor; with an even number it
repeats, and is only lines. A diagram with a tone source, and an f/fs of
1/2 or more, keep the nearest whole number. A dBFS plot fits its axis to
what is over -200 dBFS (`SPECTRUM_FLOOR_DB`).

Responses go onto one **graph** of magnitudes, a color per trace
named by its ratio (`OUT/IN`) in that color, its dB axis fitted to the
curves in whole 20 dB steps. With an s result on it, the frequency axis
is a choice: **ω** in the coefficients' own units, **Hz** (f = ω/2π, hertz
for coefficients in rad/s), or **f/fs**, which reads
s in units of 1/Ts (a continuous-time loop filter normalized to its sample
rate: f/fs = ω/2π, to 1/2). On f/fs, s and z results share one graph; a z
result puts the whole graph there. The choice is saved with the document
(`analysisValues.sAxis`); `z` always plots over `f/fs` from `10^-4` to
`1/2`. Traces stay across derives, so responses from different settings or
outputs can be compared; each can be hidden or removed, and each result's
**On the graph** switch takes its response off the graph or puts it back. **Annotate**
puts it under the drawing at its left edge, as a plot annotation
(`plot.kind: 'response'`, drawn by `plotFigure`) with the
traces' names as math labels in their colors against its right edge, children of its
box, lined up once the browser has measured them (main.js
`alignLabelColumn`); **Annotate… → Coefficients** puts the coefficients' numbers on the drawing as a table of their own, styled as the parts and noise tables (Coefficient and Value headings over a rule, a row per coefficient, a linked one's value the number it follows, the dither's gains too), right of the circuit under the equations; **Annotate… → Equations** puts the equations on the drawing as the mode's table, a row per input with its transfer function alone (the ratio names the input), right of the circuit and rewritten in place when annotated again ([`figures.md`](figures.md)).

## Sampled loops

Between s and z, at a glance (also in the window, under its intro):

| Way | Part | What it is |
| --- | --- | --- |
| s to z | `sampler` | ideal: `x[n] = x(nT^-)`, no hold, no anti-aliasing (filter with an H(s) block before it) |
| z to s | any H(s) block reading a sampled signal | a DAC: each sample an impulse `x[n] delta(t - nT)` into it, so its H(s) is the pulse |
| | `tf_dac` | NRZ, the zero-order hold: `(1 - exp(-s*T))/s` |
| | `tf_dac_rz` | RZ, held half a period: `(1 - exp(-s*T/2))/s` |
| | typed into an H(s) block | any other pulse: `exp(-s*T_d)*(1 - exp(-s*T))/s` (excess loop delay; or a delay block drawn before the DAC), `(1 - exp(-s*T))/s^2` (a hold into an integrator) |
| z to z | `tf_z`, `tf_zdelay` | H(z) blocks, `z^-1` |

A sample-and-hold feeding continuous circuits is a sampler then an NRZ
DAC. No transform (bilinear, matched-z) is ever applied: a continuous path
from a DAC to a sampler is sampled exactly, as below.

A sampler makes the diagram a continuous-time loop sampled into a discrete
one, a continuous-time sigma-delta modulator say. Each signal is
continuous or sampled: a sampler's and an `H(z)` block's outputs are
sampled, an `H(s)` block's continuous, a junction's its inputs', a source
whatever it meets. The way back needs no part: an `H(s)` block reading a
sampled signal is the DAC, each sample entering it as an impulse, so its
`H(s)` is the pulse -- `(1 - exp(-s*T))/s` for NRZ, `exp(-s*T_ELD)(1 -
exp(-s*T))/s` with excess loop delay, `(1 - exp(-s*T/2))/s` for RZ.

There is no transform to choose (bilinear, matched-z, and the rest are
ways to design a discrete filter like a continuous one; nothing here is
approximated). The continuous side is solved exactly, once, for each
sampler's input: a transfer function from each continuous source and from
each sampled signal a DAC block reads. At the coefficients' numbers, each
path from a sampled signal is then sampled exactly (`sampling.js`): its
pulse response, read just before each `t = nT`, so a pulse edge landing on
a sample counts from the next one (an NRZ DAC with no excess delay gives
its natural `z^-1`), as `C e^{A delta} (I - e^{AT} z^-1)^-1 B` in
controllable form -- repeated poles (integrators) need no special case, and
the pole and zero a DAC's `1/s` leaves at `z = 1` are canceled. The
sampled side is then solved in z.

So a sampled loop's results are numbers, worked out again as the sliders
move: the equation shows "at the coefficients below", and Annotate
equations writes it at those numbers. A sampled source's result (the NTF
of a quantizer's `q` after the sampler) is a rational in `z` with its poles
and zeros; a pole outside the unit circle is flagged as an unstable loop,
which a magnitude plot alone does not show. A continuous source's result
is the sampled loop's part times its continuous path to the sampler, that
path still symbolic (`(1 - z^{-1}) \cdot \frac{1}{s}`), read at
`s = jω` with `z = e^{jωT}`: a tone in at `f` gives the same tone out, its
images aside. Both plot over `f/fs`. The output must be a sampled signal;
a delay inside a continuous loop that feeds a sampler, samplers at
different periods, or impulses reaching a sampler (a DAC block with no
pulse) are refused.

## Rates

A **downsampler** (`downsample`, its value M: `↓M`) keeps every M-th
sample; an **upsampler** (`upsample`, L: `↑L`) puts L - 1 zeros after each
sample. Neither filters: a decimation or interpolation filter is drawn as
H(z) blocks beside it. They change the rate of a sampled signal only.

Each sampled signal has a period in ticks of the fastest rate
(`signalRates`): a downsampler's output M times its input's, an
upsampler's 1/L of it, every other part's signals one rate. With a
sampler, its outputs and what a DAC reads run at its period, the tick,
and nothing faster.

The transfer functions are referred to the fastest rate, by the noble
identities: an H(z) at M ticks a sample is H(z^M), and a rate changer
passes the samples on. The result is one exact rational in z of the ticks,
plotted over their f/fs; what a downsampler drops aliases, and what an
upsampler adds images, as the plot of the path to it shows. A
downsampled output's result names its decimation (`output.decimation`),
and its response plot marks its own Nyquist (`fₛ/16` at f/fs 1/16 for M =
8) and, with a band, the edges of the first band that folds onto it (its
image about 1/M, unlabeled as the band's own lines are). That holds only where the rates are a chain, so these
are refused: a rate changer on a feedback loop (a loop runs at one rate),
an upsampler after a downsampler on a path, a junction or block joining
signals of two rates, a rate changer on a continuous signal, and a sampler
or DAC at another rate than the sampler's.

The simulations step at the ticks: a slower signal holds its value
between its samples, its H(z) blocks stepping and its sources drawing only
at its own; an upsampler gives its input's sample, else zero. A run's
window and warmup count the output's samples, so a spectrum of a
downsampled output is one of its own samples, its bins in f/fs of the
ticks up to 1/(2M), and the in-band SNDR is the decimated output's. Over
it, a quantizer's noise curve is its NTF folded at the output's rate: at
each f, the power of the M frequencies landing on it, over M. The time
view traces a slower net once a sample of its own. The optimizer's noise
estimate reads an NTF in band unfolded.

## Filters without a sampler

A diagram of H(s) blocks with no sampler has no sample rate, so its
frequencies are cycles per unit of time: hertz, with coefficients in rad/s
(`readsHertz`, `src/core/analysis/test-frequency.js`; not with the graph's
axis on f/fs, which reads s in units of 1/Ts). That module is the one place
that says what a frequency field reads, its unit, and what blank means: the
band's middle, else a quarter of the geometric mean of the blocks' corner
frequencies (`blankFrequency`). `frequency-fields.js` sets the unit beside
each field marked `data-frequency`.

A simulation needs a clock, and takes it from the test (`simulationClock`,
32 ticks a cycle of the fastest of the sine, a tone source, and the band's
edges). It goes to `prepareSimulation` as `clock`, with `frequency` in cycles
a tick; `clockedSine` moves the clock, not the sine, to fit whole cycles. The
blocks are integrated exactly (a matrix exponential), so the clock is where
the waves are read, not an accuracy. A linear filter has no need of a long
warm-up: a run starts from the state that a jump of 2^n ticks gives
(`settledStep`), at once at any frequency. Time is plotted in seconds and
the spectrum in hertz. The optimizer's Outside band and Everywhere run to
200 times the band's top (or the natural frequency), not to 1/2.

A complex pole or zero pair is shown with its natural frequency and Q under
the roots (`rootPairs`), a z root read as s = ln z. A stable s result that falls
at high frequency shows its **noise bandwidth**, the integral of |H|^2 over
f (`noiseBandwidth`): a one-sided white density at the input times it is the
output's noise power. A stable z result shows its **noise gain**, the mean of
|H|^2 to fs/2 (`noiseGain`), the same for a variance.

## Circuit limits

**Circuit limits** under the coefficients (`analysisValues.flow.limits`,
`circuit-limits.js`) are what each simulation adds to the ideal diagram; the
transfer functions, and the optimizer's swing test, keep it ideal. Each value
is a number (`0.001`, `500u`) or a coefficient, which is then a slider and can
be swept (SNDR against jitter), and which the optimizer holds fixed.

- **H1 clips at**, in full scales: the block's state is held at the limit
  after each sub-step (32 a period), so it leaves the limit as soon as its
  input turns. Only a first-order block with no direct path can (`canClip`);
  a sampled block with a direct path steps with the input its clipped output
  has, and is worked out in order, as a quantizer is. A DAC, a second-order
  block, and a continuous block with a direct path are refused by name.
- **Clock jitter**, rms, a fraction of the period (to 0.1), Gaussian, the same
  sequence each run: one time per clock edge, shared by the DAC edges at one
  instant and, at the period's start, the samplers. An edge e late enters as
  e^{-Fe} B, a sampler reads e^{Fe} X, both to the third order. For an NRZ DAC it
  is the output's step times e, white, 1/OSR of it in band; for a sampled sine
  -20 log(2 pi f sigma).

**Noise** is a dither source of shape `gauss` (A its rms). Any dither source
drives a continuous signal too: it holds each number for a period, so its rms
A is over 0 to fs/2, a one-sided density of A sqrt(2/fs), and a
spectrum's predicted curve has its sinc. A diagram with no sampler refuses it:
it has no period, and there the noise bandwidth answers.

## Swing

**Swing** simulates the diagram in time (`simulate.js`): a sine into one
source, at an f/fs made a whole number of cycles in its 4096-sample window
(after a quarter as many to settle), every net's peak recorded, as the
amplitude sweeps from -60 dBFS past full scale. It plots each net's peak
against the input amplitude, both in dB of full scale (the largest
quantizer's `N - 1`, else 1), with the output's tone at the input frequency
-- how the loop is scaled, and where it overloads (a state past a thousand
times full scale, or still growing). The plot marks the amplitude not to
operate at (`swingLimit`): the first at which a net climbs through full
scale, or the swings run away (`swingRunaway`), whichever comes first. The
swings run away at the first amplitude at which a net's peak outgrows
the input by more than 3 dB over the preceding 3 dB of sweep, or the run
overloads -- a net tracking the input never trips it, and a quantizer's
output, stepping between levels, is left out. The integrators' outputs, the quantizer's input, the
output, and its tone are shown at first; any net can be checked. It runs at
the coefficients' numbers, and **Annotate**
puts it on the drawing like the graph (`plot.kind: 'swing'`). The sliders run
it again after they settle; with the view not on the screen, it waits until
the view shows.

The sampled side steps as state-space (H(z) blocks in controllable form,
junctions and gains one linear map a step, quantizers in the order their
inputs need them). The continuous side is integrated exactly between
samples, `x(t + h) = e^{Fh} x(t)` over the H(s) blocks, the DAC blocks'
pulse terms, a sine oscillator, and a constant; each DAC block takes each
sample as impulses into its pulse's terms at their delays, the sampler
reads just before each `t = nT`, and peaks are taken at eight sub-steps a
period and at every impulse. A DAC block that is no pulse by itself -- a
delay `e^{-sT_d}` reading the sampled signal, say -- is folded with the H(s)
block that alone reads it, so a delay drawn before the hold simulates as
the delayed hold `e^{-sT_d}(1 - e^{-sT})/s`; the wire between carries
impulses and keeps no swing. Refused: a continuous diagram with no sampler
(no clock), a quantizer in a loop with no delay, a delay on a continuous
signal outside a DAC block, a block with more zeros than poles.

The **signal band**, f0 and bw in f/fs (a number or a fraction, `1/256`,
kept as typed: `normalizeBand`), is one setting above the plot views: a dashed line on the response graph at bw for a baseband signal,
two at f0 +- bw/2 otherwise (`bandEdges`), the band the specs and the SQNR
read, and where each test's sine sits unless set. Each test keeps its own
frequency -- the swing's, the spectrum's, the optimizer's swing test --
blank meaning inside the band (its middle, `swingTestFrequency`; 1/256 with
no band), shown as the field's placeholder. Every response curve is
evaluated exactly at the band's edges and f0 too (`bandFrequencies`), so a
notch or a peak there reads its true value. With
a band, a quantizer's NTF shows its **peak SQNR** (`bandSqnr`): a
full-scale sine, amplitude N - 1, against the quantizer's error taken as
white with variance 1/3 (levels 2 apart) over f/fs in (-1/2, 1/2), shaped by
|NTF|^2 in band -- 30 log OSR - 3.4 dB for a single-bit first-order loop,
50 log OSR - 11.1 dB for a second-order one. A loop with a growing pole
(`poleGrows`) says that it is unstable in its place.

A continuous input's response through a sampler does not repeat, and its
**alias rejection** in the band is shown (`aliasRejection`): the smallest
ratio of the response at f to those at k fs +- f, k to 3, which land on f.
**Past fₛ** on the graph runs such a trace to 4 fs (`flow.past`, saved);
sampled traces stop at their own Nyquist.

The plots share one area, its view picked at the top (saved with the
document): **Magnitude**, **Phase**, **Step**, **Locus**, **Swing**, **Loop**,
**Time**, **Sweep**.
Each view annotates the same way -- a plot box with its legend beside it,
updated in place on the next annotate (a plot's identity is its kind, its
quantity, and its role, so a loop plot and the graph never replace each
other). A plot annotates as its window shows it: zoomed, at those
limits (`plot.view`, `{ x, y }` in its data's units; the small-signal and
switched-cap graphs too), its curves cut at the frame; fitted, all of it.
Update all plots keeps each plot's limits.

**Hold** (the magnitude, phase, and step views): a legend row's Hold puts
a copy of that trace on the graph at the numbers now, in a color of its
own, that the sliders leave as it is. The simulated spectrum has a row
of its own, its box hiding the spectrum (still simulated) and its Hold
keeping a copy behind it, drawn while the spectrum is on. A held trace or
spectrum is named by the numbers it was held at that differ from the
sliders now (`OUT/IN, a_r = 0.01`), or `(held)` while none does; it is
annotated with the rest, its `hold` key letting Update plots find it
again, and in black a held spectrum is gray and dashed. Held traces are
saved with the design (`Circuit#windows.holds`, by analysis: the trace
each was held from, its name, color, box, and numbers; a held spectrum
its points) and made again when a Derive brings back the trace they were
held from; Clear graph drops them. Beside its held copies a live trace
names its numbers now for the same names (`OUT/IN, a_r = 0.15`). The switched-cap and the small-signal Bode graphs hold traces
the same way (`trace-hold.js`), each at its own Values.

**Sweep** (`sweep-plot.js`): one coefficient (not a linked one) stepped
from, to, in a number of points (2 to 201), linear or log -- from, to, the
amplitude, and f/fs each a number or a calculator expression (`1/64`,
`2.7k/2.24M`) -- the diagram
simulated at each value -- the sine into the source picked, at its
amplitude (dBFS) and f/fs, its spectrum in segments of the samples picked
(`spectrum-run.js` `simulatedMeasures`, in a worker thread, a point at a
time) -- and what each run measures plotted over the values: each
metric picked (`SWEEP_METRICS`) of each net picked, the two lists picked
apart (`windows.sweep.nets`, `metrics`; the product is `measures`). The
metrics are the band's SNDR and noise and the tone at the input f/fs
(from the net's spectrum), and the peak (dBFS), mean, peak to peak, RMS,
standard deviation (in full scales), and variance (full scales squared),
from the net's values at each tick (`run`'s `stats`). A key is
`<metric>:<net key>`, but the output's spectrum metrics keep the keys
`sndr`, `noise`, and `tone` (`measureKey`), so the sweep plots before the
two lists run again as they were. A net's spectrum costs a record of its
samples (at the output's sample times, `run`'s `nets`), so a run records
only the nets a spectrum metric is asked of; a pick that needs a new run
says "Sweep again". The nets are offered before any run
(`simulationSignals`). One metric picked colors the nets as the traces;
one net the metrics; else a legend row names the traces. The sine source
can be None (no sine) or a tone source, as in the Time view. It runs on Sweep only, a progress bar and "Point 3
of 11" under it while it runs, Sweep turned to Stop; each point runs at the coefficients, sources, and band of the start; a point where the loop
runs away has no values. Its settings and the measures shown are saved
with the design (`Circuit#windows.sweep`); Hold keeps a copy of the sweep
shown, drawn with later sweeps of the same coefficient and named by the
coefficients and amplitude that differ since (the window's, not saved;
Clear held drops them); Annotate puts the measures shown on the drawing as
a data plot, with what each sweep on it ran at (`plot.sweep`: the
coefficient, the measures, and per sweep its range, its sine, and for a
held one the coefficients it differs from the live one in; a plot from
before, which kept every coefficient, keeps those its legend names as
`name = number`). A unit the measures shown share goes on the y
axis, and a lone measure's name with it; the traces are then named by the
measure, or by what their sweep ran at (`spectrum-run.js` `sweepLabels`).

The sweep's controls are one editor (`sweepEditor`) in two places: the
Sweep view, on `Circuit#windows.sweep`, and a sweep plot's **Plot
settings…**, on that plot's `plot.sweep`, over the plot's own editor.
There the fields read what the plot last ran; Sweep runs it again -- its
held sweeps first, at the coefficients now but those they differ in
(another coefficient drops them), the live one at those now -- its traces filling the plot
editor as the points come, colored as they were while as many. A field
changed, Apply sweeps first and applies once the sweep is done; a measure
the last sweep there measured shows at once. Cancel or Stop leaves the
plot as it was. The plot and the Sweep view never change each other's
settings.

A new plot draws its traces in their colors, its legend right beside the
box. In black (`style.blackTraces`, **Colored traces** off): its traces in its ink,
told apart by dash (solid, dashed, dash-dot, dotted, then around again),
its legend in its ink with each curve's line before it (a lone curve's
too), in the room (`PLOT_LEGEND_SAMPLE_ROOM`) left between the box and the
legend. A simulated spectrum has its entry after the curves', its line
gray; its SNDR stays in the window, never on the drawing. A plot from
before may keep an SNDR note past its curves' entries
(`Circuit#plotLegendCurves`), with no line, until it is updated. A plot
keeps its setting through updates. **Colored
traces** in a plot's context menu (`annotation plotcolors PLOT on|off`)
switches it, moving the curves' entries by that room. Every annotated plot titles its axes
outside the frame -- the x axis's under its numbers, the y axis's turned up
beside them -- as a quantity and its unit in parentheses (`Frequency
(f/f_{s})`, `Magnitude |H| (dB)`); the plots window keeps its compact
in-frame titles.

**Loop** (`loopGain`, `loopMargins`): the loop broken at a picked signal (a
quantizer's output first): 1 injected into what reads it, every source at
zero, and T = -(what its driver returns) -- the negative-feedback loop gain,
so a quantizer's NTF is 1/(1 + T). The injected copy keeps the signal's
domain, so a sampled loop's T(z) comes from the same sampled solve. Its
magnitude and phase are plotted with the crossover (|T| = 1) marked, the
phase margin there (180 degrees plus its phase) and the gain margin (where
the phase crosses -180 degrees) given.

The graph's frequency and step views: Phase is in degrees on the same frequency axis. The step
response comes from the same transfer function (`step.js`): a z result by its
difference equation, in samples, drawn as stairs; an s result exactly,
through a state-space realization and matrix exponentials, its time in the
coefficients' units or, on f/fs, in sample periods, so s and z results share
the axis; an s result's delays shift its delayed terms. A loop holding a
delay has no step response here; a continuous input through a sampler
steps in samples, its path's step response read before each t = nT and
run through the sampled loop.

**Simulated output spectrum** (magnitude view, its **Simulation** section):
one swing-simulation run at
an amplitude and frequency of its own (the swing's source; the frequency made an odd number of
cycles in each segment, `sineOnBin`; f/fs 0 a constant input of the amplitude, DC; past 1/2
the tone and the SNDR read at its alias), Welch-averaged -- Hann-windowed
segments of 8192 samples (**Samples**: 4096 to 65536) overlapping by half
over a record four segments long, seven averages -- run in a worker
thread (`spectrum-run.js` in `optimize-worker.js`; in the page where none
starts), and drawn behind the analytic curves (`spectrum.js`): averaged into about
600 points on the log axis, a line's own bins kept, so a spur stays one
narrow peak at any length. It runs again when
the coefficients settle (a slider let go, a value typed), not on every
tick. The graph is then one plot in the spectrum's units, dBFS per bin (a
full-scale sine reads 0 dBFS; white noise its power in the window's noise
bandwidth): each NTF (a quantizer's error) is moved to the noise level it
predicts, white error shaped by |NTF|^2, so it lies on the simulated floor; each
STF (a real input) to where the tone would sit, the amplitude in dBFS plus
|STF| in dB, so it runs through the tone's peak. The run measures each
quantizer as `y = k v + e` (least squares, `simulate.js` `quantizers`): its
effective gain k and its error's variance. A two-level quantizer's gain is
set by the loop, not by its levels (scaling its input changes no bit), so
it is rarely 1 -- often near 2 without dither, near 1 with dither of about
a level step. The curves over the spectrum are therefore solved again with
each quantizer at its measured gain (`analyzeSignalFlow`'s
`quantizerGains`) and each NTF at its measured error variance, and the
status line names the gains. The equations, the other views, and the
optimizer keep the gain of 1. With every curve unticked the spectrum
plots, and annotates, alone. With a band, the simulated
SNDR and ENOB, and the band's noise in dBFS (every bin of the band but
the tone's and DC's, against a full-scale sine), beside the predicted SQNR.

**Dither** is a part of the diagram: a **dither source** (`dither`, value
`rect 1` or `tri 0.5`: its shape and A, in full scale -- `rect 1` is
+-FS, the largest quantizer's N - 1) draws a number a sample: `rect`
uniform over (-A, A) and `tri` triangular over (-A, A), the textbook
continuous dithers, or `bin` two levels, +-A (one LFSR bit through a DAC,
as dither is made in a circuit) and `tern` three, -A, 0, +A at 1/4, 1/2,
1/4 (two such bits added). A may be a coefficient (`tri a_d`).
Right-click → **Dither shape** picks the
shape and keeps A. A gain after it
sets how much reaches the loop where it is wired (into the quantizer's
sum, say): with the default +-FS the gain reads as the dither in full
scale. It is a coefficient like any other, so the fractions treat it as
the gains into that block (one n per block). Nothing the optimizer
measures rewards dither -- the transfer functions do not hold its gain and
the swing test only grows with it -- so fix that gain rather than leave it
free (a free one is driven down, or zeroed as one that barely matters).
The transfer functions take it as a source, an input of its own; the
simulations (swing, spectrum, time view, the optimizer's swing test)
draw its numbers, the same sequence every run so runs compare like for
like. It feeds the sampled side only: into a sum after the sampler,
not through a sampler of its own. A loop with few levels and a small
input idles in limit cycles -- tones and a floor that strays from the
NTF's prediction -- which dither of about a level step breaks up. A dither
source starts as **Zero** among the sources (it is noise, not a signal; so
does a tone source, but the only one of a diagram with no input port is its
input, `defaultSineSource`);
set it to Input for its own transfer function. The dither setting of
designs from before dither sources (`flow.dither`) is no longer read.

Over a simulated spectrum, a quantizer's noise curve (its NTF at the gain
and error variance the run measured) adds each dither source's noise as
power: that source's transfer function to the output, at the same gains,
at the variance of its numbers (A^2/3 `rect`, A^2/6 `tri`, A^2 `bin`,
A^2/2 `tern`). With several quantizers each curve adds it. A held curve
keeps what it added. A tone source is a line in the spectrum and adds
nothing. A dither source the linear model cannot take as an input (one
multiplied by another signal) adds nothing.

A **tone source** (`tone`, value `0.01 0.37`: its amplitude A in full
scale and its f/fs, any from 0; 0 holds A, an offset) is a sine made a
whole number of cycles in the window (in the spectrum, in each segment, so
its products stay in their bins): an aggressor such as a reference's
ripple, or a mixer's oscillator. An optional third number is its phase in
degrees, any sign (`0.5 0.25 90`, `A sin(2 pi f n + phi)`, a cosine at
90); it is left out of the stored value at 0 and has no effect at f/fs 0.
On the sampled side it is a value a sample; on a continuous signal
it is a sine in time, an oscillator of its own as the input's, starting
at the same phase, so past f/fs 1/2 a sampler after it aliases it. A, the
f/fs, and the phase may be coefficients (`a_r f_r p_r`). Two tone sources
at the same f/fs round to the same whole cycles, so an I/Q demodulator
drawn with them (the input times a 0 and a 90 degree tone, each product
low-pass filtered) gives its I and Q exactly at DC. A dither or tone source's coefficients get sliders as any
coefficient does, and the optimizer holds them fixed unless set free.
Otherwise a tone source is a dither source: a source in the transfer
functions, **Zero** at first.

A **product of two sampled signals** (a multiply junction with two or more
inputs that are not constants, a dither or tone source's among them) is
worked out in the simulations a sample at a time, in the order its inputs
need it, as a quantizer is; one in a loop with no delay, or of continuous
signals, is refused. A ripple r on a DAC's reference is drawn so: the
feedback `c_1 V` as before, and beside it `V` times a tone source, through
its own `c_1`, into the same sum; the tone's A is in full scale, so a
ripple of eps is A = eps / FS. Its input mixes into sidebands at the
tone +- the input, and the shaped noise near the tone folds into the
band; the spectrum shows both. The transfer functions take the source as
zero, so the product drops out and they stay the loop's own.

**Root locus** (`locus.js`): a result's poles as one coefficient sweeps,
logarithmically from a decade below its number to a decade above by default,
the rest at their numbers (a coefficient linked to it follows it). Drawn in
the complex plane, light to dark as the coefficient grows, with the unit
circle (z, the view kept near it) or the jω axis (s) and the current poles
as crosses; it names where the loop becomes stable or unstable, found
between the steps of the sweep by halves.

Selecting several plots on the drawing and dragging one's handle resizes
them all alike, each from its own corner; a plot below (or right of)
another selected one moves on by its growth, so a column of plots keeps its
spacing.

**Annotate… → Update all plots** (in every analysis mode) redraws every
plot on the drawing at the numbers now, in one undo step; a plot's
right-click **Update plot** (and the **Update plot** of an analysis plot's
settings) redraws that one. A graph or step plot is drawn from the traces
of the same names, a held one by its key; a loop plot at the signal it was
broken at; a root locus over its coefficient and range (`plot.source`); a
swing plot from a fresh sweep of the nets it shows (no Derive needed); a small-signal or
switched-cap Bode plot from its analysis's traces at its Values
(`registerPlotUpdater`, by the figure's source); a sweep plot from its
sweeps run again in turn (each at the coefficients now, a held one but
those it differs in, so the legend names only what tells the traces apart;
the same range and sine; the axes, zoom and traces added from
files stay; a y axis of the old `dB` takes its new name). Each keeps its
colors and limits. Sweeps run in the run window (`optimize-window.js`): the
plot as its points come, a progress bar across every sweep, "Plot 1 of 2:
Sweep 2 of 3, point 3 of 11", and Stop, which leaves the sweep plots not
yet done as they were; the plots done are written. A plot that cannot be
drawn again is left as it is and the log says why: "derive the diagram
first (Shift+S)" with nothing derived, its traces no longer on the graph,
the coefficient or source a sweep ran gone. One update runs at a time.
Update all plots rewrites the coefficients table, if there, at the same
numbers; a plot from before the table, with the numbers under its legend,
has them moved to a new table.

Annotating a graph or a swing again updates the plot of that kind already
on the drawing -- the selected one, else the only one -- keeping its place,
size, and style and swapping its data and legend (labels of role
`plot-legend`) in place; with none, a new plot goes under the circuit and
what is under it already ([`figures.md`](figures.md)). The
mode's settings (the output, the sources, the swing's source and
frequency) are saved with the document (`analysisValues.flow`), as are the
band and the coefficients.

**Paste coefficients** (under the sliders) takes the delta-sigma toolbox's
vectors as MATLAB prints them -- `a = [0.0444 0.2843 0.7894]`, or its
display with no brackets, scale lines and column headers -- and sets
`a_1`, `a_2`, ...; name the diagram's gains to match.

Scripted: `analyze signal-flow --output NET --input PORT,... [--zero PORT,...]
[--const PORT=VALUE,...] [--annotate]`; `--annotate` writes the equation
table as Annotate does (`signalFlowTable`,
`src/core/analysis/annotation-tables.js`), and refuses a sampled result,
whose equation is written at the coefficients' numbers the window holds.

## Optimize coefficients

**Optimize coefficients** (a section under the coefficients,
`optimize.js`) searches the free coefficients for the best goal that keeps
every limit -- for any diagram the analysis solves, so a modulator's loop
filter and a plain filter alike. Each coefficient is **Free** or **Fixed**,
with an optional range; a linked one follows its link, and the timing (a
sampler's period, a delay's T, `timingSymbols`) starts fixed. A free
coefficient moves on a log scale and keeps its sign (one at zero, or with
a range across zero, moves linearly).

Each spec's transfer function is made into numbers once per run
(`numericTransferFunction`, signal-flow.js): a coefficient of each power
of z (or s) as an expression in the coefficients, the factors at 0, 1, and
-1 its two sides share for every value divided out exactly
(`divideCommonSmallRoots`, polynomial-gcd.js) -- the z - 1 a loop leaves,
which the full cancellation finds only at the cost of a remainder sequence
on long coefficients. A candidate is then a sum per coefficient, its
response by Horner and its poles by the root finder, as withCoefficients
would give them (checked at two sample values; where they differ, each
candidate goes through withCoefficients). The coefficient links go in
first (`linkReplacements`): a factor they make common (b_1 = c_1) cancels
once. A sampled loop (a continuous-time modulator) is solved in z once
with each sampled path's z^-1 coefficients as symbols; a candidate then
samples its paths (the matrix exponential, exact substitution in each
path) and sums the rest. Its paths stay exact: a factor their numerator
and denominator share through the delays (a resonator's) is beyond the
symbolic cancellation, and sampling it uncanceled moves the result by
about 1e-5. A zero result at the values (a MASH stage) is 0 / 1, as the
exact solve gives it.

The criteria:

- **Specs**: a transfer function's magnitude, from a source to the output
  picked above, over a band (the signal band set on the graph, outside it,
  every frequency, or f1 to f2 in f/fs, s read in units of 1/Ts), measured
  as its power average (noise in band), its peak, or its lowest point, in
  dB. Each spec is a goal (minimize, maximize) or a limit (keep below, keep
  above). Every transfer function a spec reads must stay stable. Lee's rule
  for a modulator is a limit: the NTF's peak below 3.5 dB over every
  frequency.
- **Pole specs**: a transfer function's poles (`poleMeasures`), as the
  highest **Q** or the largest **radius** |z|. A z pole is
  read as s = ln z, so Q = |s| / (2 |Re s|): how much it rings, whatever its
  frequency (0.5 for a real pole, 0.707 a Butterworth pair), where the same
  radius rings more the higher its frequency. A negative real z pole rings at
  fs/2 and has the Q of the pair that meets there (-0.9: about 15). Searched for in-band noise
  alone, a loop's NTF tends to high-Q poles just past the band -- the
  steepest rise for its out-of-band gain, at the price of ringing, a peaking
  STF, and sensitivity to its coefficients; a limit on Q trades some
  in-band attenuation for damping. A loop's NTF and STF share their poles.
- **Constraints**: relations the coefficients must keep, typed as one list
  (`c_1 >= c_2, c_2 >= 2*c_3`; >=, <=, >, <; each side an expression of
  coefficients, as a link is; `parseConstraints`). Each is a limit: a
  candidate breaking one is infeasible by how far it falls short, relative
  to the sides (1% short counts as 1 dB).
- **Swing test**: the diagram simulated (the swing's simulator) with a sine
  of a given amplitude into one source, at a set f/fs or the band's middle.
  It must not run away, there and 1 dB above, and each net with a limit
  (dBFS) must stay under it. A limit compares with the net's **3-sigma
  level** (the default), its 4-sigma level, or its highest peak: the level
  its swing passes as rarely as a Gaussian passes +-3 sigma (0.27% of the
  samples), or +-4 sigma (0.0063%). The swings are not Gaussian -- sigma
  names how rare. The integrators' outputs and the quantizers' inputs are
  listed for limits, each with its level and, in brackets, its highest
  peak at the best numbers.

  Why not the highest peak: near overload a loop makes rare large
  excursions, so the highest peak over a finite run is heavy-tailed. Under a
  change of one part in 10^4 in the coefficients it moved by up to 6 dB
  (standard deviation about 1.4 dB) where the 3-sigma level moved by 0.2
  dB, and a search fits a noisy measure to the runs it happens to see. A
  loop near its stable amplitude also runs away rarely and slowly: a
  4096-sample run passed a design that ran away in every 16k-sample run 1
  dB above the target.

  So candidates are ranked by a quick test (four runs of 4096 samples: two
  in-band frequencies, `swingTestFrequencies`, each from two phases, the
  levels kept a quarter dB inside the limits, one run 1 dB above the
  amplitude), and each new best is verified with a long one before it can
  be the best: eight runs of 16384 samples (four phases at each frequency)
  and two more 1 dB above, which must all hold, against the limits
  themselves. The verified numbers are the ones reported ("8/8 held").
  With no limit on a quantizer's input, a search tends to drive the gains
  into it to extremes; a limit a few dB over full scale keeps them sane.

  A limit can be **aimed at** (its *aim* box, `swing.targets`): it is then
  a goal as well -- the net brought up to the limit, each dB its level stays
  under it counted against the result like a goal's dB -- so a search does
  not scale an integrator's swing down for nothing (its circuit's noise
  grows as its swing shrinks). A run with an aimed limit has a goal, so it
  spends its budget.

Candidates are ranked by feasibility first: one that meets every limit
beats any that misses one; among those that miss, the smaller total miss
wins (dB over each limit; a run-away at the target counts by how far below
it the loop holds; an unstable transfer function by its pole); only feasible
ones are ranked by their goals, summed in dB. The search is CMA-ES
(`cmaes.js`) from the coefficients' numbers now, restarted from the best
point with twice the population whenever a run settles, until the budget
of candidates is spent; with no goal it ends at the first candidate that
meets every limit. The quick test reads its nets at the samples alone
(`prepareSimulation` `atSamples`), where the levels are taken; the long one
also finds the peaks between them. A run updates what it shows at most four
times a second, and uses fewer threads when a batch is only some ms of work.
Run scores the candidates in worker threads
(`src/web/optimize-worker.js`; in this thread when the page is opened from a
file). A run opens its own small
window (`optimize-window.js`): the specs' transfer functions at the numbers
it started from (gray) and at its best so far (in color, redrawn with
each new best), the progress bar, and Stop, which turns to Close when it
is done; closing the window leaves the run going, its progress back in
the analysis window. The best numbers come back beside the
coefficients with each spec and the swing test at the start and at the
best; **Apply** puts them into the coefficients (four digits), **Revert**
undoes that. The setup is saved with the document
(`analysisValues.flow.optimize`, `optimize-setup.js`).

After a run (`refine.js`), with **Set coefficients with almost no effect to zero**
on (the default): a free coefficient under 5% of the largest into its block
(`coefficientGroups`; one alone, of the largest free one) is tried at zero,
smallest first, with the long test; it stays zero -- a part fewer -- if
every limit still holds and the goals lose at most 0.5 dB. Apply writes it
and fixes it at zero, so later runs leave it out; Revert frees it again.
Then each free coefficient's **sensitivity**: nudged by 1% of itself, the
others held, the specs measured again (the transfer functions alone: the
swing test's runs are too noisy to difference), the largest change listed
in dB per 1%. One of 1 dB per 1% or more, or a nudge that loses stability,
is marked; a nudge missing a limit the result just meets is noted ("on a
limit"), not marked -- a best on its limit misses it at any nudge.

**Fractions** (`rounding.js`, when *Make the free coefficients fractions
m/n* is on, `rounding.on`) keep each free coefficient a simple fraction
m/n -- m units over n, whatever realizes it (a ratio of unit elements, a
digital multiplier) -- during the search itself: every candidate the
search proposes is snapped to fractions (`fractionSnapper`, in
`pointValues`) before it is scored, so the specs, limits, constraints,
and swing test are only ever weighed on numbers that can be built, and the
best found is one. One setting sets how coarse: **n ≤** a largest n (any
whole number up to 1024; each candidate's block takes the n up to it that
fits its gains best, optionally powers of two only) or **n =** exactly
that n (`rounding.fixed`). The gains into one block -- followed through
sums to the part they feed, an integrator or the quantizer
(`coefficientGroups`), a dither source's gain among them -- share its n,
its one reference element, so they read m1/n, m2/n, ...; off, each
coefficient has its own n. A coefficient's own n in the table (≤ or =,
`denominator`, `denominatorFixed`) overrides the setting for its block:
the largest set among the block's gains, exactly if any of them is set
exactly. A coefficient that is not zero never snaps to zero (that would be
another diagram), nor across it. The search moves on in the continuous
coordinates underneath, so flat stretches between fractions only slow it.

**m** (`rounding.multiple`, one of `NUMERATOR_MULTIPLES`) keeps each m a
multiple of 2, 4, ..., so the units of a gain split into equal parts. The
snapping and its choice of n read it, the smallest gain is then multiple/n,
and the text keeps it (4/32, never 1/8).

After the search (and the zeroing), `polishSearch` moves each by one step,
1/n or multiple/n, while that helps, the start and the result verified with the long
test. The result lists each block's n and each coefficient's fraction and
value, and names a single unit far smaller than a gain beside it (a larger
n would set it finer). **Apply** writes the fractions exactly; a
coefficient keeps its fraction in its field and in plot legends
(`analysisValues.fractions`) until it is changed, and a fraction can be
typed (3/16).

Not yet: other grids (CSD digits).

## Invariants

Block diagrams have their own mode in the analysis window
(`src/core/analysis/signal-flow.js`): `tf_s`/`tf_z` blocks, sum and multiply
junctions, gains, and sources (input ports or any undriven wire), solved
exactly with the same rational algebra (one RHS per input). Derive solves
in the worker thread (`analysis-busy.js`, `optimize-worker.js`): the button
is Stop during the run, a run past a second shows its time and steps, and
without a worker the page solves. Another design stops the run; an undo
does not. A `sampler`
splits a continuous-time loop from a sampled one: the continuous side is
solved exactly, its paths from sampled signals are sampled exactly
(`src/core/analysis/sampling.js`, the DAC pulse being part of the path, no
transform choice), and the sampled side is solved in z at the coefficients'
numbers. **Swing** simulates the diagram in time (`simulate.js`): each
net's peak against a sine's amplitude, the continuous side integrated
exactly between samples. Wires into a
sum's, multiplier's, transfer function's, or quantizer's input draw an
arrowhead there automatically (render-time only, never stored). It never shares state with the small-signal form, and it
refuses rather than guesses: a multiply of two signals, `s` and `z` meeting
anywhere but a sampler or a DAC block, a continuous output of a sampled
loop, a delay inside a continuous loop that is sampled, an undriven or
doubly driven signal. **Optimize** searches the free coefficients (CMA-ES,
`src/core/analysis/optimize.js`) against band specs on transfer functions
and the swing test (limits on each net's 3-sigma level by default; each
new best verified with long runs), feasibility first, scoring candidates
in worker threads; the setup is document data (`analysisValues.flow.optimize`).
After a run, `refine.js` tries coefficients that barely matter at zero
(kept only if every limit holds) and lists each one's sensitivity (dB per
1%, from the specs alone). Rounding (`rounding.js`) then makes the free
coefficients fractions m/n, one n per block (`coefficientGroups`), kept as
`analysisValues.fractions`.
