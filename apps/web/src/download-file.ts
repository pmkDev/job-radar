/** Offers bytes as a download under the given file name. */
export function downloadFile(name: string, bytes: Uint8Array, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The download starts after the click returns; the address stays valid for a while.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
