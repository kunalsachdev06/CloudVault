import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "CloudVault — Your documents, together.",
  description:
    "A cloud-native workspace for storing, organizing, and sharing documents.",
};
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
