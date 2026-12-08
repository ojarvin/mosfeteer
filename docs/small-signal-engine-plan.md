# Small-signal engine: plan for one simple pipeline

Status: in progress on `main` (stages merged 2026-12-05). Phase 2 is in
part done; the decisions below are open.

Done:

- **Stages** rows (`stageDetails`, `stageEntries`): each stage's gain, the
  impedance at its node as parallel branches, and the poles and zeros at
  that node. Two or more poles at a node are split, with their condition.
- The grouper (`group.js`, Phase 2 in part): parallels of resistances and
  of branch admittances, factors by exact division, sums distributed over
  pair sums, powers, and collected terms. All rows go through it, so A_v(0)
  and T(0) read alike. `pullParallels` is gone.
- Row titles show their markup as subscripts in the analysis window.

Learned: the parallel proofs of the network reduction and the impedance
splits (`trySplitImpedance`) stay. They know branches from the circuit
that the expression alone does not show (a series R_M C_M branch, a
degenerated or cascoded branch). This is the first principle below:
structure suggests, algebra checks.

## The goal

The engine has four steps, and each step has one job:

1. **Model.** The small-signal circuit follows from the drawing and the
   chosen conditions. The model figure shows it.
2. **Equations.** The MNA equations follow from the model.
3. **Solve and simplify.** One exact solver gives each quantity as N(s)/D(s).
   One simplifier drops small terms, with a stated error.
4. **Present.** One grouper writes each final expression in a readable
   form. It reads only the final expression.

Each displayed row (A_v, Z_out, T, noise, poles and zeros) goes through the
same steps 3 and 4. Two rows of the same kind are then always in the same
form. A size limit can make a row long, but it never makes a row
disappear.

## The engine now

| Step | Now | Problem |
| --- | --- | --- |
| Model | `devices.js`, `context.js`, then r_o → ∞, g_mb = 0, Miller split (`miller.js`), nullor folding, parallel merge (`reduce.js`) | Sound. The parallel merge also leaves proofs for step 4. |
| Equations | `mna.js` | Sound. |
| Solve | `topological-solve.js` (block-wise), else Bareiss (`solve.js`); `polynomial-gcd.js` cancels the factors that the block-wise solve leaves | The block-wise solve is a speed shortcut that adds a cleanup step. |
| Simplify | `approximation.js`: leading terms by formal scale degrees (g_m r_o ≫ 1), dominant pole | It has no numbers and no error check. It can't compare R_M with 1/g_m5, or C_L with C_M. |
| Present | `topology.js` (stage products that can replace the solved A_v), equivalence proofs (parallel, product, quotient, sum, Miller: `engine.js`), `trySplitImpedance` (`pipeline.js`), `pullParallels`, `definitions.js`, `report-adapter.js` (renders each row again) | Two ways to get A_v. The renderer writes r_a ∥ r_b only where an earlier step left a proof, so the same quantity reads differently by path. |
| Side solves | loop gain (`loop-gain.js`, with a numeric fallback), time constants, noise columns | Each one has its own budget and presentation path. |

## Existing tools

- **SLiCAP** (TU Delft): MNA in s, a division-free determinant, numeric
  pole-zero analysis at any order, symbolic analysis at low order, no
  term pruning.
- **Lcapy** (SymPy): MNA, exact, SymPy simplification only.
- **ISAAC** (Gielen, Sansen): drops terms by magnitude at a numeric design
  point.
- **Analog Insydes** (Fraunhofer): simplifies before, during, or after the
  solve (SBG, SDG, SAG). Each step checks against a numeric reference, with
  an error bound that the user sets.
- **DDD** (Shi, Tan) and dynamic programming (Verhaegen, Gielen): generate
  the largest terms first, stop at an error bound, exact up to 1000+ nodes
  hierarchically.
- **Hierarchical analysis** (Hassoun, Lin): a large result is a sequence of
  nested expressions, never one flat expression.
- **Pole and zero extraction:** exact up to degree 2 here (4 at most in
  principle); above that, root splitting (p_k ≈ −b_{k−1}/b_k when the poles
  are far apart), checked against the numeric roots.

The approach in this plan follows Analog Insydes (a numeric reference with
an error bound), SLiCAP (numeric roots as the reference), and Hassoun
(nested expressions for large results).

## Principles

1. **Structure suggests, algebra checks, on the final expression.** The
   circuit can propose candidate factors (a stage's load, r_a + r_b). The
   grouper keeps a candidate only if exact division of the final N(s) or
   D(s) succeeds. No proof passes from an earlier step to the renderer.
2. **One expression per quantity.** A_v comes only from the solve. The stage
   product is only a set of candidate factors for the grouper.
3. **Approximation states its error.** A simplified row says which
   assumption it uses and how far it is from the exact value at the Values.
   A row that can't meet the error bound shows the exact form.
4. **The model figure is the source of truth for the model.** The Miller
   split and other model choices are in the figure, and all equations
   follow the figure, poles and zeros included.
5. **The numeric model is the oracle.** `numericSmallSignal` solves the same
   model exactly in numbers. Tests and the simplifier both check against it.

## Phases

Each phase can ship alone. All tests pass after each phase.

### Phase 0: oracle and corpus

- Make one corpus of circuits: the golden fixtures
  (`test/fixtures/small-signal-golden.js`), a 5T OTA, a folded cascode, a
  two-stage Miller OTA with R_M (the `pmos-two-stage-miller` case, with V_TAIL
  at AC ground and without), a source follower, and a shunt-feedback stage.
- Add a property test: each displayed row, evaluated at random positive
  values, equals the numeric oracle within the error the row states. Exact
  rows must agree to rounding. This test checks values, not strings.
- Record the current displayed strings of the corpus as a snapshot. The
  snapshot shows each change of form in review, and it can be updated.
- About 69 assertions in 9 analysis test files compare equation strings.
  List them, and mark which ones check a value and which check a form.

Done when: the property test passes on the current engine (or it lists the
rows where the current engine is wrong).

### Phase 1: one canonical result

- Each quantity is N(s)/D(s): coefficients of each power of s, each a sum
  of products, common factors cancelled (`polynomial-gcd.js`, kept).
- Measure Bareiss alone against the block-wise solve on the corpus. If
  Bareiss is fast enough (within 2× of the current timing limits in
  `analysis-performance-v2.test.js`), remove `topological-solve.js`.
  If it isn't, keep the block-wise solve as a solver detail. It then must
  give the same canonical N/D.
- `approximateTopology` no longer replaces the solved A_v.

Done when: the same circuit gives the same canonical N/D by each solver.
The displayed forms may change, and the snapshot shows where.

### Phase 2: the grouper

One function, `groupExpression(value, context)`. All rows go through it:
A_v, Z_in, Z_out, the other transfer functions, T, noise terms, time
constants. It works on a canonical rational:

1. Take out the numeric and monomial content (as now).
2. Find factors of N and D by trial division with candidate factors:
   - sums of two or three same-dimension symbols (r_a + r_b,
     r_a r_b + r_a r_c + r_b r_c), from the symbols in the expression;
   - stage loads and transadmittances from `topology.js`, as candidates only;
   - the factors of the other rows of the same report, so that A_v and T
     share their factors.
   The dimension of each symbol comes from its name (`definitions.js`
   already infers it). Only same-dimension sums are tried.
3. Write the parallel form: r_a r_b/(r_a + r_b) as r_a ∥ r_b, and the
   n-way form as r_a ∥ r_b ∥ r_c. Use it only for resistances (and
   impedances such as 1/(sC)).
4. Write a frequency-dependent part as K · N(s)/D(s), with D(s) normalized
   to 1 + b_1 s + b_2 s² + …. Use the current ordering rules (g_m next to
   its r_o).
5. Name large or repeated sums (`definitions.js`, kept).
6. Keep provenance: each output node keeps the source nodes it came from,
   so the hover highlight still works (`provenance.js`).

This removes the equivalence proof tables, `buildTopologyProofs`,
`buildMillerEquivalenceProofs`, `trySplitImpedance`, `pullParallels`, and
most of the rendering rules in `report-adapter.js`. `present.js` keeps
only the LaTeX writing.

Done when: on the corpus, A_v(0) and T(0) of a matched pair read in the
same form, and each row is the same value as before (property test).

### Phase 3: simplification with an error bound

- Keep **g_m r_o ≫ 1** as one formal assumption (`approximation.js`). It
  needs no numbers.
- Add **Simplify at the Values**, with a maximum error (default 10 %):
  - Factor first (Phase 2). Then drop terms from each factor's
    coefficients in order of size at the Values, while the change of the
    whole row stays within the bound.
  - Check DC and the band of interest: the frequencies from a decade below
    the lowest root to a decade above the highest (as Analog Insydes checks
    its SBG result at chosen frequencies).
  - The Values are relative units (each g_m 1, each r_o g_m r_o). They come
    from the analysis window, so the user controls them.
- Each simplified row lists its assumptions and its error, for example
  "≈, 3 % at the Values".

Done when: the Miller OTA's A_v and poles are short forms with stated
errors that the oracle confirms.

### Phase 4: poles and zeros

- Degree 1 and 2: exact (as now; the split into first-order factors kept).
- Degree 3 and up: factor D(s) first (Phase 2). For a factor that remains:
  - If its roots are far apart at the Values (each ratio above a set
    limit, for example 10), show the split roots p_k ≈ −b_{k−1}/b_k, each
    with its error against the numeric root.
  - Otherwise show the polynomial row (as now, since commit 4067da0).
- A double root shows as one entry with its multiplicity.
- The roots follow the model: with the Miller split on, they are the split
  model's roots.

Done when: each root row on the corpus is exact, or within its stated error
of the numeric root.

### Phase 5: large results

- When the exact solve finishes, a row is never refused for size. A long
  coefficient is shown as a named nested sum (Phase 2, step 5).
- A solve that exceeds the work limit falls back to numbers, as the loop
  gain does now, for all rows. The row says that it is numeric.
- Later, if needed: a determinant decision diagram solver, for exact
  results on larger circuits. This is not in this plan.

### Phase 6: one path for the side solves

- Loop gain, its split (A_v∞, A_v0), time constants, and noise go through
  the same canonical form, simplifier, and grouper.
- Their own budgets stay, so a side solve that is too large never takes the
  port quantities down.

### Phase 7: remove and document

- Remove the code that Phases 1 to 6 replace.
- Update `docs/symbolic-analysis.md` and `docs/topological-small-signal.md`
  to describe the four steps. Remove this plan.

## Decisions for you

1. **Miller split of a conducting branch.** The split now applies only to a
   branch that opens at DC (a capacitor, or R_M in series with C_M). A branch
   that conducts at DC (a feedback resistor) stays whole, because its
   Miller gain depends on the branch itself. Should the split also apply to
   conducting branches?
2. **Default simplification.** Keep g_m r_o ≫ 1 as the default, or make
   "Simplify at the Values" the default?
3. **Error bound.** The default maximum error (10 %?), and whether it shows
   in the window.
4. **Form changes.** Phases 1 and 2 change displayed forms in many tests.
   Should the snapshot become the reference for form, with the property test
   as the reference for value?
5. **Order.** Phase 2 (the grouper) gives the largest visible improvement.
   Phase 3 depends on it. Phase 1 can come first or with Phase 2.

## Risks

- **Test churn.** Many string assertions change. Phase 0 makes this visible
  and safe: values are checked by the oracle, forms by the snapshot.
- **Speed.** Trial division is cheap (exact division of sparse
  polynomials), but a large expression has many candidates. Limit the
  candidates by dimension, and measure on the corpus.
- **Textbook forms.** Some current forms come from special rules (for
  example 1/g_m for a diode load). The grouper must find the same forms
  from the final expression, or the snapshot shows where it doesn't.
- **Provenance.** The hover highlight needs node origins through the
  grouper. Phase 2, step 6, keeps them.

## Sources

- SLiCAP: [pole-zero analysis](https://analog-electronics.tudelft.nl/slicap/SLiCAP_python/docs/userguide/pz.html),
  [introduction](https://analog-electronics.tudelft.nl/slicap/SLiCAP_python/docs/introduction/SLiCAPwhatWhyHow.html)
- Lcapy: [PeerJ CS 2022](https://peerj.com/articles/cs-875)
- Analog Insydes: [equation-based approximation](https://reference.wolfram.com/applications/insydes/Tutorial/Equation-BasedSymbolicApproximation.html),
  [combining SBG and SAG](https://reference.wolfram.com/applications/insydes/Tutorial/CombiningSBGandSAG.html)
- ISAAC: [IEEE JSSC 1989](https://unpaywall.org/10.1109%2F4.44994);
  Wambacq et al. on approximation over a region: [core.ac.uk](https://core.ac.uk/download/286564222.pdf)
- DDD: [Shi's symbolic analysis page](https://www2.ee.washington.edu/research/mscad/shi/symbolic.html),
  [Verhaegen and Gielen, DAC 2001](https://websrv.cecs.uci.edu/~papers/compendium94-03/papers/2001/dac01/pdffiles/09_4.pdf)
- Hierarchical analysis: [Guerra et al., DATE 2000](https://past.date-conference.com/proceedings-archive/2000/DATE00/pdffiles/01c_2.pdf)
- Root extraction: [Gheorghe and Constantinescu, MDPI Mathematics 2025](https://www.mdpi.com/2227-7390/13/20/3314)
- Extra element theorem: [overview](https://en.wikipedia.org/wiki/Extra_element_theorem)
