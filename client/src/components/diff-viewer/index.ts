/* diff-viewer — unified-diff viewer with optional inline GitHub comments.
   Public surface: the DiffViewer component + the DiffCommentApi / annotation contracts. */
export { DiffViewer } from "./DiffViewer";
export type { DiffCommentApi } from "./comments";
export type { DiffFocus } from "./focus";
export type { DiffAnnotations, FileAnnotations, LineAnnotation } from "./annotations";
