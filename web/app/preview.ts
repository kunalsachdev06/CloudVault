// The backend provides native previews, extracted content, or a file-details
// fallback for every extension. The UI must never block Open by file type.
export function canPreview(_type: string, _name: string) {
  return true;
}
