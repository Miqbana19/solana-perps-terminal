import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PerpPredict — Solana Perps + Prediction Markets Terminal",
  description:
    "One dashboard for Solana perps (Phoenix, live data + paper trading) and prediction markets (PREDICT pm-AMM on devnet, one-tap burner-wallet trading). Built for the Solana Perps + Prediction Markets Hackathon, Dec 2026.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-black text-zinc-100">{children}</body>
    </html>
  );
}
