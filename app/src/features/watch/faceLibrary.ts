/**
 * Faces kept on this phone: every face installed from the gallery or a file is saved here first and
 * sent from here, so it can go back on the watch later without the internet. The folder is the
 * list: one `<id>.bin` per face, named by the number in its header, which is also the id the watch
 * and the cloud use for it, and beside it `<id>.png`, the preview the file carries itself.
 */

import { Directory, File, Paths } from "expo-file-system";
import { create } from "zustand";

import { parseFaceFile } from "../../protocols/watch";
import { FaceFileError } from "./faceFile";
import { facePreviewPng } from "./facePreview";

export interface SavedFace {
  /** Header number, as text to compare with watch and cloud ids. */
  id: string;
  size: number;
  savedAt: number;
  /** The file's own preview, for faces the gallery does not know. */
  previewUri?: string;
}

const folder = () => new Directory(Paths.document, "faces");
const fileOf = (id: string) => new File(folder(), `${id}.bin`);
const previewOf = (id: string) => new File(folder(), `${id}.png`);
const FACE_NAME = /^(\d+)\.bin$/;

export const useSavedFaces = create<{ faces: SavedFace[] }>(() => ({ faces: [] }));

/** Newest first. A folder that cannot be read lists nothing rather than failing the screen. */
export function loadSavedFaces(): void {
  let faces: SavedFace[] = [];
  try {
    const dir = folder();
    if (dir.exists) {
      faces = dir
        .list()
        .flatMap((entry) => {
          const id = entry instanceof File ? FACE_NAME.exec(entry.name)?.[1] : undefined;
          if (!id || !(entry instanceof File)) return [];
          const preview = previewOf(id);
          return [
            {
              id,
              size: entry.size ?? 0,
              savedAt: entry.modificationTime ?? 0,
              ...(preview.exists && { previewUri: preview.uri }),
            },
          ];
        })
        .sort((a, b) => b.savedAt - a.savedAt);
    }
  } catch (error) {
    console.warn("Saved faces could not be listed", error);
  }
  useSavedFaces.setState({ faces });
}

/** Null when the face is not saved, or its file no longer checks out (then it is dropped). */
export async function readSavedFace(id: string): Promise<Uint8Array | null> {
  const file = fileOf(id);
  if (!file.exists) return null;
  const bytes = await file.bytes();
  if (parseFaceFile(bytes).ok) return bytes;
  deleteSavedFace(id);
  return null;
}

/** Checks the file, saves it under its header number and returns it unchanged for sending. */
export function saveFace(bytes: Uint8Array): Uint8Array {
  const parsed = parseFaceFile(bytes);
  if (!parsed.ok) throw new FaceFileError(parsed.reason);
  const dir = folder();
  dir.create({ intermediates: true, idempotent: true });
  const file = fileOf(String(parsed.header.id));
  // A partial write must not leave a damaged face under the final name: write aside, then move.
  const part = new File(dir, `${parsed.header.id}.part`);
  if (part.exists) part.delete();
  part.create();
  part.write(bytes);
  if (file.exists) file.delete();
  part.move(file);
  savePreview(String(parsed.header.id), bytes);
  loadSavedFaces();
  return bytes;
}

/** A face without a readable preview simply shows none; the face itself is saved either way. */
function savePreview(id: string, bytes: Uint8Array): void {
  const preview = previewOf(id);
  try {
    if (preview.exists) preview.delete();
    const png = facePreviewPng(bytes);
    if (!png) return;
    preview.create();
    preview.write(png);
  } catch (error) {
    console.warn("Face preview not saved", error);
  }
}

export function deleteSavedFace(id: string): void {
  for (const file of [fileOf(id), previewOf(id)]) if (file.exists) file.delete();
  loadSavedFaces();
}
