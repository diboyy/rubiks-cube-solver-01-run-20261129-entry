[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/diboyy/rubiks-cube-solver-01-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/diboyy/rubiks-cube-solver-01-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

A Kociemba two-phase solver written from scratch in TypeScript (Node 22),
built for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

`main.ts` reads each cube's 54-letter facelet string from
`$MAKEFUN_INPUT_DIR/<id>/cube.txt` and writes a move string to
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.

How it works: cubie model with the 18 moves built from the six basic face
turns; phase 1 (IDA*) drives the cube into G1 with twist / flip / slice
coordinates and combined pruning tables; phase 2 (IDA*, the 10 G1 moves)
finishes it with corner-perm / UD-edge-perm / slice-perm coordinates.
For every phase-1 solution found it runs phase 2 and keeps the BEST total
(the house baseline stops at the first solution). Search is budgeted by a
fixed node count, never the wall clock, so two runs write identical bytes.

Practice-set result (local grade): **658,015** — mean 19.6 moves over the
10 cubes, vs the house baseline's 564,967 (mean 21.8 moves).
