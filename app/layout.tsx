import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "AveroAI — One space. Every intelligence.",
  description: "Un espacio de trabajo para conversar con distintos modelos de inteligencia artificial."
};

const themeBoot = `try{var s=localStorage.getItem("avero-theme");var t=s==="dark"||s==="light"?s:(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme="light"}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body>
        <Script id="avero-theme" strategy="beforeInteractive">{themeBoot}</Script>
        {children}
      </body>
    </html>
  );
}
