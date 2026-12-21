import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lets Rave!",
  description: "A shared browser and live chat for your next watch party.",
  icons: {
    icon: "/badges/favcon.png",
    apple: "/badges/favcon.png",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ClerkProvider>
      <html lang="en">
        <body>
          {children}
          <div aria-hidden="true" className="protected-by-watermark">
            Protected by Damon
          </div>
        </body>
      </html>
    </ClerkProvider>
  );
}
