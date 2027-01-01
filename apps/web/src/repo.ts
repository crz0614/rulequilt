import type { VirtualRepo } from "@rulequilt/core";

export const number = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 1 });
export const manifest = /(^|\/)(package\.json|Makefile)$/;

export async function readFolder(files: File[]): Promise<VirtualRepo> {
  const entries = files
    .map((file) => {
      const [root, ...parts] = file.webkitRelativePath.split("/");
      return { file, root, path: parts.join("/") };
    })
    .filter(
      ({ path }) => path && !/(^|\/)(node_modules|\.git|dist)\//.test(path),
    );
  if (!entries.length) throw new Error("No usable files in this folder.");
  const contents: Record<string, string> = Object.create(null);
  for (let i = 0; i < entries.length; i += 48) {
    await Promise.all(
      entries.slice(i, i + 48).map(async ({ path, file }) => {
        contents[path] =
          manifest.test(path) || /\.mdc?$|(^|\/)\.cursorrules$/.test(path)
            ? await file.text()
            : "";
      }),
    );
  }
  return { name: entries[0].root, files: contents };
}
