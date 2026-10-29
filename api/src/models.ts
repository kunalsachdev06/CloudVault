export type Person = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  status: "active" | "suspended";
  passwordHash?: string;
  cognitoUsername?: string;
  verified: boolean;
  notificationsEnabled: boolean;
  createdAt: string;
};
export type Version = {
  id: string;
  bytes: number;
  type: string;
  createdAt: string;
  checksum: string;
  storageVersionId?: string;
  objectKey?: string;
};
export type FileRecord = {
  id: string;
  ownerId: string;
  folderId: string | null;
  name: string;
  versions: Version[];
  currentVersionId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Folder = {
  id: string;
  ownerId: string;
  name: string;
  parentId: string | null;
  createdAt: string;
};
export type Activity = {
  id: string;
  userId: string;
  action: string;
  fileName: string;
  createdAt: string;
  result?: string;
};
export type Share = {
  id: string;
  fileId: string;
  ownerId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
};
export type Permission = {
  id: string;
  fileId: string;
  ownerId: string;
  recipientId: string;
  permission: "view" | "download";
  createdAt: string;
  revokedAt: string | null;
};
export type Notice = {
  id: string;
  userId: string;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
  fileId?: string;
};
export type Upload = {
  id: string;
  userId: string;
  fileId: string | null;
  folderId: string | null;
  name: string;
  type: string;
  bytes: number;
  token: string;
  expires: number;
  written: boolean;
  completedId?: string;
  version?: Version;
  cloudKey?: string;
};
export type Access = {
  id: string;
  fileId: string;
  versionId: string;
  mode: "view" | "download";
  expires: number;
  shareId?: string;
  permissionId?: string;
  userId?: string;
};
export type Reset = {
  id: string;
  userId: string;
  purpose: "verify" | "reset";
  tokenHash: string;
  expires: number;
};
export type Backup = {
  id: string;
  createdAt: string;
  fileCount: number;
  bytes: number;
};
export type State = {
  files: FileRecord[];
  folders: Folder[];
  activity: Activity[];
  shares: Share[];
  users: Person[];
  permissions: Permission[];
  notifications: Notice[];
  uploads: Upload[];
  access: Access[];
  resets: Reset[];
  backups: Backup[];
  processed: string[];
};
export const emptyState = (): State => ({
  files: [],
  folders: [],
  activity: [],
  shares: [],
  users: [],
  permissions: [],
  notifications: [],
  uploads: [],
  access: [],
  resets: [],
  backups: [],
  processed: [],
});
export const publicUser = ({ passwordHash, ...person }: Person) => person;
