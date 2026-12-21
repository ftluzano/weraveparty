import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const canonicalHost = "weraveparty.me";

export default clerkMiddleware((_auth, request) => {
  if (request.nextUrl.hostname.toLowerCase() !== `www.${canonicalHost}`) return;

  const canonicalUrl = request.nextUrl.clone();
  canonicalUrl.hostname = canonicalHost;
  canonicalUrl.protocol = "https:";
  canonicalUrl.port = "";
  return NextResponse.redirect(canonicalUrl, 308);
});

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"],
};
