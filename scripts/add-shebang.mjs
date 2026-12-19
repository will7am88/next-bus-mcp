import fs from "node:fs";
for (const f of ["dist/index.js", "dist/http.js"]) {
  const src = fs.readFileSync(f, "utf8");
  if (!src.startsWith("#!")) fs.writeFileSync(f, "#!/usr/bin/env node\n" + src);
  fs.chmodSync(f, 0o755);
}
