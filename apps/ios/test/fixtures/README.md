# Test fixtures

`greenhouse-board.json` is a copy of the invented Greenhouse board fixture of `packages/sources` (three jobs of the
made-up company ExampleCo, in the structure of the real Job Board API), kept here on purpose so that the bridge
contract test needs nothing from another workspace. It contains no personal data. `lever-board.json` is, in the same
way, a copy of the invented Lever board fixture of `packages/sources` (three jobs of ExampleCo), and
`greenhouse-job.json` a copy of its invented Greenhouse job fixture (the full text of the first job of the board).

`node-only-entry.ts` is an entry point that imports a Node-only module; the bundle check builds it to show that the
build refuses it.
