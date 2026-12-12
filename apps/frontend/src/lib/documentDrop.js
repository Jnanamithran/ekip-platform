export function selectedDocumentFiles(files) {
  return Array.from(files, (file) => ({
    file,
    folderPath: file.webkitRelativePath?.split("/").slice(0, -1).join("/") || "",
  }));
}

async function readEntry(entry, parentPath = "") {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{ file, folderPath: parentPath }];
  }
  if (!entry.isDirectory) return [];

  const folderPath = parentPath ? parentPath + "/" + entry.name : entry.name;
  const reader = entry.createReader();
  const files = [];
  for (;;) {
    const entries = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!entries.length) return files;
    for (const child of entries) files.push(...await readEntry(child, folderPath));
  }
}

export async function droppedDocumentFiles(dataTransfer) {
  // Read the drag data before awaiting directory entries. Browsers clear it after the drop event.
  const items = Array.from(dataTransfer.items || [])
    .filter((item) => item.kind === "file")
    .map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
  if (!items.some(({ entry }) => entry)) return selectedDocumentFiles(dataTransfer.files);

  const files = [];
  for (const { entry, file } of items) {
    if (entry) files.push(...await readEntry(entry));
    else if (file) files.push(...selectedDocumentFiles([file]));
  }
  return files;
}
