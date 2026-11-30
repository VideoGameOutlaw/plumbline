# Plumbline

[Open the live demo](https://videogameoutlaw.github.io/plumbline/)

Plumbline is a parametric 2D CAD sketcher and mechanism lab that runs in the browser, with its own geometric constraint solver, in strict TypeScript with no runtime dependencies.

![A bracket on tracing film: driving dimensions in red, two bolt holes that can still move in blue](docs/hero.png)

> Built by Claude Opus 5.5, published as an experiment.

## Features

- Sketches of points, lines, arcs, circles, ellipses and rational B-splines.
- Constraints: coincident, distance (also across, up, and point to line), radius, diameter, angle, parallel, perpendicular, tangent, concentric, equal, symmetric, midpoint, point on curve, horizontal, vertical, curvature-continuous.
- Driving dimensions take expressions over named parameters. Driven dimensions only measure. An expression that contains `t` moves.
- The sketch shows what is left to move: blue entities are free, graphite ones are fixed, and a point with one freedom shows its direction.
- When constraints disagree, a minimal set that cannot hold together is named and ringed. Redundant groups are named too.
- Dragging keeps every constraint and moves the rest as little as possible. Changing a dimension follows the solution continuously.
- Parts are a replayable list of features: profile, offset, round, union, subtract, intersect, pattern. Area, centroid and second moments are reported.
- Trim, fillet and chamfer on the sketch.
- Mechanisms: grounded pivots, motors, sliders, involute gears (external and internal), cams with roller followers, Geneva wheels. Traced coupler curves, velocities, accelerations, and a gauge for distance from singular positions.
- Synthesis: draw a closed path and a four-bar linkage is fitted to it in a worker.
- Import and export: JSON, SVG, DXF (R12 subset), and a share link that holds the whole document.
- Fourteen sample drawings.

![A walking leg with its foot paths](docs/mechanism.png)
![Six constraints that cannot hold together](docs/conflict.png)
![A curvature-continuous fairing with free control points](docs/fairing.png)

## How it works

**Derivatives.** Each constraint writes its residual into a hash-consed expression graph (`src/ad/graph.ts`). Constructors fold constants, cancel and reorder before interning, so equal subexpressions share a node. Reverse-mode differentiation produces each Jacobian row as more expressions in the same graph. Residuals and Jacobian are flattened to one tape. A second evaluator propagates second-order Taylor coefficients, which is where accelerations come from.

**Structure.** Equations and unknowns form a bipartite graph. Connected components are independent. Inside one, a Hopcroft-Karp matching gives the Dulmage-Mendelsohn form; the square part is split into strongly connected blocks by Tarjan's algorithm, and the blocks are solved one after another. The under-determined remainder takes a minimum-norm step.

**Linear algebra.** `src/num/qr.ts` is a right-looking sparse Householder QR. Among columns within a factor of the largest remaining norm it pivots on the sparsest, and columns that fall below a tolerance are dependent. The same routine gives least squares, rank, null spaces (the free motions), and, on the transpose, the groups of equations that imply one another. If the rank looks low, it is measured again at a nearby point of the solution set, because at a dead centre some rows are dependent only there.

**Nonlinear solve.** Levenberg-Marquardt with the damped step from the QR of [J; sqrt(mu) I]. Tangency at a shared end compares directions, since distance equals radius has a vanishing gradient there.

**Branches.** A changed dimension is followed by the homotopy F(x) - (1 - s) F(x0). Each step predicts along the tangent and corrects. If the correction is long compared with the prediction it is treated as a jump and the step is cut. Mechanisms use the same rule in time, with a second-order predictor. Dragging is cut into short pulls.

**Conflicts.** At the least-squares optimum the residual is a left null vector of the Jacobian, so its support is already a certificate. A deletion filter with halving then makes the set minimal.

**Geometry.** The orientation predicate uses a floating-point filter and falls back to exact expansion arithmetic. Regions are loops of lines, arcs and rational Bezier pieces. Booleans split all curves at their intersections, merge coincident pieces, find the winding numbers on both sides of every piece, and keep those where the answer differs. Offsetting runs the raw offset curve through the same engine and keeps positive winding. Rounding is an opening followed by a closing.

**Synthesis.** For a trial linkage the best position, size and rotation of its coupler curve on the drawn path is a closed-form complex correlation over all starting points. CMA-ES therefore searches only five shape parameters, with restarts.

**Lettering.** The drafting alphabet is a list of strokes in `src/app/lettering.ts`, expanded to outlines and packed into a TrueType font in memory when the page loads.

## Run

```
npm ci
npm run dev
```

`npm test` type-checks and runs the tests. `npm run build` writes `dist/`. `npm run test:browser` drives the built page in headless Chromium and retakes the pictures in `docs/`.

Keys: V select, L line, R rectangle, C circle, A arc, E ellipse, S spline, P point, D dimension, T trim, F fillet, K chamfer, H gear, N cam, Y synthesis, X construction, G marks, M dimensions, 0 fit, space play. Shift-click adds to the selection, shift-drag selects points in a box, alt-drag or the middle button pans.

## Tests

- Gradients against the complex step, on random expressions and on every kind of residual.
- Solver against closed forms (law of cosines, incircle, circumcircle), freedom counts on a hand-counted catalogue, and redundant groups.
- Conflict sets against every subset of the constraints on four sketches.
- QR rank, null space and least squares against dense elimination; matching and Dulmage-Mendelsohn against brute force.
- Orientation signs against BigInt rationals on 20000 triples, many of them degenerate.
- Boolean area identities on 800 pairs of curved shapes and 2500 grid-aligned pairs, plus De Morgan and distribution.
- Offsets against Steiner's formula; moments and lens areas against closed forms.
- Four-bars against Freudenstein's equation and its derivative; slider-crank; the Willis equation; meshed gears and the Geneva pin checked for overlap with the boolean engine.
- Peaucellier straightness, synthesis of hidden linkages, file round trips, and fuzzing of documents and edits.

## Limitations

- The solver is local. Conflicts are judged by whether it converges from the present drawing (and one nudged start), so a set that could be met only by a very different arrangement is reported as a conflict. Minimality is relative to that test.
- If the homotopy path turns back, the plain solver takes over and may land on another branch.
- A conflicting sketch stays where it was drawn; its points can be moved but nothing is enforced.
- Orientation decisions are exact, but intersection points are rounded and vertices are merged within about 1e-8 of the drawing size. The boolean engine is tested hard, not proven.
- Rounding works on whole regions, so it also removes webs thinner than twice the radius. Spline offsets are cubic approximations.
- Tangency between two ellipses, an ellipse and an arc, or two splines away from their ends is not offered.
- Fillet moves length dimensions to the virtual corner, but equal-length constraints follow the shortened line.
- Gears, cams and Geneva wheels have fixed shapes; their sizes are numbers, not expressions. Meshing two gears sets their centre distance once; changing a gear later does not change it. Geneva wheels and iris blades can only be had from the samples.
- A Geneva wheel follows an expression of time. There is no contact simulation.
- Synthesis covers crank-rocker linkages and closed paths, and gives no guarantee of the best fit.
- DXF writes splines, ellipses and bodies as polylines. SVG import ignores transforms.

MIT license.
