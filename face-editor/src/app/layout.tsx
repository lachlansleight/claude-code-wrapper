import "./globals.css";
import { Inter } from "next/font/google";

const inter = Inter({ subsets: ["latin"] });

export const metadata = {
    title: "Sultana face editor",
    description: "Edit Sultana's emotions and verbs, preview them, and generate the firmware's face data",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en">
            <body className={`${inter.className} antialiased bg-face-bg`}>{children}</body>
        </html>
    );
}
