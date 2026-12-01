# Local Three.js modules

The cockpit uses **Three.js 0.160.0** from the official npm package `three@0.160.0`. The four files under `three/` are copied without modification from that package:

| Local path | Package path | SHA-256 |
|---|---|---|
| `three/three.module.js` | `build/three.module.js` | `76dea8151bc9352aef3528b4262e249b2604f62543828328db978d060d61a495` |
| `three/addons/controls/OrbitControls.js` | `examples/jsm/controls/OrbitControls.js` | `5a44a9e86a2a0fb11933eed69bc2cd33c76a496854c1aed6ed776efa87d7b064` |
| `three/addons/objects/Sky.js` | `examples/jsm/objects/Sky.js` | `eacd17d5debec3b909d1208304d70024a59c38c58b6533fcd4711f8a6a0b63bc` |
| `three/LICENSE` | `LICENSE` | `852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d` |

Source tarball: <https://registry.npmjs.org/three/-/three-0.160.0.tgz>. Registry SHA-1: `cd1e4dbd01aee0719280a9086d75545db52b7a8f`. Registry SHA-512 integrity: `sha512-DLU8lc0zNIPkM7rH5/e1Ks1Z8tWCGRq6g8mPowdDJpw1CFBJMU7UoJjC6PefXW7z//SSl0b2+GCw14LB+uDhng==`. Both matched the downloaded archive. The package license is MIT and is reproduced at `three/LICENSE`.

The browser import map resolves bare `three` imports in the addons to the local `three.module.js`. The dashboard server serves these files from loopback, so the scene needs no network at runtime. The tarball used during preparation is kept outside the release under `.tools` and is not needed to run the dashboard.
