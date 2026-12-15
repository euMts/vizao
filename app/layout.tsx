import type { Metadata } from "next";
import "./globals.css";

const title = "Vizao";
const description = "Open-source diagramming for curious minds.";

export const metadata: Metadata = {
  metadataBase: new URL("https://vizao.com.br"),
  title,
  description,
  openGraph: {
    type: "website",
    url: "/",
    siteName: title,
    title,
    description,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      {/* Extensions such as ColorZilla can add attributes to body before hydration. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
