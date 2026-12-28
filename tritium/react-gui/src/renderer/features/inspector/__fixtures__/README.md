# Inspector parity fixtures

`rendererProps.json` is what the real C++ reports:

- a scene with 1CRN (`tests/test_data/1CRN.pdb`) and one renderer of each
  molecule type, plus an empty `DensityMap` for the three map types;
- each renderer's `getPropsJSON()` run through `parseGenericProps`, so the
  rows -- including the dot-path children of nested objects like `helix.type`
  -- are exactly what the Properties tab receives at runtime.

An empty `DensityMap` has no statistics, so a map renderer's level / min / max
come back as `inf` / `nan`, which is not JSON. They are replaced with finite
numbers. Every other value is verbatim.

## Re-capturing

`src/renderer/worker/integration/inspectorFixture.itest.ts` fails when C++
gains, renames or retypes a property. With libcuemol2 and `tritium/core` built:

```sh
cd tritium/react-gui
CAPTURE_PROPS=1 npm run test:integration -- inspectorFixture
npx vitest run rendererSectionParity -u
```

Read the snapshot diff: a changed row is a change to the page, not noise.
