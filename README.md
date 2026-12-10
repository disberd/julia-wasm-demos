# julia-wasm-demos

Static demo pages that run Julia code in the browser. The Julia code is compiled to WebAssembly
(WasmGC). No server code runs: GitHub Pages only serves files.

| Demo | Page |
|---|---|
| CesiumLink: Walker constellations, ground cells, gateways and links on a 3D globe | <https://disberd.github.io/julia-wasm-demos/cesiumlink/> |

These are early tests. The `gh-pages` branch holds only the built sites (HTML, JavaScript,
`.wasm` modules and the Cesium assets). The Julia sources of the pages are not in this
repository.

## Browsers

The pages need WebAssembly GC and the exception handling with `exnref`: Chrome or Edge 137 and
later, or Firefox 131 and later. The CesiumLink demo is tested in Chromium 141 only.

## Publish a site

`publish.sh` copies a site that was built on a local machine into one folder of the `gh-pages`
branch and pushes it. No CI runs.

```sh
./publish.sh path/to/built/site cesiumlink "Update the CesiumLink demo"
```

## Licences

The pages include [CesiumJS](https://cesium.com/platform/cesiumjs/) (Apache 2.0, see the
`LICENSE-*.md` files in each `cesium/` folder) and the Natural Earth II texture (public domain).
The other basemaps come from their own hosts (NASA GIBS, EMODnet) and show their credits on the
globe.
