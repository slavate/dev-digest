import { strToU8, zipSync } from "fflate";
import type { CiFile } from "@devdigest/shared";
import { ZIP_NAME } from "./constants";

/** Downloads the files of an export at their repository paths (AC-12). */
export function downloadZip(files: readonly CiFile[]) {
  const data = zipSync(Object.fromEntries(files.map((f) => [f.path, strToU8(f.contents)])));
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = ZIP_NAME;
  a.click();
  URL.revokeObjectURL(url);
}
