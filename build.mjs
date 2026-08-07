import { createHash } from "node:crypto";
import { copyFile, readFile, writeFile, mkdir } from "node:fs/promises";

import esbuild from "rollup-plugin-esbuild";
import { rollup } from "rollup";

const manifest = JSON.parse(await readFile("./manifest.json", "utf8"));

const bundle = await rollup({
    input: "./src/index.tsx",
    onwarn(warning) {
        if (warning.code === "UNRESOLVED_IMPORT" && warning.exporter?.includes("@vendetta")) return;
        console.warn("[warn]", warning.toString());
    },
    plugins: [esbuild({
        minify: true,
        // es2017 keeps the output free of async/await, optional chaining and
        // nullish coalescing — everything Hermes accepts even with native async disabled.
        target: "es2017",
        jsx: "transform",
    })],
});

await mkdir("./dist", { recursive: true });
await bundle.write({
    file: "./dist/index.js",
    globals(id) {
        // @vendetta/foo/bar -> vendetta.foo.bar
        if (id.startsWith("@vendetta")) return id.substring(1).replace(/\//g, ".");
        return null;
    },
    format: "iife",
    compact: true,
    exports: "named",
});
await bundle.close();

const toHash = await readFile("./dist/index.js");
manifest.hash = createHash("sha256").update(toHash).digest("hex");
manifest.main = "index.js";
await writeFile("./dist/manifest.json", JSON.stringify(manifest));

// Mirror the build to the repo root: GitHub Pages serves the repository root,
// and Kettu fetches manifest.json + index.js from there. Without this copy the
// root copy goes stale and Kettu keeps the old JS (hash never changes).
await copyFile("./dist/index.js", "./index.js");
await copyFile("./dist/manifest.json", "./manifest.json");

console.log(`\nBuilt ${manifest.name} (${toHash.length} bytes, hash ${manifest.hash.slice(0, 12)}…)`);
