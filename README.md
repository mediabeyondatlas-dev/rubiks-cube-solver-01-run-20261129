[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mediabeyondatlas-dev/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/mediabeyondatlas-dev/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver

A Rubik's Cube solver in a single `main.ts` (Node 22, standard library
only). One run answers every instance of a set: it reads each
`/input/<id>/cube.txt` (a 54-letter facelet string, Kociemba order
U,R,F,D,L,B) and writes `/output/<id>/solution.txt` (space-separated moves,
half-turn metric).

## How it works

A from-scratch Kociemba two-phase solver:

- **Cubie model** — corner/edge permutation and orientation arrays, with
  move tables built from the basic face turns.
- **Phase 1** — iterative-deepening A* over the (twist, flip, slice)
  coordinates, guided by exact BFS pruning tables (twist/flip,
  flip/slice, twist/slice), reaching the subgroup G1 (oriented cube,
  slice edges in place) in at most 12 moves.
- **Phase 2** — iterative-deepening A* over the G1 moves (U/D quarter
  turns, R/F/L/B half turns) over the (corner perm, edge perm, slice
  perm) coordinates, guided by exact BFS pruning tables.
- **Search budget** — 2,000,000 nodes per cube, which bounds the whole
  10-instance run to well under the 60-second limit while keeping the
  solutions found optimal within the phase depths.

No network access, no clock reads, no randomness: two runs write
byte-identical output.

## Results (practice set)

| instance | moves | points |
|----------|------:|-------:|
| i001 | 16 | 812,500 |
| i002 | 20 | 650,000 |
| i003 | 20 | 592,000 |
| i004 | 21 | 555,556 |
| i005 | 19 | 767,313 |
| i006 | 20 | 592,000 |
| i007 | 20 | 592,000 |
| i008 | 19 | 698,615 |
| i009 | 20 | 712,000 |
| i010 | 20 | 650,000 |

**Practice score: 662,198 / 1,000,000** (house baseline two-phase 1.0.0:
564,967). All 10 instances solved, in ~17 seconds for the set. The
same solver also solved 30/30 cubes from three freshly drawn random
sets (scores 667,258 / 702,730 / 706,237).

Run it locally:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

MIT — see `LICENSE`.
